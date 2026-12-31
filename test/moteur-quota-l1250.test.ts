import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { contexteHeure } from '../src/gardes/heure.js';
import { trouverMoteur } from '../src/lead/moteur-config.js';
import { ecrireEtat, lireEtat, lireJournal, prendreVerrou } from '../src/lead/moteur-etat.js';
import { lireRuns } from '../src/lead/moteur-machines.js';
import { murDeQuota, murEnVigueur, murRelu, raisonDuMur, tourDeReprise } from '../src/lead/moteur-quota.js';
import { runsVivantsParMachine } from '../src/lead/runs-distants.js';
import { liveRuns, quotaRuns } from '../src/registre/registry.js';
import { executerRun } from '../v2/src/run/run.js';
import type { Executeur } from '../v2/src/session/claude.js';
import { dead, reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1250 (issue Sylad/cadence#95, note du 18-12 de .cadence/raf.yaml) : le moteur et le mur de quota. La séquence de l'issue : 12 passes,
// 2 places, mur à 12:02, remise à zéro à 12:50 ; mesure : 0 lancement pendant le mur. L'état d'un run qui attend est celui que
// v2/src/run/run.ts écrit (v2/test/run-quota.test.ts : { etat: 'quota', quota: { limite, reprise } }), son inscription celle de writeRun.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const JOUR = '2026-12-18';
const MIDI = new Date(`${JOUR}T12:00:00Z`);
const a = (min: number): Date => new Date(MIDI.getTime() + min * 60_000);
const RESET = `${JOUR}T12:50:00.000Z`;

async function cad(dir: string, now: Date, argv: string[], env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: JOUR, HOME: home, CADENCE_HOME: home, ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function project(parent: string, name: string, lots: string[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, MIDI, ['init', '--project', name, '--no-hook']);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const t of lots) plan.add(t, JOUR, { estimate: 1 });
  plan.save();
  return dir;
}

/** Un dossier parent : chaque machine lance en écrivant `<machine> <projet>:<lot>` dans lances.log ; son état est le registre local ou `etat-<id>.json`. */
function parent(machines: { id: string; places?: number; registre?: boolean }[], extra = ''): string {
  const p = tempDir();
  for (const m of machines) if (!m.registre) writeFileSync(join(p, `etat-${m.id}.json`), '[]');
  const yaml = ['moteur:', '  machines:', ...machines.flatMap((m) => [
    `    - id: ${m.id}`, `      places: ${m.places ?? 1}`, `      lancer: 'echo "{machine} {projet}:{lot}" >> ${p}/lances.log'`,
    `      etat: ${m.registre ? 'registre' : `'cat etat-${m.id}.json'`}`,
  ]), extra].join('\n');
  writeFileSync(join(p, 'cadence.yaml'), `${yaml}\n`);
  return p;
}

const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);
const passe = (p: string, now: Date) => cad(p, now, ['moteur', 'passe']);
const duType = (type: string) => lireJournal(home).filter((e) => e.type === type);

/** L'état d'un run inscrit par writeRun, réécrit comme cadence run l'écrit : en attente du quota (`reprise`), en cours, ou autre. */
function etatRun(dir: string, id: string, etat: string, o: { reprise?: string | null; lot?: string; repo: string }): void {
  const quota = o.reprise === undefined ? {} : { quota: { limite: '5h', reprise: o.reprise } };
  writeFileSync(join(dir, `proj-${id}.json`), JSON.stringify({ id, repo: o.repo, etat, ...(o.lot ? { lot: o.lot } : {}), ...quota, cout_usd: 1.2 }));
}

describe('L1250 — la séquence de l\'issue #95 : 12 passes, 2 places, mur à 12:02, remise à zéro à 12:50', () => {
  it('etat: registre — les deux runs qui attendent gardent leurs places, 0 lancement pendant le mur, une ligne au journal, puis les places se libèrent', async () => {
    const p = parent([{ id: 'ici', places: 2, registre: true }]);
    const d = { alpha: await project(p, 'alpha', ['A1']), beta: await project(p, 'beta', ['B1']), gamma: await project(p, 'gamma', ['G1']), delta: await project(p, 'delta', ['D1']) };
    // passe 1, 12:00 : les deux places sont remplies
    expect((await passe(p, a(0))).code).toBe(0);
    expect(lances(p)).toEqual(['ici alpha:L1', 'ici beta:L1']);
    writeRun(home, p, 'ra', { repo: d.alpha, lot: 'L1' });
    writeRun(home, p, 'rb', { repo: d.beta, lot: 'L1' });
    // 12:02 : le mur — les deux runs passent en attente (« limite de 5 h : attente de la remise à zéro »), leur processus vit
    etatRun(p, 'ra', 'quota', { reprise: RESET, lot: 'L1', repo: d.alpha });
    etatRun(p, 'rb', 'quota', { reprise: RESET, lot: 'L1', repo: d.beta });
    // passes 2 à 10, 12:05 à 12:45 : rien n'est lancé, aucun des deux n'est compté fini
    for (let i = 1; i <= 9; i++) {
      const r = await passe(p, a(5 * i));
      expect(r.out).toContain('machine ici : 2/2 places prises');
      expect(r.out).not.toMatch(/FINI|lancé/);
      if (i === 1) expect(r.out).toContain('quota : aucun lancement jusqu\'à 12:50 UTC (run ra sur ici attend la remise à zéro)');
    }
    expect(lances(p)).toHaveLength(2);
    expect(duType('fini')).toEqual([]);
    expect(duType('quota')).toEqual([{ a: a(5).toISOString(), type: 'quota', machine: 'ici', run: 'ra', cause: 'quota : aucun lancement jusqu\'à 12:50 UTC' }]);
    expect(lireEtat(home).quota).toBe(RESET);
    expect(lireEtat(home).lances.filter((l) => l.fini)).toEqual([]);
    // passe 11, 12:50 : le mur est levé, les deux runs n'ont pas encore repris — leurs places restent prises
    const onze = await passe(p, a(50));
    expect(onze.out).toContain('machine ici : 2/2 places prises');
    expect(lireEtat(home).quota).toBeUndefined();
    // un run a repris (en cours), l'autre attend son tour : passe 12, 12:55, toujours 2/2
    etatRun(p, 'ra', 'en-cours', { reprise: RESET, lot: 'L1', repo: d.alpha });
    expect((await passe(p, a(55))).out).toContain('machine ici : 2/2 places prises');
    expect(lances(p)).toHaveLength(2);
    // les deux runs finis (inscription retirée) : les places se remplissent de nouveau
    rmSync(join(home, 'runs', 'ra.json'));
    rmSync(join(home, 'runs', 'rb.json'));
    await passe(p, a(60));
    expect(lances(p).slice(2)).toEqual(['ici delta:L1', 'ici gamma:L1']);
    expect(duType('quota')).toHaveLength(1);
  });

  it('machine à commande etat — le champ « quota » (date ISO) tient la place et arrête les lancements de toutes les machines ; sans lui, le même run en cours ne retient rien', async () => {
    const p = parent([{ id: 'm1', places: 2 }, { id: 'm2', places: 1 }]);
    for (const n of ['alpha', 'beta', 'gamma', 'delta']) await project(p, n, [`${n} 1`]);
    await passe(p, a(0));
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 beta:L1', 'm2 delta:L1']);
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify([{ id: 'r1', projet: 'alpha', lot: 'L1', quota: RESET }, { id: 'r2', projet: 'beta', lot: 'L1' }]));
    writeFileSync(join(p, 'etat-m2.json'), JSON.stringify([{ id: 'r3', projet: 'delta', lot: 'L1', fini: true }]));
    const r = await passe(p, a(5));
    // m2 a une place libre et gamma:L1 est tirable : le mur vu sur m1 la retient
    expect(r.out).toContain('machine m2 : 0/1 places prises — libre, quota : aucun lancement jusqu\'à 12:50 UTC');
    expect(lances(p)).toHaveLength(3);
    expect(duType('trou')).toEqual([]);
    // l'heure passée : m2 lance
    await passe(p, a(51));
    expect(lances(p).slice(3)).toEqual(['m2 gamma:L1']);
  });

  it('un run fini qui porte encore une heure de quota, une heure passée, une machine illisible : pas de mur', () => {
    const vues = new Map([
      ['m1', { runs: [{ id: 'r1', projet: 'a', fini: true, quota: RESET }, { id: 'r2', projet: 'b', quota: `${JOUR}T11:00:00.000Z` }] }],
      ['m2', { erreur: 'état en échec' }],
    ]);
    expect(murDeQuota(vues, a(0))).toBeNull();
    // deux heures : la plus tardive, et le jour est dit quand ce n'est pas celui du passage (limite hebdo)
    const deux = new Map([['m1', { runs: [{ id: 'r1', projet: 'a', quota: RESET }, { id: 'r11', projet: 'a', quota: '2026-12-21T08:00:00.000Z' }] }]]);
    const mur = murDeQuota(deux, a(0))!;
    expect(mur).toEqual({ jusqua: '2026-12-21T08:00:00.000Z', machine: 'm1', run: 'r11' });
    expect(raisonDuMur(mur, a(0))).toBe('quota : aucun lancement jusqu\'à 08:00 UTC le 2026-12-21');
  });

  it('lireRuns : « quota » est une date ISO avec son heure ; null ou absent : pas d\'attente ; autre chose : état illisible, jamais une attente devinée', async () => {
    expect(lireRuns(JSON.stringify([{ projet: 'a', quota: RESET }, { projet: 'b', quota: null }, { projet: 'c' }]))).toEqual([{ projet: 'a', quota: RESET }, { projet: 'b' }, { projet: 'c' }]);
    for (const faux of ['12:50', '2026-12-18', true, 'limite de 5 h : attente de la remise à zéro']) {
      expect(() => lireRuns(JSON.stringify([{ projet: 'a', quota: faux }]))).toThrow(/entrée 0 : « quota » n'est pas une date ISO avec son heure/);
    }
    const p = parent([{ id: 'm1' }]);
    await project(p, 'alpha', ['A1']);
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify([{ projet: 'zeta', quota: 'bientôt' }]));
    const r = await passe(p, a(0));
    expect(r.out).toMatch(/machine m1 : état illisible \(entrée 0 : « quota »/);
    expect(lances(p)).toEqual([]);
  });
});

describe('L1250 — le registre : un run qui attend le quota', () => {
  it('quotaRuns : état quota avec une heure et un processus vivant ; sans heure, mort, ou en cours : non — et liveRuns ne le compte pas en session', () => {
    const d = tempDir();
    for (const id of ['r1', 'r11', 'r2', 'r3']) writeRun(home, d, id, { lot: 'L1' });
    writeRun(home, d, 'r4', { lot: 'L1', pid: dead() });
    etatRun(d, 'r1', 'quota', { reprise: RESET, lot: 'L11', repo: join(d, 'proj') });
    etatRun(d, 'r11', 'quota', { reprise: null, repo: join(d, 'proj') }); // heure inconnue : rien n'est deviné
    etatRun(d, 'r2', 'en-cours', { reprise: RESET, repo: join(d, 'proj') }); // a repris : le champ quota reste dans l'état
    etatRun(d, 'r4', 'quota', { reprise: RESET, repo: join(d, 'proj') }); // tué pendant l'attente
    expect(quotaRuns(home).map((q) => [q.id, q.reprise, q.lot])).toEqual([['r1', RESET, 'L11']]);
    expect(liveRuns(home).map((r) => r.id).sort()).toEqual(['r2', 'r3']);
    // le run tué pendant l'attente : son inscription est retirée, celle du run qui attend reste
    expect(existsSync(join(home, 'runs', 'r4.json'))).toBe(false);
    expect(existsSync(join(home, 'runs', 'r1.json'))).toBe(true);
  });

  it('runsVivantsParMachine (--liste, seuils) compte le run qui attend ; tué pendant l\'attente : sa place est rendue au passage suivant', async () => {
    const p = parent([{ id: 'ici', places: 1, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    await project(p, 'beta', ['B1']);
    await passe(p, a(0));
    writeRun(home, p, 'ra', { repo: alpha, lot: 'L1', pid: dead() });
    etatRun(p, 'ra', 'quota', { reprise: RESET, lot: 'L1', repo: alpha });
    expect(runsVivantsParMachine(p, { env: {}, now: a(20), home }).get('ici')).toEqual({ enCours: 0, enGrace: 0 });
    writeRun(home, p, 'ra', { repo: alpha, lot: 'L1' });
    etatRun(p, 'ra', 'quota', { reprise: RESET, lot: 'L1', repo: alpha });
    expect(runsVivantsParMachine(p, { env: {}, now: a(20), home }).get('ici')).toEqual({ enCours: 1, enGrace: 0 });
    expect((await passe(p, a(20))).out).toContain('machine ici : 1/1 places prises');
    expect(lances(p)).toEqual(['ici alpha:L1']);
  });

  it('murRelu : le mur apparu après la lecture des machines est vu au registre avant le lancement suivant ; sans machine registre : rien', () => {
    const p = parent([{ id: 'ici', places: 2, registre: true }]);
    const cfg = trouverMoteur(p)!;
    expect(murRelu(cfg, home, a(5))).toBeNull();
    writeRun(home, p, 'ra', { lot: 'L1' });
    etatRun(p, 'ra', 'quota', { reprise: RESET, lot: 'L1', repo: join(p, 'proj') });
    expect(murRelu(cfg, home, a(5))).toMatchObject({ jusqua: RESET, run: 'ra', machine: 'ici' });
    expect(murRelu(cfg, home, a(50))).toBeNull();
    const q = parent([{ id: 'm1' }]);
    expect(murRelu(trouverMoteur(q)!, home, a(5))).toBeNull();
  });

  it('un run bute sur le quota pendant le lancement du premier lot : le second lot du même passage n\'est pas lancé', async () => {
    const p = parent([{ id: 'ici', places: 2, registre: true }]);
    await project(p, 'alpha', ['A1']);
    await project(p, 'beta', ['B1']);
    // le lancement du premier lot inscrit un run en attente du quota (le pid du passage tient son verrou : il vit)
    const fichier = join(p, 'proj-rz.json');
    mkdirSync(join(home, 'runs'), { recursive: true });
    writeFileSync(join(p, 'mur.sh'), [
      `echo "$1" >> ${p}/lances.log`,
      `echo '${JSON.stringify({ id: 'rz', repo: join(p, 'ailleurs'), etat: 'quota', quota: { limite: '5h', reprise: RESET } })}' > ${fichier}`,
      `echo '${JSON.stringify({ pid: process.pid, role: 'attente', depuis: MIDI.toISOString() })}' > ${fichier.replace(/\.json$/, '.verrou')}`,
      `echo '${JSON.stringify({ id: 'rz', repo: join(p, 'ailleurs'), fichier })}' > ${join(home, 'runs', 'rz.json')}`,
    ].join('\n'));
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace(/lancer: '.*'/, `lancer: 'sh ${p}/mur.sh "{machine} {projet}:{lot}"'`));
    const r = await passe(p, a(5));
    expect(lances(p)).toEqual(['ici alpha:L1']);
    expect(r.out).toContain('libre, quota : aucun lancement jusqu\'à 12:50 UTC');
    expect(duType('quota')).toHaveLength(1);
  });
});

describe('L1250 — cadence moteur reprise : le tour d\'un run après la remise à zéro', () => {
  const tour = (dir: string, id: string, now: Date) => tourDeReprise(dir, id, { env: {}, now, home });

  it('2 places, 3 runs qui attendent, heure passée : deux tours accordés, le troisième attend ; un des deux fini, son tour vient', async () => {
    const p = parent([{ id: 'ici', places: 2, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    for (const id of ['r1', 'r11', 'r2']) {
      writeRun(home, p, id, { repo: alpha, lot: 'L1' });
      etatRun(p, id, 'quota', { reprise: RESET, lot: 'L1', repo: alpha });
    }
    expect(tour(alpha, 'r1', a(51))).toEqual({ accord: true, raison: '1/2 places prises sur ici' });
    // r1 n'a pas encore repris (toujours en attente au registre) : son tour accordé compte ; r11 n'est pas r1
    expect(tour(alpha, 'r11', a(51))).toEqual({ accord: true, raison: '2/2 places prises sur ici' });
    expect(tour(alpha, 'r2', a(51))).toEqual({ accord: false, raison: '2/2 places prises sur ici' });
    expect(lireEtat(home).reprises).toEqual([{ run: 'r1', a: a(51).toISOString() }, { run: 'r11', a: a(51).toISOString() }]);
    // les deux ont repris : en cours, r2 attend toujours ; redemander ne le compte pas contre lui-même
    etatRun(p, 'r1', 'en-cours', { reprise: RESET, lot: 'L1', repo: alpha });
    etatRun(p, 'r11', 'en-cours', { reprise: RESET, lot: 'L1', repo: alpha });
    expect(tour(alpha, 'r2', a(52)).accord).toBe(false);
    expect(lireEtat(home).reprises ?? []).toEqual([]);
    rmSync(join(home, 'runs', 'r11.json'));
    expect(tour(alpha, 'r2', a(53))).toEqual({ accord: true, raison: '2/2 places prises sur ici' });
    expect(tour(alpha, 'r2', a(53)).accord).toBe(true);
  });

  it('un tour accordé à un run tué avant de reprendre ne tient pas la place ; un lot du moteur en grâce la tient', async () => {
    const p = parent([{ id: 'ici', places: 1, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    writeRun(home, p, 'r1', { repo: alpha, pid: dead() });
    writeRun(home, p, 'r2', { repo: alpha });
    for (const id of ['r1', 'r2']) etatRun(p, id, 'quota', { reprise: RESET, repo: alpha });
    const e = lireEtat(home);
    e.reprises = [{ run: 'r1', a: a(51).toISOString() }];
    ecrireEtat(home, e);
    expect(tour(alpha, 'r2', a(52)).accord).toBe(true);
    const g = lireEtat(home);
    g.reprises = [];
    g.lances.push({ projet: 'beta', lot: 'L6', machine: 'ici', a: a(52).toISOString() });
    ecrireEtat(home, g);
    expect(tour(alpha, 'r2', a(53))).toEqual({ accord: false, raison: '1/1 places prises sur ici' });
  });

  it('pendant un passage du moteur : en attente ; sans clé moteur: ou sans machine registre : accord, la raison dit que les places sont inconnues', async () => {
    const p = parent([{ id: 'ici', places: 1, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    writeRun(home, p, 'r1', { repo: alpha });
    etatRun(p, 'r1', 'quota', { reprise: RESET, repo: alpha });
    const rendre = prendreVerrou(home)!;
    expect(tour(alpha, 'r1', a(51))).toEqual({ accord: false, raison: 'un passage du moteur est en cours' });
    rendre();
    expect(tour(alpha, 'r1', a(51)).accord).toBe(true);
    expect(tour(tempDir(), 'r1', a(51))).toEqual({ accord: true, raison: 'aucune clé moteur: au-dessus de ce dépôt, places inconnues' });
    const q = parent([{ id: 'm1' }]);
    expect(tour(q, 'r1', a(51))).toMatchObject({ accord: true, raison: expect.stringContaining('aucune machine « etat: registre »') });
  });

  it('lancement.seuils : machine chaude, plafond de runs atteint, sonde en échec — la reprise attend et dit pourquoi ; sous les seuils : accord', async () => {
    const p = parent([{ id: 'ici', places: 3, registre: true }], 'lancement:\n  sondes: cat sondes.json\n  machines: [ici]\n  seuils:\n    runs: 2');
    const alpha = await project(p, 'alpha', ['A1']);
    // la forme de la sonde : test/lancement-runs-charge-l1049.test.ts (`sonde`), cpuPercent, memory.availableBytes
    const sonde = (cpu: number) => writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [{ id: 'ici', cpuPercent: cpu, memory: { availableBytes: 64e9 } }] }));
    for (const id of ['r1', 'r2', 'r3']) {
      writeRun(home, p, id, { repo: alpha });
      etatRun(p, id, 'quota', { reprise: RESET, repo: alpha });
    }
    sonde(96);
    expect(tour(alpha, 'r1', a(51))).toEqual({ accord: false, raison: expect.stringMatching(/^machine chaude : processeur 96 %/) });
    expect(lireEtat(home).reprises ?? []).toEqual([]);
    sonde(10);
    expect(tour(alpha, 'r1', a(52)).accord).toBe(true);
    expect(tour(alpha, 'r2', a(52)).accord).toBe(true);
    // 3 places, plafond de 2 runs : la troisième reprise attend le plafond, pas les places
    expect(tour(alpha, 'r3', a(52))).toEqual({ accord: false, raison: 'plafond de runs : 2 runs vivants ≥ plafond 2' });
    writeFileSync(join(p, 'sondes.json'), 'pas du json');
    expect(tour(alpha, 'r3', a(52))).toEqual({ accord: false, raison: expect.stringMatching(/^chaleur inconnue : /) });
  });

  it('la commande : code 0 et « tour venu », code 1 et la raison ; --json pour le run ; permise dans une session de run ; usage sinon', async () => {
    const p = parent([{ id: 'ici', places: 1, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    for (const id of ['r1', 'r2']) {
      writeRun(home, p, id, { repo: alpha });
      etatRun(p, id, 'quota', { reprise: RESET, repo: alpha });
    }
    // le run la joue depuis son dépôt, dans sa session (CADENCE_ORCHESTRATED), où le reste de cadence moteur est refusé
    const un = await cad(alpha, a(51), ['moteur', 'reprise', 'r1', '--json'], { CADENCE_ORCHESTRATED: 'r1' });
    expect([un.code, JSON.parse(un.out)]).toEqual([0, { accord: true, raison: '1/1 places prises sur ici' }]);
    const deux = await cad(alpha, a(51), ['moteur', 'reprise', 'r2']);
    expect([deux.code, deux.out]).toEqual([1, 'reprise de r2 : en attente (1/1 places prises sur ici)']);
    expect((await cad(alpha, a(51), ['moteur', 'reprise', 'r1'])).out).toBe('reprise de r1 : tour venu (1/1 places prises sur ici)');
    const sans = await cad(alpha, a(51), ['moteur', 'reprise']);
    expect(sans.code).not.toBe(0);
    expect(sans.err).toContain('moteur reprise <run> [--json]');
    expect((await cad(alpha, a(51), ['moteur', 'passe'], { CADENCE_ORCHESTRATED: 'r1' })).err).toContain('moteur refusé dans une session de run');
  });
});

// Revue du 30-12 (.cadence/revues/cadence-L1250.md du dossier parent, DÉFAUT 1) et arbitrage du lead du 30-12 06 h 45 (.cadence/raf.yaml, L1250) :
// « une machine à commande etat illisible garde le mur déjà noté ». Le scénario est celui de la revue, mot pour mot : un run sur `dark`
// attend 12:50, le mur est noté à 12:05, à 12:10 la commande `etat` de `dark` échoue (ssh coupé) ; les entrées sont celles de sa preuve.
describe('L1250, revue du 30-12 (DÉFAUT 1) — une machine illisible : le mur déjà noté reste en vigueur jusqu\'à son heure', () => {
  const deuxMachines = async (): Promise<string> => {
    const p = parent([{ id: 'dark' }, { id: 'ici2' }]);
    await project(p, 'p', ['lot 1', 'lot 2']);
    return p;
  };
  const attendSurDark = (p: string): void => writeFileSync(join(p, 'etat-dark.json'), JSON.stringify([{ projet: 'b', id: 'r', lot: 'L9', quota: RESET }]));

  it('le scénario de la revue : mur noté à 12:05, etat de dark en échec à 12:10 — aucun lancement sur ici2 ; après 12:50 le mur ne vaut plus', async () => {
    const p = await deuxMachines();
    attendSurDark(p);
    expect((await passe(p, a(5))).out).toContain('quota : aucun lancement jusqu\'à 12:50 UTC');
    expect(lireEtat(home).quota).toBe(RESET);
    rmSync(join(p, 'etat-dark.json')); // `cat etat-dark.json` sort en code 1 : la machine est illisible
    const r = await passe(p, a(10));
    expect(r.out).toContain('machine dark : état en échec (code 1)');
    expect(r.out).not.toContain('lancé');
    expect(r.out).toContain('machine ici2 : 0/1 places prises — libre, quota : aucun lancement jusqu\'à 12:50 UTC');
    expect(lances(p)).toEqual([]);
    expect(lireEtat(home).quota).toBe(RESET);
    // le mur gardé n'est pas un mur neuf : une seule ligne au journal, pas de trou
    expect(duType('quota')).toHaveLength(1);
    expect(duType('trou').filter((t) => t.machine === 'ici2')).toEqual([]);
    // à l'heure exacte comme après, dark toujours illisible : le mur noté ne vaut plus, ici2 lance, l'état l'oublie
    const apres = await passe(p, a(50));
    expect(apres.out).toContain('lancé p:L1 sur ici2');
    expect(lances(p)).toEqual(['ici2 p:L1']);
    expect(lireEtat(home).quota).toBeUndefined();
  });

  it('dark redevient lisible et plus personne n\'y attend : le mur est levé avant son heure', async () => {
    const p = await deuxMachines();
    attendSurDark(p);
    await passe(p, a(5));
    rmSync(join(p, 'etat-dark.json'));
    await passe(p, a(10));
    writeFileSync(join(p, 'etat-dark.json'), '[]');
    await passe(p, a(15));
    expect(lances(p)[0]).toBe('dark p:L1');
    expect(lireEtat(home).quota).toBeUndefined();
  });

  it('aucun mur noté et une machine illisible : pas de mur inventé, l\'autre machine lance', async () => {
    const p = await deuxMachines();
    rmSync(join(p, 'etat-dark.json'));
    const r = await passe(p, a(10));
    expect(r.out).not.toContain('quota :');
    expect(lances(p)).toEqual(['ici2 p:L1']);
  });

  it('docs/moteur.md cite la ligne d\'une machine illisible sous la forme que le passage imprime (relecture du lot : le code ferme la parenthèse avant la cause)', async () => {
    const p = await deuxMachines();
    rmSync(join(p, 'etat-dark.json'));
    const ligne = (await passe(p, a(10))).out.split('\n').find((l) => l.trimStart().startsWith('machine dark : état en échec'))!;
    // la ligne vécue, son code remplacé par celui de ssh (255) et sa cause par « … » : le motif que la page doit citer
    const motif = ligne.trim().replace(/\(code \d+\) : .*$/, '(code 255) : …');
    expect(motif).toBe('machine dark : état en échec (code 255) : …');
    expect(readFileSync(join(__dirname, '..', 'docs', 'moteur.md'), 'utf8')).toContain(`\`${motif}\``);
  });

  it('murEnVigueur : le mur noté ne vaut que si une machine est illisible et que son heure est à venir ; un mur vu plus tardif l\'emporte ; une note illisible : rien', () => {
    const tenu = (vues: Parameters<typeof murEnVigueur>[0], now: Date, quota?: string) => murEnVigueur(vues, { now, etat: quota === undefined ? {} : { quota } });
    const illisible = new Map([['dark', { erreur: 'état en échec (code 1)' }], ['ici2', { runs: [] }]]);
    expect(tenu(illisible, a(10), RESET)).toEqual({ jusqua: RESET, machine: 'dark' });
    expect(tenu(illisible, a(50), RESET)).toBeNull();
    expect(tenu(illisible, a(10))).toBeNull();
    expect(tenu(illisible, a(10), 'bientôt')).toBeNull();
    expect(tenu(new Map([['dark', { runs: [] }], ['ici2', { runs: [] }]]), a(10), RESET)).toBeNull();
    const plusTard = new Map([['dark', { erreur: 'x' }], ['ici2', { runs: [{ id: 'r2', projet: 'a', quota: `${JOUR}T13:30:00.000Z` }] }]]);
    expect(tenu(plusTard, a(10), RESET)).toEqual({ jusqua: `${JOUR}T13:30:00.000Z`, machine: 'ici2', run: 'r2' });
    const plusTot = new Map([['dark', { erreur: 'x' }], ['ici2', { runs: [{ id: 'r2', projet: 'a', quota: `${JOUR}T12:30:00.000Z` }] }]]);
    expect(tenu(plusTot, a(10), RESET)).toEqual({ jusqua: RESET, machine: 'dark' });
  });
});

describe('L1250, relecture — ce que la première version laissait passer', () => {
  const tour = (dir: string, id: string, now: Date) => tourDeReprise(dir, id, { env: {}, now, home });
  const attendent = (p: string, repo: string, ids: string[], reprise = RESET): void => {
    for (const id of ids) {
      writeRun(home, p, id, { repo, lot: 'L1' });
      etatRun(p, id, 'quota', { reprise, lot: 'L1', repo });
    }
  };

  it('le run lancé sur la première machine bute aussitôt sur le quota : le premier lancement de la machine suivante ne part pas, le journal le dit', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['A1']);
    await project(p, 'beta', ['B1']);
    writeFileSync(join(p, 'etat-m2.json'), '[]');
    // le lancement sur « ici » inscrit le run rz, déjà en attente du quota (l'état de cadence run, l'inscription de writeRun)
    writeRun(home, p, 'rz', { repo: alpha, lot: 'L1' });
    etatRun(p, 'rz', 'quota', { reprise: RESET, lot: 'L1', repo: alpha });
    renameSync(join(home, 'runs', 'rz.json'), join(p, 'rz.inscription'));
    writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  machines:',
      '    - id: ici', '      places: 1', `      lancer: 'cp ${p}/rz.inscription ${home}/runs/rz.json; echo "{machine} {projet}:{lot}" >> ${p}/lances.log'`, '      etat: registre',
      '    - id: m2', '      places: 1', `      lancer: 'echo "{machine} {projet}:{lot}" >> ${p}/lances.log'`, "      etat: 'cat etat-m2.json'", ''].join('\n'));
    const r = await passe(p, a(5));
    expect(lances(p)).toEqual(['ici alpha:L1']);
    expect(r.out).toContain('machine m2 : 0/1 places prises — libre, quota : aucun lancement jusqu\'à 12:50 UTC');
    expect(duType('quota')).toEqual([{ a: a(5).toISOString(), type: 'quota', machine: 'ici', run: 'rz', cause: 'quota : aucun lancement jusqu\'à 12:50 UTC' }]);
  });

  it('le rappel d\'heure du lead ne dit pas « aucun run vivant » quand les places sont tenues par des runs qui attendent le quota', async () => {
    const p = parent([{ id: 'ici', places: 2, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    const rappel = () => contexteHeure({ event: 'UserPromptSubmit', session: 's1', cwd: p, now: a(6), env: { HOME: home, CADENCE_HOME: home }, dossierEtat: tempDir() });
    expect(rappel()).toContain('⚠ moteur : aucun run vivant');
    attendent(p, alpha, ['ra', 'rb']);
    expect(rappel() ?? '').not.toContain('aucun run vivant');
    // tués pendant l'attente : plus personne, l'alerte revient
    for (const id of ['ra', 'rb']) writeRun(home, p, id, { repo: alpha, lot: 'L1', pid: dead() });
    attendent(p, alpha, []);
    for (const id of ['ra', 'rb']) etatRun(p, id, 'quota', { reprise: RESET, lot: 'L1', repo: alpha });
    expect(rappel()).toContain('⚠ moteur : aucun run vivant');
  });

  it('quota.reprise avec un décalage horaire ou sans heure : le registre rend l\'instant en ISO UTC, la ligne du mur dit la vraie heure', async () => {
    const p = parent([{ id: 'ici', places: 2, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    attendent(p, alpha, ['ra'], `${JOUR}T13:50:00+01:00`);
    expect(quotaRuns(home).map((q) => q.reprise)).toEqual([RESET]);
    expect((await passe(p, a(5))).out).toContain('quota : aucun lancement jusqu\'à 12:50 UTC (run ra sur ici');
    attendent(p, alpha, ['ra'], '2026-12-19');
    expect(quotaRuns(home).map((q) => q.reprise)).toEqual(['2026-12-19T00:00:00.000Z']);
    expect((await passe(p, a(10))).out).toContain('quota : aucun lancement jusqu\'à 00:00 UTC le 2026-12-19 (run ra sur ici');
  });

  it('le tour d\'un run inconnu du registre, mort, ou qui n\'attend pas le quota : refusé net (code 2), rien de noté — jamais un accord', async () => {
    const p = parent([{ id: 'ici', places: 2, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    attendent(p, alpha, ['r11']);
    writeRun(home, p, 'r2', { repo: alpha });
    writeRun(home, p, 'r3', { repo: alpha, pid: dead() });
    etatRun(p, 'r3', 'quota', { reprise: RESET, repo: alpha });
    for (const id of ['nexistepas', 'r1', 'r2', 'r3']) {
      expect(() => tour(alpha, id, a(51)), id).toThrow(`moteur reprise : aucun run « ${id} » n'attend le quota au registre de cette machine`);
    }
    expect(lireEtat(home).reprises ?? []).toEqual([]);
    const r = await cad(alpha, a(51), ['moteur', 'reprise', 'r1', '--json']);
    expect([r.code, r.out]).toEqual([2, '']);
    expect(r.err).toContain('aucun run « r1 » n\'attend le quota');
    // sans clé moteur: aussi : un id inconnu n'a pas d'accord
    expect(() => tour(tempDir(), 'r1', a(51))).toThrow('aucun run « r1 »');
    expect(tour(alpha, 'r11', a(51)).accord).toBe(true);
  });

  it('un tour accordé que le run ne prend pas rend sa place après la grâce du moteur', async () => {
    const p = parent([{ id: 'ici', places: 1, registre: true }]);
    const alpha = await project(p, 'alpha', ['A1']);
    attendent(p, alpha, ['r1', 'r2']);
    const grace = trouverMoteur(p)!.grace;
    expect(tour(alpha, 'r1', a(51)).accord).toBe(true);
    expect(tour(alpha, 'r2', a(51 + grace - 1))).toEqual({ accord: false, raison: '1/1 places prises sur ici' });
    expect(tour(alpha, 'r2', a(51 + grace))).toEqual({ accord: true, raison: '1/1 places prises sur ici' });
    expect(lireEtat(home).reprises).toEqual([{ run: 'r2', a: a(51 + grace).toISOString() }]);
  });

  it('critère 4, un vrai processus : cadence run tué (SIGKILL) pendant l\'attente laisse l\'état quota et son coût sur disque, et rend sa place au moteur', async () => {
    const p = parent([{ id: 'ici', places: 1, registre: true }]);
    await project(p, 'alpha', ['A1']);
    const repo = join(p, 'projet');
    mkdirSync(repo);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\n');
    const git = (...x: string[]) => execFileSync('git', x, { cwd: repo, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    // la sortie de claude -p à la limite (v2/test/run-quota.test.ts, L864) ; l'heure de remise à zéro : dans deux à trois heures de l'horloge réelle
    const h = (new Date().getHours() + 3) % 24;
    const limite = `You've hit your 5-hour limit · resets ${h % 12 || 12}:30${h < 12 ? 'am' : 'pm'}`;
    const v2 = join(import.meta.dirname, '..', 'v2');
    const script = join(tempDir(), 'run.mjs');
    writeFileSync(script, `import { executerRun } from ${JSON.stringify(join(v2, 'src', 'run', 'run.ts'))};
let n = 0;
executerRun({ repo: ${JSON.stringify(repo)}, demande: 'Crée fait.txt', out: (l) => console.log(l), exec: () => {
  if (n++) process.exit(3); // une reprise n'est pas attendue : le test tue le run pendant l'attente
  return { stdout: JSON.stringify({ session_id: 's1', total_cost_usd: 0.42, result: ${JSON.stringify(limite)}, is_error: true, subtype: 'success' }), code: 1 };
} });
`);
    const enfant = spawn(process.execPath, ['--import', join(v2, 'test', 'fond', 'ts.mjs'), script], { env: { ...process.env, CADENCE_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
    let sortie = '';
    enfant.stdout.on('data', (b: Buffer) => { sortie += String(b); });
    enfant.stderr.on('data', (b: Buffer) => { sortie += String(b); });
    const fin = new Promise<NodeJS.Signals | null>((ok) => enfant.on('close', (_c, sig) => ok(sig)));
    const t0 = Date.now();
    while (quotaRuns(home).length === 0 && enfant.exitCode === null && Date.now() - t0 < 60_000) await new Promise((ok) => setTimeout(ok, 100));
    const [q] = quotaRuns(home);
    expect(q, sortie).toBeDefined();
    // l'état est écrit avant la ligne : sur une machine chargée, elle arrive après (rouge le 31-12 à la publication)
    const attente = 'limite de 5 h : attente de la remise à zéro';
    while (!sortie.includes(attente) && enfant.exitCode === null && Date.now() - t0 < 60_000) await new Promise((ok) => setTimeout(ok, 100));
    expect(sortie).toContain('limite de 5 h : attente de la remise à zéro');
    // le run vivant qui attend tient la seule place : rien n'est lancé
    expect((await passe(p, new Date())).out).toContain('machine ici : 1/1 places prises');
    expect(lances(p)).toEqual([]);
    const fichier = JSON.parse(readFileSync(join(home, 'runs', `${q!.id}.json`), 'utf8')).fichier as string;
    enfant.kill('SIGKILL');
    expect(await fin).toBe('SIGKILL');
    // l'état laissé par le run tué : ni en-cours, ni coût 0
    expect(JSON.parse(readFileSync(fichier, 'utf8'))).toMatchObject({ etat: 'quota', cout_usd: 0.42, quota: { limite: '5h', reprise: q!.reprise } });
    expect(quotaRuns(home)).toEqual([]);
    // plus de mur ni de place tenue : le passage suivant lance
    expect((await passe(p, new Date(Date.now() + 60_000))).out).toContain('lancé alpha:L1 sur ici');
    expect(existsSync(join(home, 'runs', `${q!.id}.json`))).toBe(false);
  }, 90_000);
});

describe('L1250 — de bout en bout : un vrai cadence run (v2) sous une clé moteur:', () => {
  it('le run qui bute sur la limite de 5 h est vu en attente par le registre, attend son tour tant que la place est prise, puis reprend et intègre', () => {
    const p = parent([{ id: 'ici', places: 1, registre: true }]);
    const repo = join(p, 'projet');
    mkdirSync(repo);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\n');
    const git = (...x: string[]) => execFileSync('git', x, { cwd: repo, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    // un autre run tient la seule place de la machine
    writeRun(home, p, 'rx', { repo: join(p, 'autre') });
    // la sortie de claude -p à la limite (v2/test/run-quota.test.ts, L864) : le texte en résultat, is_error, code 1
    let appels = 0;
    const exec: Executeur = (_args, o) => {
      if (++appels === 1) return { stdout: JSON.stringify({ session_id: 's1', total_cost_usd: 0.42, result: "You've hit your 5-hour limit · resets 1:30pm", is_error: true, subtype: 'success' }), code: 1 };
      writeFileSync(join(o.cwd, 'fait.txt'), 'ok');
      execFileSync('git', ['add', '-A'], { cwd: o.cwd });
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'ajoute fait.txt'], { cwd: o.cwd });
      return { stdout: JSON.stringify({ session_id: 's1', total_cost_usd: 0.1, result: 'fini', subtype: 'success' }), code: 0 };
    };
    let t = new Date(2026, 11, 18, 10, 0).getTime();
    const reprise = new Date(2026, 11, 18, 13, 30).toISOString();
    const vus: { attend: string[]; sessions: string[] }[] = [];
    const tours: { accord: boolean; raison: string }[] = [];
    const lignes: string[] = [];
    const e = executerRun({
      repo, demande: 'Crée fait.txt', exec, out: (l) => lignes.push(l), maintenant: () => new Date(t),
      attendre: (ms) => {
        vus.push({ attend: quotaRuns(home).map((q) => `${q.id} ${q.reprise}`), sessions: liveRuns(home).map((r) => r.id) });
        t += ms;
      },
      tour: (id, depot) => {
        if (tours.length === 2) rmSync(join(home, 'runs', 'rx.json')); // l'autre run finit : la place se libère
        const r = tourDeReprise(depot, id, { env: {}, now: new Date(t), home });
        tours.push(r);
        return { code: r.accord ? 0 : 1, sortie: r.raison };
      },
    });
    expect(e.etat).toBe('integre');
    expect(vus.length).toBeGreaterThanOrEqual(3);
    for (const v of vus) expect(v).toEqual({ attend: [`${e.id} ${reprise}`], sessions: ['rx'] });
    expect(tours).toEqual([
      { accord: false, raison: '1/1 places prises sur ici' }, { accord: false, raison: '1/1 places prises sur ici' }, { accord: true, raison: '1/1 places prises sur ici' },
    ]);
    expect(lignes).toContain(`cadence run ${e.id} : quota revenu, la reprise attend son tour : 1/1 places prises sur ici`);
    expect(quotaRuns(home)).toEqual([]);
    expect(existsSync(join(home, 'runs', `${e.id}.json`))).toBe(false);
  });
});
