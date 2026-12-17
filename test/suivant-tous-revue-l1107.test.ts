import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { leadTourEntries } from '../src/lead/lead.js';
import { suivant, tousLesLots } from '../src/lead/suivant.js';
import { garderRunsVus, lireRunsVus } from '../src/lead/finis-vus.js';
import { ecrireEtat, lireEtat } from '../src/lead/moteur-etat.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// Revue L1107 (second avis) : deux défauts majeurs de `cadence suivant --tous`, et les mineurs de la revue.
// - Liste périmée : le tour lu, L1 passe en cours et prend le banc, L2 prend le même banc ; --tous proposait encore L2, sans `uses`.
// - Deux tirages simultanés interrogent une machine distante : le second voit un run fini et garde son relevé ; la réponse en retard du premier
//   (une liste vide, plus ancienne) faisait reproposer le lot déjà fini.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-16T10:00:00Z');
const TODAY = '2026-12-16';
const ENV = { CADENCE_MAX_SESSIONS: '3' };

async function cad(dir: string, env: Record<string, string>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: TODAY, HOME: home, CADENCE_HOME: home, ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function project(parent: string, name: string, lots: { title: string; doing?: true; uses?: string[] }[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, {}, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const l of lots) {
    const id = plan.add(l.title, TODAY, { estimate: 1 });
    if (l.doing) plan.setStatus(id, 'doing', TODAY);
    if (l.uses) plan.setUses(id, l.uses);
  }
  plan.save();
  return dir;
}

/** Change le plan de `dir` après la lecture du tour. */
function changer(dir: string, f: (p: Plan) => void): void {
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  f(plan);
  plan.save();
}

type T = { lots: { lot: string; project: string; uses?: string[] }[]; reason?: string; skipped: { project: string; reason: string }[]; waiting: { project: string; lot: string; reason: string }[] };
const o = () => ({ cap: 3, env: { HOME: home, CADENCE_HOME: home }, now: T0 });
const ids = (t: { lots: { project: string; lot: string }[] }) => t.lots.map((l) => `${l.project}:${l.lot}`);

describe('revue L1107 — majeur 1 : le plan relu décide des ressources, pas le tour lu plus tôt', () => {
  it('le tour lu, L1 passe en cours sur le banc et L2 prend le banc : L2 n\'est plus tirable (--tous ni cadence suivant)', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }, { title: 'A3' }]);
    const entries = leadTourEntries(p, TODAY);
    changer(alpha, (plan) => {
      plan.setStatus('L1', 'doing', TODAY);
      plan.setUses('L1', ['banc']);
      plan.setUses('L2', ['banc']);
    });
    // L1, en cours sans run ni commit, est à reprendre ; L2, qui veut le banc que L1 tient désormais, n'est plus tirable
    expect(ids(tousLesLots(p, TODAY, { ...o(), entries }))).toEqual(['alpha:L1', 'alpha:L3']);
    changer(alpha, (plan) => plan.setStatus('L1', 'done', TODAY, { force: true }));
    changer(alpha, (plan) => {
      plan.add('A4', TODAY, { estimate: 1 });
      plan.setStatus('L4', 'doing', TODAY);
      plan.setUses('L4', ['banc']);
    });
    // L4 tient le banc à son tour (lot ajouté après le tour) : cadence suivant ne rend pas L2 non plus
    expect(ids(tousLesLots(p, TODAY, { ...o(), entries }))).toEqual(['alpha:L4', 'alpha:L3']);
    expect(suivant(p, TODAY, { ...o(), entries }).next).toMatchObject({ lot: 'L4' });
  });

  it('témoin : L2 prend une autre ressource, libre — il reste tirable, avec les `uses` du plan relu', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    const entries = leadTourEntries(p, TODAY);
    changer(alpha, (plan) => {
      plan.setStatus('L1', 'doing', TODAY);
      plan.setUses('L1', ['banc']);
      plan.setUses('L2', ['gpu']);
    });
    const t = tousLesLots(p, TODAY, { ...o(), entries });
    // L1, en cours sans run ni commit, est à reprendre (il porte le banc) ; L2 garde sa ressource lue au plan relu (le tour n'en voyait aucune)
    expect(t.lots.map((l) => [l.lot, l.uses])).toEqual([['L1', ['banc']], ['L2', ['gpu']]]);
  });

  it('la ressource prise dans un autre projet du dossier après le tour écarte aussi le lot', async () => {
    const p = tempDir();
    await project(p, 'alpha', [{ title: 'A1', uses: ['banc'] }, { title: 'A2' }]);
    const beta = await project(p, 'beta', [{ title: 'B1', uses: ['banc'] }]);
    const entries = leadTourEntries(p, TODAY);
    expect(ids(tousLesLots(p, TODAY, { ...o(), entries }))).toEqual(['alpha:L1', 'alpha:L2', 'beta:L1']);
    changer(beta, (plan) => plan.setStatus('L1', 'doing', TODAY));
    const t = tousLesLots(p, TODAY, { ...o(), entries });
    // beta:L1, en cours sans run ni commit, est à reprendre ; alpha:L1, qui veut le banc qu'il tient, n'est plus tirable
    expect(ids(t)).toEqual(['beta:L1', 'alpha:L2']);
  });

  it('une ressource libérée après le tour (lot repassé hors doing) ne rend pas un lot que le tour excluait : la liste reste prudente', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', [{ title: 'A1', doing: true, uses: ['banc'] }, { title: 'A2', uses: ['banc'] }]);
    const entries = leadTourEntries(p, TODAY);
    changer(alpha, (plan) => plan.setStatus('L1', 'done', TODAY, { force: true }));
    expect(ids(tousLesLots(p, TODAY, { ...o(), entries }))).toEqual([]);
    // relu, le tour la voit libre
    expect(ids(tousLesLots(p, TODAY, o()))).toEqual(['alpha:L2']);
  });
});

