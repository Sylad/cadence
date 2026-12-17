import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { lireMoteur } from '../src/lead/moteur-config.js';
import { lireEtat, lireJournal } from '../src/lead/moteur-etat.js';
import { substituer } from '../src/lead/moteur-machines.js';
import { ajouterRun, pleinTexte, unir, type Ailleurs } from '../src/lead/suivant-runs.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1096 (D-75) : le moteur producteur-consommateurs. Un run ne tient plus son dépôt : au plus moteur.parDepot runs par dépôt (2), runs du
// registre, runs délégués et lots lancés comptés une fois ; les dépôts où rien ne tourne d'abord ; un dépôt plein ou un lot en revue est une
// raison valable, pas un trou ; affinité projet → machines. Les cas de la revue du 13-12 (majeur 4) et du second avis Codex y sont rejoués.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-12T10:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const env = { RAF_TODAY: '2026-12-12', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' };
  const code = await run(argv, { cwd: dir, env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet sous `parent`, ses lots au plan (`doing` : en cours ; `files` : note « fichiers : »), son dépôt git. */
async function project(parent: string, name: string, lots: { title: string; doing?: boolean; files?: string }[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, T0, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const l of lots) {
    const id = plan.add(l.title, '2026-12-12', { estimate: 1 });
    if (l.files) plan.note(id, `fichiers : ${l.files}`, '2026-12-12');
    if (l.doing) plan.setStatus(id, 'doing', '2026-12-12');
  }
  plan.save();
  return dir;
}

/** Un dossier parent : machines-scripts (état `etat-<id>.json`, lancement noté dans `lances.log`), `extra` ajouté sous `moteur:`. */
function parent(machines: { id: string; places?: number }[], extra: string[] = []): string {
  const p = tempDir();
  for (const m of machines) writeFileSync(join(p, `etat-${m.id}.json`), '[]');
  const lancer = `echo "{machine} {projet}:{lot}" >> ${p}/lances.log`;
  writeFileSync(join(p, 'cadence.yaml'), ['moteur:', ...extra, '  machines:', ...machines.flatMap((m) => [
    `    - id: ${m.id}`, `      places: ${m.places ?? 1}`, `      lancer: '${lancer}'`, `      etat: 'cat etat-${m.id}.json'`,
  ]), ''].join('\n'));
  return p;
}

const etat = (p: string, id: string, runs: object[] | string): void => writeFileSync(join(p, `etat-${id}.json`), typeof runs === 'string' ? runs : JSON.stringify(runs));
const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);
const passe = (p: string, now = T0) => cad(p, now, 'moteur', 'passe');
type Tous = {
  lots: { project: string; lot: string; kind: string; beside?: string[] }[]; reason?: string;
  skipped: { project: string; reason: string }[]; waiting: { project: string; lot: string; reason: string }[];
};
const tous = async (p: string, now = T0): Promise<{ code: number; t: Tous }> => {
  const j = await cad(p, now, 'suivant', '--tous', '--json');
  return { code: j.code, t: JSON.parse(j.out) as Tous };
};
const ids = (t: Tous): string[] => t.lots.map((l) => `${l.project}:${l.lot}`);

describe('L1096 — les runs d\'un dépôt, comptés une fois', () => {
  const compte = (...rs: { lot?: string; id?: string; machine?: string }[]): number => {
    const a: Ailleurs = new Map();
    for (const r of rs) ajouterRun(a, 'x', { ...r, quoi: 'q' });
    return a.get('x')!.length;
  };

  it('un run se reconnaît par son id ; sans id, par son lot ; deux ids d\'un même lot sont deux runs, quel que soit l\'ordre des mentions', () => {
    expect(compte({ lot: 'L1' }, { lot: 'L1', id: 'r1' })).toBe(1);
    expect(compte({ lot: 'L1', id: 'r1' }, { lot: 'L1', id: 'r2' })).toBe(2);
    // le lot sans id prend l'id du run qu'il désigne : le second run reste compté, dans les deux ordres
    expect(compte({ lot: 'L1' }, { lot: 'L1', id: 'r1' }, { lot: 'L1', id: 'r2' })).toBe(2);
    expect(compte({ lot: 'L1', id: 'r1' }, { lot: 'L1', id: 'r2' }, { lot: 'L1' })).toBe(2);
    expect(compte({ id: 'r1' }, { id: 'r1', lot: 'L1' })).toBe(1);
    // ni id ni lot : jamais confondus
    expect(compte({}, {})).toBe(2);
    expect(unir([{ lot: 'L1', quoi: 'a' }], [{ lot: 'L1', id: 'r1', quoi: 'b' }])).toEqual([{ lot: 'L1', id: 'r1', quoi: 'a' }]);
  });

  it('second avis Codex : deux machines qui montrent chacune un run sans id du même lot ont deux runs ; la même machine, ou le registre local, un seul', () => {
    expect(compte({ lot: 'L1', machine: 'dark' }, { lot: 'L1', machine: 'mini' })).toBe(2);
    expect(compte({ lot: 'L1', machine: 'dark' }, { lot: 'L1', machine: 'dark' })).toBe(1);
    // le lot lancé sur dark (sans id encore) et le run que dark montre ensuite avec son id : un run
    expect(compte({ lot: 'L1', machine: 'dark' }, { lot: 'L1', id: 'r1', machine: 'dark' })).toBe(1);
    // un lot lancé sur mini sans id et un run r1 de dark : deux runs
    expect(compte({ lot: 'L1', machine: 'mini' }, { lot: 'L1', id: 'r1', machine: 'dark' })).toBe(2);
    // le registre local (sans machine) et la même machine lue par `etat: registre` : un run
    expect(compte({ lot: 'L1', id: 'r1' }, { lot: 'L1', machine: 'big' })).toBe(1);
  });

  it('plein au plafond, pas avant ; la raison nomme les runs et le plafond', () => {
    const r = [{ lot: 'L1', quoi: 'run A' }, { lot: 'L2', quoi: 'run B' }];
    expect(pleinTexte(r.slice(0, 1), 2)).toBeNull();
    expect(pleinTexte(r, 2)).toBe('run A, run B (2 runs au plus par dépôt)');
    expect(pleinTexte(r.slice(0, 1), 1)).toBe('run A (1 run au plus par dépôt)');
  });

  it('moteur.parDepot : entier ≥ 1, 2 par défaut ; affinite : projet → machines déclarées, liste non vide', () => {
    const m = (x: object = {}) => ({ id: 'm1', lancer: 'true', etat: 'true', ...x });
    expect(lireMoteur('f', { machines: [m()] }).parDepot).toBe(2);
    expect(lireMoteur('f', { parDepot: 3, machines: [m()] }).parDepot).toBe(3);
    for (const v of [0, 1.5, '2', -1]) expect(() => lireMoteur('f', { parDepot: v, machines: [m()] })).toThrow(/parDepot/);
    expect([...lireMoteur('f', { affinite: { fonds: 'm1' }, machines: [m()] }).affinite]).toEqual([['fonds', ['m1']]]);
    expect(lireMoteur('f', { machines: [m()] }).affinite.size).toBe(0);
    expect(() => lireMoteur('f', { affinite: { fonds: ['m9'] }, machines: [m()] })).toThrow(/m9/);
    expect(() => lireMoteur('f', { affinite: { fonds: [] }, machines: [m()] })).toThrow(/affinite\.fonds/);
    expect(() => lireMoteur('f', { affinite: ['fonds'], machines: [m()] })).toThrow(/affinite/);
  });
});

describe('L1096 — cadence suivant et --tous : un run ne tient plus son dépôt', () => {
  it('à côté d\'un run délégué, les dépôts où rien ne tourne d\'abord ; un dépôt à son plafond est sauté, dit plein', async () => {
    const p = parent([{ id: 'dark' }], ['  parDepot: 2']);
    await project(p, 'alpha', [{ title: 'A1', doing: true }, { title: 'A2' }]);
    await project(p, 'beta', [{ title: 'B1' }]);
    await project(p, 'gamma', [{ title: 'G1' }, { title: 'G2' }, { title: 'G3' }]);
    etat(p, 'dark', [{ id: 'd1', projet: 'alpha', lot: 'L1' }, { id: 'd7', projet: 'gamma', lot: 'L1' }, { id: 'd8', projet: 'gamma', lot: 'L2' }]);
    const { code, t } = await tous(p);
    expect(code).toBe(0);
    // beta (rien n'y tourne) d'abord, puis alpha à côté de son run ; gamma a ses 2 runs : plein, aucun de ses lots
    expect(ids(t)).toEqual(['beta:L1', 'alpha:L2']);
    expect(t.lots[1]!.beside).toEqual(['L1']);
    expect(t.waiting).toContainEqual({ project: 'alpha', lot: 'L1', reason: 'L1 tourne : run L1 en cours sur dark (d1)' });
    expect(t.skipped).toEqual([{ project: 'gamma', reason: 'dépôt tenu : run L1 en cours sur dark (d7), run L2 en cours sur dark (d8) (2 runs au plus par dépôt)', plein: true }]);
    const texte = await cad(p, T0, 'suivant', '--tous');
    expect(texte.out.split('\n').slice(0, 2)).toEqual(['1. beta:L1 · B1 · neuf', '2. alpha:L2 · A2 · neuf · à côté du run de L1']);
    // sans --tous, le même premier lot
    expect(JSON.parse((await cad(p, T0, 'suivant', '--json')).out).next).toMatchObject({ project: 'beta', lot: 'L1' });
  });

  it('moteur.parDepot: 1 : un run délégué remplit son dépôt', async () => {
    const p = parent([{ id: 'dark' }], ['  parDepot: 1']);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    etat(p, 'dark', [{ id: 'd1', projet: 'alpha', lot: 'L1' }]);
    const { code, t } = await tous(p);
    expect(code).toBe(1);
    expect(t.skipped).toEqual([{ project: 'alpha', reason: 'dépôt tenu : run L1 en cours sur dark (d1) (1 run au plus par dépôt)', plein: true }]);
  });

  it('un run du registre local et un run délégué du même dépôt comptent ensemble au plafond', async () => {
    const p = parent([{ id: 'dark' }]);
    await project(p, 'proj', [{ title: 'P1' }, { title: 'P2' }, { title: 'P3' }]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    etat(p, 'dark', [{ id: 'd2', projet: 'proj', lot: 'L2' }]);
    const { t } = await tous(p);
    expect(t.lots).toEqual([]);
    expect(t.skipped[0]!.reason).toBe('dépôt tenu : cadence run r1 (L1) vivant, run L2 en cours sur dark (d2) (2 runs au plus par dépôt)');
  });

  it('un lot en revue (run délégué fini) ne bloque pas son projet : le suivant du plan est proposé ; rien de tirable : code 1 et la raison', async () => {
    const p = parent([{ id: 'dark' }]);
    await project(p, 'alpha', [{ title: 'A1', doing: true }, { title: 'A2' }]);
    etat(p, 'dark', [{ id: 'd1', projet: 'alpha', lot: 'L1', fini: true }]);
    const { t } = await tous(p);
    expect(ids(t)).toEqual(['alpha:L2']);
    expect(t.waiting[0]).toMatchObject({ project: 'alpha', lot: 'L1' });
    const vide = parent([{ id: 'dark' }]);
    await project(vide, 'alpha', []);
    const r = await tous(vide);
    expect(r.code).toBe(1);
    expect(r.t.reason).toBeTruthy();
  });

  it('fichiers déclarés des deux côtés qui se recoupent : le lot est écarté, le suivant disjoint (ou sans note) part à côté', async () => {
    const p = parent([{ id: 'dark' }]);
    await project(p, 'alpha', [
      { title: 'A1', doing: true, files: 'src/a.ts' }, { title: 'A2', files: 'src/a.ts' }, { title: 'A3', files: 'docs/x.md' }, { title: 'A4' },
    ]);
    etat(p, 'dark', [{ id: 'd1', projet: 'alpha', lot: 'L1' }]);
    expect(ids((await tous(p)).t)).toEqual(['alpha:L3', 'alpha:L4']);
  });

  it('revue L1096, majeur 4 : un run sans lot (registre, ou une machine dont etat omet lot) : aucun lot en cours du dépôt n\'est repris, un neuf part à côté', async () => {
    const p = parent([{ id: 'dark', places: 2 }]);
    await project(p, 'alpha', [{ title: 'A1', doing: true }, { title: 'A2' }]);
    // le registre local : writeRun pose le dépôt du projet `proj`
    const q = parent([{ id: 'dark' }]);
    await project(q, 'proj', [{ title: 'P1', doing: true }, { title: 'P2' }]);
    writeRun(home, q, 'r2', {});
    const a = (await tous(q)).t;
    expect(ids(a)).toEqual(['proj:L2']);
    expect(a.waiting).toContainEqual({ project: 'proj', lot: 'L1', reason: 'L1 en cours, pas repris : cadence run r2 vivant tourne dans le dépôt sans lot connu, peut-être le sien' });
    // la même chose pour un run délégué dont la machine ne dit pas le lot
    etat(p, 'dark', [{ id: 'd1', projet: 'alpha' }]);
    const b = (await tous(p)).t;
    expect(ids(b)).toEqual(['alpha:L2']);
    expect(b.waiting.map((w) => w.lot)).toContain('L1');
    // le moteur ne le relance pas non plus : il lance le neuf à côté
    await passe(p);
    expect(lances(p)).toEqual(['dark alpha:L2']);
  });

  it('second avis Codex : une coupure ssh après la grâce ne fait pas sortir du plafond un run connu (relevé gardé)', async () => {
    const p = parent([{ id: 'dark' }], ['  parDepot: 1']);
    await project(p, 'alpha', [{ title: 'A1', doing: true }, { title: 'A2' }]);
    etat(p, 'dark', [{ id: 'd1', projet: 'alpha', lot: 'L1' }]);
    expect((await tous(p)).t.lots).toEqual([]);
    // la machine ne répond plus : son dernier relevé dit L1 en cours, le dépôt reste plein
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace(`'cat etat-dark.json'`, `'exit 255'`));
    const { t } = await tous(p, plus(10));
    expect(t.lots).toEqual([]);
    expect(t.skipped[0]).toMatchObject({ project: 'alpha', plein: true });
    expect(t.skipped[0]!.reason).toContain('run L1 en cours sur dark (d1) au dernier relevé lu');
  });

  it('second avis Codex : deux machines montrent chacune un run sans id du même lot : deux runs, le dépôt est plein', async () => {
    const p = parent([{ id: 'dark' }, { id: 'mini' }]);
    await project(p, 'alpha', [{ title: 'A1', doing: true }, { title: 'A2' }]);
    etat(p, 'dark', [{ projet: 'alpha', lot: 'L1' }]);
    etat(p, 'mini', [{ projet: 'alpha', lot: 'L1' }]);
    const { t } = await tous(p);
    expect(t.lots).toEqual([]);
    expect(t.skipped[0]).toMatchObject({ project: 'alpha', plein: true });
  });

  it('second avis Codex : un lot abandonné au plan pendant la lecture des machines n\'est pas proposé', async () => {
    const p = parent([{ id: 'dark' }]);
    const dir = await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    // la commande d'état de dark passe L1 à dropped avant de répondre : le tour était déjà lu
    const plan = join(dir, '.cadence/raf.yaml');
    writeFileSync(join(p, 'abandon.sh'), `sed -i '/id: L1$/,/status:/ s/status: todo/status: dropped/' ${plan}; echo '[]'\n`);
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace(`'cat etat-dark.json'`, `'sh abandon.sh'`));
    const { t } = await tous(p);
    expect(readFileSync(plan, 'utf8')).toMatch(/id: L1\n(.*\n)*?\s+status: dropped/);
    expect(ids(t)).toEqual(['alpha:L2']);
  });
});

