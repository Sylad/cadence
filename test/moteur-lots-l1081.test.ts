import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { heureOuverte, lireMoteur } from '../src/lead/moteur-config.js';
import { horsMoteur } from '../src/lead/hors-moteur.js';
import { lireRuns, substituer } from '../src/lead/moteur-machines.js';
import { fichierVerrou, lireJournal, prendreVerrou } from '../src/lead/moteur-etat.js';
import { processStart } from '../src/proc.js';
import { tempDir } from './helpers.js';

// L1081 (D-71) : le moteur de lots. Un passage remplit les places libres des machines déclarées (clé moteur:) avec les lots de cadence suivant,
// voit les runs délégués, ne relance jamais un lot lancé, passe au suivant sur un refus, saute un lot refusé deux fois, ne tire pas un lot de
// banc ni un lot d'un autre dépôt, récupère les runs finis, signale questions et trous ; mesure : trous et lots lancés par jour.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const T0 = new Date('2026-12-07T10:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-07', HOME: home, CADENCE_HOME: home }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

type LotDecl = { title: string; uses?: string[]; repos?: string[] };

async function project(parent: string, name: string, lots: LotDecl[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, T0, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const l of lots) {
    const id = plan.add(l.title, '2026-12-07', { estimate: 1, ...(l.uses ? { uses: l.uses } : {}) });
    if (l.repos) plan.setRepos(id, l.repos.map((path) => ({ path })));
  }
  plan.save();
  return dir;
}

/**
 * Un dossier parent dont les machines sont des scripts : l'état de chaque machine est le fichier `etat-<id>.json` (une liste de runs), le
 * lancement ajoute `<machine> <projet>:<lot>` à `lances.log` et refuse les lots listés dans `refus.txt`. L930 : il refuse aussi un lancement sans
 * CADENCE_RUN_ORDRE=moteur (la garde d'ordre de cadence run rejouerait le tirage), « garde d'ordre » dans la cause.
 */
function parent(machines: { id: string; places?: number }[], extra = ''): string {
  const p = tempDir();
  for (const m of machines) writeFileSync(join(p, `etat-${m.id}.json`), '[]');
  writeFileSync(join(p, 'refus.txt'), '');
  const lancer = `[ "$CADENCE_RUN_ORDRE" = moteur ] || { echo "garde d ordre" >&2; exit 4; }; grep -qx "$CADENCE_MOTEUR_PROJET:$CADENCE_MOTEUR_LOT" ${p}/refus.txt && { echo "dépôt sale" >&2; exit 3; }; echo "{machine} {projet}:{lot}" >> ${p}/lances.log`;
  const yaml = ['moteur:', '  machines:', ...machines.flatMap((m) => [
    `    - id: ${m.id}`, `      places: ${m.places ?? 1}`, `      lancer: '${lancer}'`, `      etat: 'cat etat-${m.id}.json'`,
    `      recuperer: 'echo "{projet}:{lot}" >> ${p}/recuperes.log'`,
  ]), extra].join('\n');
  writeFileSync(join(p, 'cadence.yaml'), `${yaml}\n`);
  return p;
}

const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);
const passe = (p: string, now = T0) => cad(p, now, 'moteur', 'passe');