/** Un parent dont la machine distante `dark` répond `etat` (la liste, éventuellement ancienne) par `cat etat-dark.json`. */
/** L1096 : `parDepot` 1 quand un seul run doit remplir son dépôt (le sujet du test n'est pas le plafond). */
function parentMoteur(etat: unknown[], parDepot?: number): string {
  const p = tempDir();
  writeFileSync(join(p, 'etat-dark.json'), JSON.stringify(etat));
  writeFileSync(join(p, 'cadence.yaml'), [
    'moteur:', ...(parDepot ? [`  parDepot: ${parDepot}`] : []), '  machines:',
    '    - id: dark', "      lancer: 'true'", "      etat: 'cat etat-dark.json'",
  ].join('\n') + '\n');
  return p;
}

const minutes = (m: number): string => new Date(T0.getTime() + m * 60_000).toISOString();
const releve = (m: number, runs: { cle: string; quoi: string; run?: string; enCours?: true }[]) => new Map([['dark', { lu: minutes(m), runs }]]);
const FINI = { cle: 'alpha:L1', quoi: 'run L1 fini sur dark (r9)', run: 'r9' };

describe('revue L1107 — majeur 2 : une réponse en retard ne l\'emporte pas sur un relevé plus récent', () => {
  it('un tirage commencé plus tard a vu L1 fini ; la liste vide qui arrive en retard ne fait pas reproposer L1 (--tous ni suivant)', async () => {
    const p = parentMoteur([]);
    await project(p, 'alpha', [{ title: 'Fini ailleurs' }, { title: 'Autre' }]);
    garderRunsVus(home, releve(1, [FINI]));
    const tous = JSON.parse((await cad(p, ENV, 'suivant', '--tous', '--json')).out) as T;
    expect(ids(tous)).toEqual(['alpha:L2']);
    const s = JSON.parse((await cad(p, ENV, 'suivant', '--json')).out) as { next: { lot: string } };
    expect(s.next.lot).toBe('L2');
    // le relevé plus récent reste celui gardé : la réponse en retard ne l'a pas remplacé
    expect(lireRunsVus(home).get('dark')?.lu).toBe(minutes(1));
  });

  it('témoin : un relevé gardé plus ancien (ou du même instant) que la réponse ne compte pas — la machine lue décide', async () => {
    for (const m of [-1, 0]) {
      home = tempDir();
      process.env.CADENCE_HOME = home;
      const p = parentMoteur([]);
      await project(p, 'alpha', [{ title: 'Fini ailleurs' }, { title: 'Autre' }]);
      garderRunsVus(home, releve(m, [FINI]));
      const tous = JSON.parse((await cad(p, ENV, 'suivant', '--tous', '--json')).out) as T;
      expect(ids(tous)).toEqual(['alpha:L1', 'alpha:L2']);
      // plus ancien : le relevé de la réponse le remplace ; même instant, l'un ou l'autre reste (aucun n'est plus récent)
      if (m < 0) expect(lireRunsVus(home).get('dark')).toEqual({ lu: T0.toISOString(), runs: [] });
    }
  });

  it('un run en cours au relevé plus récent tient son projet ; un run sans lot de la réponse en retard le tient encore', async () => {
    const p = parentMoteur([{ projet: 'beta' }], 1);
    await project(p, 'alpha', [{ title: 'A1' }]);
    await project(p, 'beta', [{ title: 'B1' }]);
    await project(p, 'gamma', [{ title: 'G1' }]);
    garderRunsVus(home, releve(1, [{ cle: 'alpha:L1', quoi: 'run L1 en cours sur dark (r8)', run: 'r8', enCours: true }]));
    const tous = JSON.parse((await cad(p, ENV, 'suivant', '--tous', '--json')).out) as T;
    expect(ids(tous)).toEqual(['gamma:L1']);
    expect(tous.skipped).toEqual([
      { project: 'alpha', reason: 'dépôt tenu : run L1 en cours sur dark (r8) (1 run au plus par dépôt)', plein: true },
      { project: 'beta', reason: 'dépôt tenu : run en cours sur dark (1 run au plus par dépôt)', plein: true },
    ]);
  });

  it('un run fini du relevé plus récent que le lead a fait oublier au moteur ne retient plus son lot', async () => {
    const p = parentMoteur([]);
    await project(p, 'alpha', [{ title: 'Oublié' }]);
    ecrireEtat(home, { ...lireEtat(home), runsIgnores: ['r9'] });
    garderRunsVus(home, releve(1, [FINI]));
    expect(ids(JSON.parse((await cad(p, ENV, 'suivant', '--tous', '--json')).out) as T)).toEqual(['alpha:L1']);
  });
});