describe('L1096 — le moteur enchaîne', () => {
  it('trois places, un projet à trois lots : deux partent au même passage ; la place restante a une raison valable (dépôt plein), pas un trou', async () => {
    const p = parent([{ id: 'm1', places: 3 }]);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }, { title: 'A3' }]);
    const r = await passe(p);
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 alpha:L2']);
    // les places dites prises comptent les lancements du passage, même quand la place qui reste a une raison valable
    expect(r.out).toContain('machine m1 : 2/3 places prises — libre, plan sans lot tirable');
    expect(r.out).toContain('(2 runs au plus par dépôt)');
    etat(p, 'm1', [{ id: 'r1', projet: 'alpha', lot: 'L1' }, { id: 'r2', projet: 'alpha', lot: 'L2' }]);
    const r2 = await passe(p, plus(15));
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 alpha:L2']);
    expect(r2.out).not.toContain('trou');
    expect(lireJournal(home).filter((e) => e.type === 'ouverture')).toEqual([]);
  });

  it('les dépôts libres d\'abord : beta part avant le 2e lot d\'alpha', async () => {
    const p = parent([{ id: 'm1', places: 2 }]);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    await project(p, 'beta', [{ title: 'B1' }]);
    await passe(p);
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 beta:L1']);
  });

  it('affinité : un projet lié à une machine n\'est tiré que sur elle ; sans place sur elle, il attend, sans être tenté ailleurs ni refusé', async () => {
    const p = parent([{ id: 'linux', places: 2 }, { id: 'windows' }], ['  affinite:', '    fonds: [windows]']);
    await project(p, 'fonds', [{ title: 'F1' }, { title: 'F2' }]);
    await project(p, 'web', [{ title: 'W1' }]);
    await passe(p);
    expect(lances(p).sort()).toEqual(['linux web:L1', 'windows fonds:L1']);
    await passe(p, plus(1));
    expect(lances(p).filter((l) => l.startsWith('linux'))).toEqual(['linux web:L1']);
    expect(lireEtat(home).refus).toEqual({});
  });

  it('second avis Codex : un lot relancé encore en cours sur une machine devenue illisible, et son ancien run fini ailleurs : le passage ne plante pas', async () => {
    const p = parent([{ id: 'm1' }, { id: 'm2', places: 3 }], ['  parDepot: 3']);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    await passe(p);
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm2 alpha:L2']);
    // m1 ne répond plus (le lancement de L1 reste en cours) ; m2 montre un ancien run fini de L1 et rien d'autre
    etat(p, 'm1', 'pas du json');
    etat(p, 'm2', [{ id: 'vieux', projet: 'alpha', lot: 'L1', fini: true }, { id: 'r2', projet: 'alpha', lot: 'L2' }]);
    const r = await passe(p, plus(10));
    expect(r.code).toBe(0);
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm2 alpha:L2']);
    // L1 court encore (son lancement n'est pas fini) : ni « à intégrer » ni trou pour la place libre de m2
    expect(r.out).not.toContain('à intégrer');
    expect(r.out).toContain('machine m2 : 1/3 places prises — libre, plan sans lot tirable');
  });

  it('un dépôt tenu par autre chose qu\'un run (plan illisible) reste un trou : seul le plafond par dépôt est une raison valable', async () => {
    const p = parent([{ id: 'm1' }]);
    const dir = await project(p, 'alpha', [{ title: 'A1' }]);
    writeFileSync(join(dir, '.cadence/raf.yaml'), 'lots: [');
    const r = await passe(p);
    expect(r.out).toMatch(/1 libre, trou : aucun lot tirable, projets sautés : alpha \(plan illisible/);
  });
});

describe('L1096 — {run} dans les commandes des machines (recuperer pousse la branche du run)', () => {
  it('{run} vaut l\'id du run ; sans id connu, la commande est refusée et dit pourquoi ; une valeur pas sûre est refusée', () => {
    const v = { projet: 'alpha', lot: 'L1', dir: '/d', machine: 'dark' };
    expect(substituer('git push origin cadence/run-{run}:refs/heads/lot/{lot}', { ...v, run: '20261212-1000-ab12' }))
      .toEqual({ cmd: 'git push origin cadence/run-20261212-1000-ab12:refs/heads/lot/L1' });
    expect(substituer('push {run}', v)).toEqual({ erreur: '{run} sans run : la machine n\'a montré aucun id de run pour ce lot' });
    expect(substituer('push {run}', { ...v, run: 'a;b' })).toMatchObject({ erreur: expect.stringContaining('$CADENCE_MOTEUR_RUN') });
  });
});