describe('L1081 — moteur de lots', () => {
  it('R1 — remplit chaque place libre dans l\'ordre de cadence suivant, les dépôts libres d\'abord (L1096), et le journal compte les lots lancés du jour', async () => {
    const p = parent([{ id: 'm1' }, { id: 'm2' }]);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    await project(p, 'beta', [{ title: 'B1' }]);
    const r = await passe(p);
    expect(r.code).toBe(0);
    // L1096 : alpha a un run dès son lancement, le dépôt où rien ne tourne passe d'abord : la 2e machine prend beta, pas alpha:L2
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm2 beta:L1']);
    expect(r.out).toContain('lancé alpha:L1 sur m1');
    const b = await cad(p, plus(1), 'moteur', 'bilan', '--json');
    expect(JSON.parse(b.out)).toMatchObject({ jour: '2026-12-07', lances: 2, trous: 0 });
  });

  it('R2 — un lot lancé n\'est jamais relancé ; fini (absent de l\'état après la grâce), il est récupéré et la place reprend le lot suivant', async () => {
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    await passe(p);
    // pendant la grâce, l'état vide de la machine ne libère pas la place
    await passe(p, plus(1));
    expect(lances(p)).toEqual(['m1 alpha:L1']);
    const r = await passe(p, plus(10));
    expect(r.out).toContain('FINI alpha:L1 sur m1');
    expect(readFileSync(join(p, 'recuperes.log'), 'utf8').trim()).toBe('alpha:L1');
    // alpha:L1 reste todo au plan (le moteur n'y écrit rien) : cadence suivant le rendrait encore, le moteur ne le relance pas
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 alpha:L2']);
    await passe(p, plus(20));
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 alpha:L2']);
  });

  it('R3 — un run délégué vu sur une machine prend sa place, tient son dépôt, et son lot n\'est pas tiré', async () => {
    const p = parent([{ id: 'm1' }, { id: 'm2' }]);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    await project(p, 'beta', [{ title: 'B1' }]);
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify([{ projet: 'alpha', lot: 'L1' }]));
    const r = await passe(p);
    expect(r.out).toContain('machine m1 : 1/1 places prises');
    expect(lances(p)).toEqual(['m2 beta:L1']);
  });

  it('R4 — un lancement refusé passe au lot suivant ; refusé deux fois, le lot est sauté et signalé une fois au lead', async () => {
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', [{ title: 'A1' }]);
    await project(p, 'beta', [{ title: 'B1' }]);
    writeFileSync(join(p, 'refus.txt'), 'alpha:L1\n');
    const r1 = await passe(p);
    expect(r1.out).toContain('refusé alpha:L1 sur m1 (1/2) : code 3 : dépôt sale — lot suivant');
    expect(lances(p)).toEqual(['m1 beta:L1']);
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify([{ projet: 'beta', lot: 'L1', fini: true }]));
    await passe(p, plus(10)); // beta fini : alpha:L1 retenté, refusé une 2e fois
    const r3 = await passe(p, plus(20));
    expect(r3.out).toContain('? alpha:L1 : lancement refusé 2 fois : lot sauté');
    expect((await passe(p, plus(30))).out).not.toContain('? alpha:L1');
    expect(lances(p)).toEqual(['m1 beta:L1']);
    expect((await cad(p, plus(31), 'moteur', 'oublier', 'alpha:L1')).out).toContain('alpha:L1 oublié');
  });

  it('R5 — ni lot de banc ni lot dont le travail est dans un autre dépôt (repos:) ; place libre sans lot tirable : raison valable, pas de trou', async () => {
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', [{ title: 'Banc : bras Fable' }, { title: 'Mesure', uses: ['banc'] }, { title: 'Article à rafraîchir', repos: ['../ailleurs'] }]);
    const r = await passe(p);
    expect(lances(p)).toEqual([]);
    expect(r.out).toContain('libre, plan sans lot tirable');
    expect(JSON.parse((await cad(p, plus(1), 'moteur', 'bilan', '--json')).out).trous).toBe(0);
  });

  it('R6 — un trou (place libre, heure ouverte, sans raison valable) est signalé au-delà de signal minutes avec sa cause, puis compté au bilan', async () => {
    const p = parent([{ id: 'm1' }], '  signal: 10');
    await project(p, 'alpha', [{ title: 'A1' }]);
    writeFileSync(join(p, 'refus.txt'), 'alpha:L1\n');
    await passe(p);
    expect((await passe(p, plus(5))).out).not.toContain('⚠ trou');
    // la machine devient illisible : le trou ouvert à 10 h continue, signalé à 11 min ; à 12 min, alpha:L1 refusé deux fois est sauté :
    // la place libre reste un trou (un lot refusé deux fois n'est pas une raison valable), avec sa cause
    writeFileSync(join(p, 'etat-m1.json'), 'pas du json');
    const r = await passe(p, plus(11));
    expect(r.out).toContain('⚠ trou de 11 min sur m1 (place libre, heure ouverte, sans raison valable) : état illisible');
    writeFileSync(join(p, 'etat-m1.json'), '[]');
    const r12 = await passe(p, plus(12));
    expect(r12.out).toContain('trou : aucun lot tirable, projets sautés : alpha (L1 refusé 2 fois');
    const b = JSON.parse((await cad(p, plus(13), 'moteur', 'bilan', '--json')).out);
    expect(b).toMatchObject({ trous: 1, minutes: 13, lances: 0, refus: 2 });
    expect(b.detail[0]).toMatchObject({ ouvert: true, sautes: [{ projet: 'alpha', cause: expect.stringContaining('refusé 2 fois') }] });
    expect(lireJournal(home).filter((e) => e.type === 'signal')).toHaveLength(1);
  });

  it('R7 — une machine chaude (sondes de lancement:) reste libre sans trou ; une question d\'un run est signalée une fois', async () => {
    const sonde = JSON.stringify({ machines: [{ id: 'm1', cpuPercent: 10, memory: { availableBytes: 64e9 }, temperatures: { cpuCelsius: 95 } }, { id: 'm2', cpuPercent: 10, memory: { availableBytes: 64e9 } }] });
    const p = parent([{ id: 'm1' }, { id: 'm2', places: 2 }], 'lancement:\n  sondes: cat sonde.json');
    writeFileSync(join(p, 'sonde.json'), sonde);
    await project(p, 'alpha', [{ title: 'A1' }]);
    writeFileSync(join(p, 'etat-m2.json'), JSON.stringify({ runs: [{ projet: 'gamma', lot: 'L9', question: 'quel port ?' }] }));
    const r = await passe(p);
    expect(r.out).toContain('machine m1 : 0/1 places prises — libre, machine chaude : CPU 95 °C ≥ 85');
    expect(r.out).toContain('? gamma:L9 sur m2 : quel port ?');
    expect(lances(p)).toEqual(['m2 alpha:L1']);
    expect((await passe(p, plus(1))).out).not.toContain('quel port');
  });

  it('R8 — sans clé moteur: la commande refuse (code 2)', async () => {
    const p = tempDir();
    const r = await passe(p);
    expect(r.code).toBe(2);
    expect(r.err).toContain('aucune clé moteur:');
  });
});