describe('revue L1107 — mineurs 2 et 3 non reproduits : deux dossiers de même nom sont deux projets aux noms distincts', () => {
  it('g1/proj tenu, g2/proj ouvert sans lot : --project g2/proj dit « aucun lot tirable », g1/proj « sauté » ; « proj » seul est inconnu', async () => {
    const p = tempDir();
    await project(join(p, 'g1'), 'proj', [{ title: 'P1' }]);
    await project(join(p, 'g2'), 'proj', []);
    writeRun(home, join(p, 'g1'), 'r1', { lot: 'L1' });
    writeRun(home, join(p, 'g1'), 'r2', { lot: 'L9' }); // L1096 : deux runs remplissent le dépôt (moteur.parDepot, 2)
    const tous = async (...x: string[]) => JSON.parse((await cad(p, ENV, 'suivant', '--tous', '--json', '--depth', '2', ...x)).out) as T & { order: { project: string }[] };
    const t = await tous();
    expect(t.order.map((x) => x.project)).toEqual(['g1/proj', 'g2/proj']);
    expect((await tous('--project', 'g2/proj')).reason).toBe('aucun lot tirable du projet g2/proj');
    expect((await tous('--project', 'g1/proj')).reason).toBe('g1/proj sauté : dépôt tenu : cadence run r1 (L1) vivant, cadence run r2 (L9) vivant (2 runs au plus par dépôt)');
    expect((await tous('--project', 'proj')).reason).toBe('projet inconnu du tour : proj');
  });

  it('un run distant de g1/app (clé moteur:) ne tient que g1/app : le lot L1 de g2/app reste tirable', async () => {
    const p = parentMoteur([{ id: 'r7', projet: 'g1/app', lot: 'L1' }], 1);
    await project(join(p, 'g1'), 'app', [{ title: 'App g1' }]);
    await project(join(p, 'g2'), 'app', [{ title: 'App g2' }]);
    const t = JSON.parse((await cad(p, ENV, 'suivant', '--tous', '--json', '--depth', '2')).out) as T;
    expect(ids(t)).toEqual(['g2/app:L1']);
    expect(t.skipped).toEqual([{ project: 'g1/app', reason: 'dépôt tenu : run L1 en cours sur dark (r7) (1 run au plus par dépôt)', plein: true }]);
  });
});

describe('revue L1107 — mineur 4 : un seul texte pour le genre du lot et les lignes écartées', () => {
  it('la ligne du lot et les lignes « sauté » sont les mêmes dans cadence suivant et --tous', async () => {
    const p = tempDir();
    await project(p, 'alpha', [{ title: 'Commencé', doing: true }]);
    await project(p, 'proj', [{ title: 'Tenu' }]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    writeRun(home, p, 'r2', { lot: 'L9' }); // L1096 : deux runs remplissent le dépôt
    const s = (await cad(p, ENV, 'suivant')).out.split('\n');
    const t = (await cad(p, ENV, 'suivant', '--tous')).out.split('\n');
    expect(s[0]).toBe('alpha:L1 · Commencé · en cours sans run ni commit : à reprendre · créneaux libres 1 sur 3');
    expect(t[0]).toBe('1. alpha:L1 · Commencé · en cours sans run ni commit : à reprendre');
    const sautes = (x: string[]) => x.filter((l) => l.startsWith('  '));
    expect(sautes(t)).toEqual(sautes(s));
    expect(sautes(s)).toEqual(['  sauté proj : dépôt tenu : cadence run r1 (L1) vivant, cadence run r2 (L9) vivant (2 runs au plus par dépôt)']);
  });
});