// Revue du 07-12 (non conforme) : C1 une place libre sans lot n'a de raison valable que si aucun projet n'est sauté ; C2 verrou au pid
// ET à l'heure de démarrage ; C3 délai de lancement par machine, groupe tué, pas de second lot après un délai ; C4 trou et FINI au tour ;
// note du 07-12 : un run fini se reconnaît par son id, jamais par le lot (un lot relancé sur la même machine est récupéré et signalé).
describe('L1081 — revue du 07-12', () => {
  const ouvertures = () => lireJournal(home).filter((e) => e.type === 'ouverture');

  // L1096 (D-75) : un run délégué ne tient plus son dépôt (il compte au plafond moteur.parDepot) : le lot part à côté ; le trou reste pour ce qui
  // tient le dépôt entier (ici une porte), avant L1096 c'était le run délégué
  it('C1 — un projet sauté (dépôt tenu par une porte) fait de la place libre un trou, journalisé avec les projets sautés et leur cause', async () => {
    const p = parent([{ id: 'm1' }, { id: 'm2' }]);
    const alpha = await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify([{ projet: 'alpha', lot: 'L9' }]));
    const tenu = join(alpha, '.git', 'cadence', 'tenu');
    mkdirSync(tenu, { recursive: true });
    writeFileSync(join(tenu, `porte-${process.pid}.json`), JSON.stringify({
      pid: process.pid, start: processStart(process.pid) ?? undefined, kind: 'porte', label: 'cadence verify --gate abc1234', branch: 'main', since: '2026-12-07T09:30:00.000Z',
    }));
    const r = await passe(p);
    expect(lances(p)).toEqual([]);
    const cause = 'dépôt tenu : tenu par cadence verify --gate abc1234 depuis 09:30';
    expect(r.out).toContain(`machine m2 : 0/1 places prises — 1 libre, trou : aucun lot tirable, projets sautés : alpha (${cause})`);
    expect(r.out).not.toContain('plan sans lot tirable');
    expect(ouvertures()).toEqual([expect.objectContaining({ machine: 'm2', sautes: [{ projet: 'alpha', cause }] })]);
    expect(JSON.parse((await cad(p, plus(1), 'moteur', 'bilan', '--json')).out).trous).toBe(1);
  });

  it('C1 / L1096 — un run délégué seul ne tient plus son dépôt : un lot du même projet part à côté, sans trou', async () => {
    const p = parent([{ id: 'm1' }, { id: 'm2' }]);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify([{ projet: 'alpha', lot: 'L9' }]));
    const r = await passe(p);
    expect(lances(p)).toEqual(['m2 alpha:L1']);
    expect(r.out).toContain('machine m2 : 1/1 places prises');
    expect(ouvertures()).toEqual([]);
  });

  it('C1 — un plan illisible n\'est pas une raison valable : trou, cause « plan illisible »', async () => {
    const p = parent([{ id: 'm1' }]);
    const beta = await project(p, 'beta', [{ title: 'B1' }]);
    writeFileSync(join(beta, '.cadence/raf.yaml'), 'lots: [[[ pas du yaml\n');
    const r = await passe(p);
    expect(lances(p)).toEqual([]);
    expect(r.out).toMatch(/trou : aucun lot tirable, projets sautés : beta \(plan illisible/);
    expect(ouvertures()[0]!.sautes).toEqual([{ projet: 'beta', cause: expect.stringMatching(/^plan illisible/) }]);
  });

  it('C1 — un lot lancé, fini et pas intégré n\'est pas une raison valable : trou « à intégrer »', async () => {
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', [{ title: 'A1' }]);
    await passe(p);
    const r = await passe(p, plus(10));
    expect(r.out).toContain('FINI alpha:L1 sur m1');
    expect(r.out).toContain('trou : aucun lot tirable, projets sautés : alpha (L1 lancé, run fini : à intégrer');
    expect(lances(p)).toEqual(['m1 alpha:L1']);
  });

  it('C1 — sans projet sauté, la place libre sans lot reste une raison valable (pas de trou)', async () => {
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', []);
    const r = await passe(p);
    expect(r.out).toContain('libre, plan sans lot tirable');
    expect(ouvertures()).toEqual([]);
  });

  it('C2 — le verrou du passage porte pid et heure de démarrage : un pid vivant repris par un autre processus ne le tient pas', () => {
    const rendre = prendreVerrou(home)!;
    expect(JSON.parse(readFileSync(fichierVerrou(home), 'utf8'))).toEqual({ pid: process.pid, start: processStart(process.pid) });
    expect(prendreVerrou(home)).toBeNull(); // tenu par ce processus, vivant
    rendre();
    // après un redémarrage : le même pid, vivant, mais un autre processus (autre heure de démarrage) — le verrou est repris
    writeFileSync(fichierVerrou(home), JSON.stringify({ pid: process.pid, start: 'Mon Dec  7 03:00:00 2026' }));
    const repris = prendreVerrou(home);
    expect(repris).not.toBeNull();
    repris!();
    // un verrou d'avant (pid seul) d'un processus vivant tient toujours ; un verrou illisible est repris
    writeFileSync(fichierVerrou(home), String(process.pid));
    expect(prendreVerrou(home)).toBeNull();
    writeFileSync(fichierVerrou(home), 'n\'importe quoi');
    expect(prendreVerrou(home)).not.toBeNull();
  });

  it('C3 — délai de lancement par machine : au délai, tout le groupe de processus est tué et aucun second lot n\'est tiré sur la machine', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'etat-m1.json'), '[]');
    const lancer = `sleep 30 & echo $! >> ${p}/bg.pids; echo "{projet}:{lot}" >> ${p}/essais.log; sleep 30`;
    writeFileSync(join(p, 'cadence.yaml'), `moteur:\n  machines:\n    - id: m1\n      places: 2\n      delai: 1\n      lancer: '${lancer}'\n      etat: 'cat etat-m1.json'\n`);
    await project(p, 'alpha', [{ title: 'A1' }]);
    await project(p, 'beta', [{ title: 'B1' }]);
    const t = Date.now();
    const r = await passe(p);
    expect(Date.now() - t).toBeLessThan(10_000);
    expect(r.out).toContain('refusé alpha:L1 sur m1 (1/2) : sans réponse en 1 s');
    expect(r.out).toContain('plus de lancement sur m1 à ce passage');
    expect(readFileSync(join(p, 'essais.log'), 'utf8').trim().split('\n')).toEqual(['alpha:L1']);
    const bg = Number(readFileSync(join(p, 'bg.pids'), 'utf8').trim());
    await new Promise((ok) => setTimeout(ok, 200));
    expect(() => process.kill(bg, 0)).toThrow(); // l'enfant en arrière-plan du sh est mort avec son groupe
  });

  it('un run fini se reconnaît par son id : un lot relancé sur la même machine est récupéré et signalé ; lead tour montre trou et FINI non lus', async () => {
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', [{ title: 'A1' }]);
    const etat = (runs: object[]) => writeFileSync(join(p, 'etat-m1.json'), JSON.stringify(runs));
    await passe(p);
    etat([{ id: 'r1', projet: 'alpha', lot: 'L1' }]);
    await passe(p, plus(1));
    etat([{ id: 'r1', projet: 'alpha', lot: 'L1', fini: true }]);
    // le run r1 se montre fini : FINI tout de suite, sans attendre la grâce
    expect((await passe(p, plus(2))).out).toContain('FINI alpha:L1 sur m1 (run r1)');
    expect((await passe(p, plus(3))).out).toContain('à intégrer');
    expect((await cad(p, plus(31), 'moteur', 'oublier', 'alpha:L1')).out).toContain('alpha:L1 oublié');
    // oublié : l'ancien run fini r1 ne retient plus le lot, il est relancé sur la même machine
    await passe(p, plus(32));
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 alpha:L1']);
    etat([{ id: 'r1', projet: 'alpha', lot: 'L1', fini: true }, { id: 'r2', projet: 'alpha', lot: 'L1' }]);
    expect((await passe(p, plus(33))).out).toContain('machine m1 : 1/1 places prises');
    etat([{ id: 'r1', projet: 'alpha', lot: 'L1', fini: true }, { id: 'r2', projet: 'alpha', lot: 'L1', fini: true }]);
    expect((await passe(p, plus(34))).out).toContain('FINI alpha:L1 sur m1 (run r2)');
    expect(readFileSync(join(p, 'recuperes.log'), 'utf8').trim().split('\n')).toEqual(['alpha:L1', 'alpha:L1']);
    expect(lireJournal(home).filter((e) => e.type === 'fini').map((e) => e.run)).toEqual(['r1', 'r2']);
    // C4 : le tour montre le trou ouvert et le FINI non lu ; lu, le FINI n'y est plus
    const tour = await cad(p, plus(40), 'lead', 'tour');
    expect(tour.out).toContain('moteur : trou ouvert sur m1 depuis 10:34 UTC (6 min) : aucun lot tirable, projets sautés : alpha (L1 lancé, run fini : à intégrer');
    expect(tour.out).toContain('moteur : FINI non lu alpha:L1 sur m1 (run r2) à 10:34 UTC — cadence moteur lu alpha:L1');
    expect((await cad(p, plus(41), 'moteur', 'lu', 'alpha:L1')).out).toBe('1 FINI marqué lu');
    expect((await cad(p, plus(42), 'lead', 'tour')).out).not.toContain('FINI non lu');
  });

  it('C4 — le tour montre le dernier trou refermé quand aucun n\'est ouvert', async () => {
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', [{ title: 'A1' }]);
    writeFileSync(join(p, 'etat-m1.json'), 'pas du json');
    await passe(p);
    writeFileSync(join(p, 'etat-m1.json'), '[]');
    await passe(p, plus(7));
    expect((await cad(p, plus(8), 'lead', 'tour')).out).toContain('moteur : dernier trou sur m1 le 2026-12-07 à 10:00 UTC, 7 min : état illisible');
  });
});

describe('L1081 — pièces du moteur', () => {
  it('heures ouvertes : plage simple, plage qui passe minuit, aucune plage', () => {
    const cfg = lireMoteur('c.yaml', { machines: [{ id: 'a', lancer: 'x', etat: 'y' }], heures: ['22:00-06:00', '12:00-13:00'] });
    const a = (h: number, m = 0) => new Date(2026, 11, 7, h, m);
    expect(heureOuverte(cfg.heures, a(23))).toBe(true);
    expect(heureOuverte(cfg.heures, a(5, 59))).toBe(true);
    expect(heureOuverte(cfg.heures, a(6))).toBe(false);
    expect(heureOuverte(cfg.heures, a(12, 30))).toBe(true);
    expect(heureOuverte([], a(3))).toBe(true);
  });

  it('la clé est vérifiée : clé inconnue, commande absente, id en double, heure invalide', () => {
    const m = { id: 'a', lancer: 'x', etat: 'y' };
    expect(() => lireMoteur('c', { machines: [m], pile: [] })).toThrow('moteur.pile inconnue');
    expect(() => lireMoteur('c', { machines: [{ id: 'a', etat: 'y' }] })).toThrow('lancer doit être une commande');
    expect(() => lireMoteur('c', { machines: [m, m] })).toThrow('déclaré deux fois');
    expect(() => lireMoteur('c', { machines: [m], heures: ['7h-23h'] })).toThrow('heure invalide');
    expect(lireMoteur('c', { machines: [m] })).toMatchObject({ signal: 10, grace: 3, machines: [{ places: 1, delai: 600 }] });
    expect(lireMoteur('c', { machines: [{ ...m, delai: 30 }] }).machines[0]!.delai).toBe(30);
    expect(() => lireMoteur('c', { machines: [{ ...m, delai: 0 }] })).toThrow('delai doit être un nombre de secondes > 0');
  });

  it('les commandes : valeurs posées, une valeur non sûre refusée ; la sortie d\'état en liste ou en { runs }', () => {
    expect(substituer('go {projet} {lot}', { projet: 'a/b', lot: 'L1', dir: '/x y', machine: 'm' })).toEqual({ cmd: 'go a/b L1' });
    expect(substituer('cd {dir}', { projet: 'a', lot: 'L1', dir: '/x y', machine: 'm' })).toMatchObject({ erreur: expect.stringContaining('$CADENCE_MOTEUR_DIR') });
    expect(lireRuns('{"runs":[{"projet":"a","lot":"L1","question":true}]}')).toEqual([{ projet: 'a', lot: 'L1', question: 'question en attente' }]);
    // L1049 : une entrée sans projet n'est plus omise (une machine pleine lue vide) : la sortie est refusée
    expect(() => lireRuns('{"runs":[{"projet":"a","lot":"L1"},{"lot":"L2"}]}')).toThrow('entrée 1 sans « projet »');
    expect(lireRuns('[{"id":"r1","projet":"a"},{"run":"r2","projet":"b","fini":true}]')).toEqual([{ id: 'r1', projet: 'a' }, { id: 'r2', projet: 'b', fini: true }]);
    expect(() => lireRuns('{}')).toThrow('ni liste');
  });

  it('hors moteur : titre « Banc », uses: banc, repos:', () => {
    expect(horsMoteur({ title: 'Banc : bras Fable' })).toContain('banc');
    expect(horsMoteur({ title: 'Mesure', uses: ['banc'] })).toContain('banc');
    expect(horsMoteur({ title: 'Article', repos: [{ path: '../x' }] })).toContain('autre dépôt');
    expect(horsMoteur({ title: 'Bancal' })).toBeNull();
  });
});
