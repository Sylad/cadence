import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { disponibilite, jugerSondes, lireCharge, machineDePorte, machineLines } from '../src/lead/lancement.js';
import { runsDistants, runsVivantsParMachine, type CompteRuns, type RunsParMachine } from '../src/lead/runs-distants.js';
import { bilan, ecrireEtat, lireEtat, lireJournal, type EtatMoteur } from '../src/lead/moteur-etat.js';
import { dead, reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1049 (suite de D-58, L1022) : le 03-12 à 15 h 10, mini-blue était « possible » (processeur 70 %, 84 °C) avec déjà 3 runs ; le 4e a mené
// la charge à 109 sur 20 cœurs. La clé lancement: compte maintenant la charge moyenne sur 1 et 5 min rapportée aux cœurs, et les runs vivants
// par machine sous un plafond déclaré (le plus haut entre la sonde et la clé moteur:, une machine qu'on ne compte pas est écartée).
// Revue r1 : la porte n'applique pas le plafond de runs ; le compte de la clé moteur: (registre, grâce) et lead release sont testés ; le moteur
// borne ses lancements par le compte retenu (sonde comprise).

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-03T15:10:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);

/** Une machine plate de la sonde. */
const sonde = (id: string, o: { cpu?: number; temp?: number; load?: (number | null)[]; cores?: number; runs?: number } = {}) => ({
  id,
  cpuPercent: o.cpu ?? 10,
  memory: { availableBytes: 64e9 },
  ...(o.temp === undefined ? {} : { temperatures: { cpuCelsius: o.temp } }),
  ...(o.load ? { loadAverage: o.load } : {}),
  ...(o.cores === undefined ? {} : { cores: o.cores }),
  ...(o.runs === undefined ? {} : { runs: o.runs }),
});

const BASE = { temperature: 85, processeur: 75, memoireLibreGo: 8, chargeParCoeur: 1.5 };
type S = Partial<typeof BASE> & { runs?: number };
const cfg = (machines: { id: string; seuils?: S; coeurs?: number }[]) => ({
  machines: machines.map((m) => ({ id: m.id, seuils: { ...BASE, ...m.seuils }, ...(m.coeurs === undefined ? {} : { coeurs: m.coeurs }) })),
  systemes: ['linux', 'wsl'],
  seuils: BASE,
});
/** Un compte de la clé moteur: : un nombre vaut des runs en cours (aucun lot en grâce), une chaîne une cause. */
const comptes = (runs: Map<string, number | string | CompteRuns>): RunsParMachine =>
  new Map([...runs].map(([k, v]) => [k, typeof v === 'number' ? { enCours: v, enGrace: 0 } : v]));
const juge1 = (m: ReturnType<typeof sonde>, decl: { seuils?: S; coeurs?: number } = {}, runs?: Map<string, number | string | CompteRuns>) =>
  jugerSondes({ machines: [m] }, cfg([{ id: m.id, ...decl }]), runs ? { runsMoteur: () => comptes(runs) } : {});

describe('L1049 — charge sur 1 et 5 min rapportée aux cœurs', () => {
  it('C1 — écartée quand la charge 1 min atteint 1,5 × les cœurs, gardée juste en dessous', () => {
    expect(juge1(sonde('a', { load: [30, 5, 5], cores: 20 })).machines[0]!.raisons).toEqual(['charge 1 min 30 ≥ 30 (1,5 × 20 cœurs)']);
    expect(juge1(sonde('a', { load: [29.9, 5, 5], cores: 20 })).choix).toBe('a');
  });

  it('C2 — la charge sur 5 min compte seule aussi (1 min basse)', () => {
    expect(juge1(sonde('a', { load: [2, 30, 5], cores: 20 })).machines[0]!.raisons).toEqual(['charge 5 min 30 ≥ 30 (1,5 × 20 cœurs)']);
    expect(juge1(sonde('a', { load: [2, 29.9, 99], cores: 20 })).choix).toBe('a');
  });

  it('C3 — cœurs : ceux de la sonde d\'abord, sinon déclarés ; inconnus : le critère ne joue pas', () => {
    // sans cœurs ni déclarés : gardée malgré 109 de charge, et la ligne dit qu'on ne sait pas
    const sans = juge1(sonde('a', { load: [109, 80, 50] }));
    expect(sans.choix).toBe('a');
    expect(machineLines({ file: 'f', ...sans })[0]).toContain('charge 109 / 80 (cœurs ?)');
    // déclarés 20 : écartée
    expect(juge1(sonde('a', { load: [109, 80, 50] }), { coeurs: 20 }).choix).toBeNull();
    // la sonde (80 cœurs) l'emporte sur la déclaration (20) : 109 < 120
    expect(juge1(sonde('a', { load: [109, 80, 50], cores: 80 }), { coeurs: 20 }).choix).toBe('a');
    // charge absente : « charge ? », gardée
    const rien = juge1(sonde('a', { cores: 20 }));
    expect(rien.choix).toBe('a');
    expect(machineLines({ file: 'f', ...rien })[0]).toBe('  machine a : processeur 10 % · 64 Go libres · temp. ? · charge ? — retenue');
  });

  it('C4 — chargeParCoeur par machine ; charge lue sur le système des runs (systems)', () => {
    expect(juge1(sonde('a', { load: [35, 5, 5], cores: 20 }), { seuils: { chargeParCoeur: 2 } }).choix).toBe('a');
    expect(juge1(sonde('a', { load: [40, 5, 5], cores: 20 }), { seuils: { chargeParCoeur: 2 } }).choix).toBeNull();
    const sys = (os: string, load: number[], cores: number) => ({ os, up: true, cpuPercent: 10, memory: { availableBytes: 64e9 }, loadAverage: load, cores });
    const json = { machines: [{ id: 'w', systems: [sys('windows', [99, 99, 99], 4), sys('wsl', [10, 10, 10], 20)] }] };
    expect(jugerSondes(json, cfg([{ id: 'w' }])).choix).toBe('w');
    const chaud = { machines: [{ id: 'w', systems: [sys('windows', [1, 1, 1], 4), sys('wsl', [30, 10, 10], 20)] }] };
    expect(jugerSondes(chaud, cfg([{ id: 'w' }])).choix).toBeNull();
  });
});

describe('L1049 — plafond de runs vivants', () => {
  it('C5 — le cas du 03-12 : 70 %, 84 °C, 3 runs sous un plafond de 3 : écartée ; à 2 runs : retenue', () => {
    const mini = (runs: number) => sonde('mini-blue', { cpu: 70, temp: 84, load: [20, 18, 15], cores: 20, runs });
    const r = juge1(mini(3), { seuils: { runs: 3 } });
    expect(r.choix).toBeNull();
    expect(r.machines[0]!.raisons).toEqual(['3 runs vivants ≥ plafond 3']);
    expect(machineLines({ file: 'f', ...r })[0]).toBe('  machine mini-blue : processeur 70 % · 64 Go libres · 84 °C · charge 20 / 18 sur 20 cœurs · 3 runs sur 3 — écartée : 3 runs vivants ≥ plafond 3');
    expect(juge1(mini(2), { seuils: { runs: 3 } }).choix).toBe('mini-blue');
    // sans plafond, 3 runs n'écartent pas
    expect(juge1(mini(3)).choix).toBe('mini-blue');
  });

  it('C6 — le compte retenu est le plus haut entre la sonde et la clé moteur:', () => {
    const plafond = { seuils: { runs: 3 } };
    expect(juge1(sonde('m', { runs: 1 }), plafond, new Map([['m', 3]])).machines[0]!.raisons).toEqual(['3 runs vivants ≥ plafond 3']);
    expect(juge1(sonde('m', { runs: 3 }), plafond, new Map([['m', 0]])).choix).toBeNull();
    const deux = juge1(sonde('m', { runs: 2 }), plafond, new Map([['m', 2]]));
    expect(deux.choix).toBe('m');
    expect(deux.machines[0]!.runs).toBe(2);
    // compté par la clé moteur: seule (sonde sans runs)
    expect(juge1(sonde('m'), plafond, new Map([['m', 2]])).choix).toBe('m');
    expect(juge1(sonde('m'), plafond, new Map([['m', 3]])).choix).toBeNull();
  });

  it('C7 — sous un plafond, une machine qu\'on ne compte pas est écartée, la cause dite ; la sonde suffit quand moteur: échoue', () => {
    expect(juge1(sonde('m'), { seuils: { runs: 3 } }).machines[0]!.raisons).toEqual(['runs vivants non comptés (plafond 3)']);
    const echec = juge1(sonde('m'), { seuils: { runs: 3 } }, new Map([['m', 'état en échec (code 255)']]));
    expect(echec.machines[0]!.raisons).toEqual(['runs vivants non comptés (plafond 3 ; état en échec (code 255))']);
    expect(machineLines({ file: 'f', ...echec })[0]).toContain('· runs ? sur 3 —');
    // clé moteur: illisible : sa cause vaut pour toutes les machines
    expect(juge1(sonde('m'), { seuils: { runs: 3 } }, new Map([['*', 'clé moteur: illisible (x)']])).machines[0]!.raisons[0]).toContain('clé moteur: illisible');
    expect(juge1(sonde('m', { runs: 1 }), { seuils: { runs: 3 } }, new Map([['m', 'état en échec']])).choix).toBe('m');
  });

  it('C8 — sans plafond, la clé moteur: n\'est pas lue ; avec un plafond, elle l\'est une seule fois pour toutes les machines', () => {
    const lu = vi.fn(() => new Map<string, number | string>([['a', 0], ['b', 0]]));
    jugerSondes({ machines: [sonde('a'), sonde('b')] }, cfg([{ id: 'a' }, { id: 'b' }]), { runsMoteur: () => comptes(lu()) });
    expect(lu).not.toHaveBeenCalled();
    jugerSondes({ machines: [sonde('a'), sonde('b')] }, cfg([{ id: 'a', seuils: { runs: 2 } }, { id: 'b', seuils: { runs: 2 } }]), { runsMoteur: () => comptes(lu()) });
    expect(lu).toHaveBeenCalledTimes(1);
  });
});

describe('L1049 — la clé lancement: lue', () => {
  const refus = (yaml: string): string | undefined => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), yaml);
    writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [sonde('a')] }));
    return disponibilite(p, {}, { home, now: T0 })?.erreur;
  };
  it('C9 — runs : entier ≥ 1 ; coeurs : entier ≥ 1 ; chargeParCoeur : nombre ≥ 0', () => {
    expect(refus('lancement:\n  sondes: cat sondes.json\n  seuils: { runs: 2.5 }\n')).toBe('lancement.seuils.runs doit être un entier ≥ 1 (le plafond de runs vivants), pas 2.5');
    expect(refus('lancement:\n  sondes: cat sondes.json\n  seuils: { runs: 0 }\n')).toMatch(/^lancement\.seuils\.runs doit être un entier ≥ 1/);
    expect(refus('lancement:\n  sondes: cat sondes.json\n  machines: [{ id: a, coeurs: 0 }]\n')).toMatch(/^lancement\.machines\[0\]\.coeurs doit être un entier ≥ 1/);
    expect(refus('lancement:\n  sondes: cat sondes.json\n  seuils: { chargeParCoeur: -1 }\n')).toMatch(/chargeParCoeur doit être un nombre ≥ 0/);
    expect(refus('lancement:\n  sondes: cat sondes.json\n  machines: [{ id: a, coeurs: 20, seuils: { runs: 3, chargeParCoeur: 2 } }]\n')).toBeUndefined();
  });
});

/** Un dossier de lead : cadence.yaml (lancement: et moteur:), les états des machines et la sonde. */
function dossier(o: { machines: string; moteur: string; sonde: unknown }): string {
  const p = tempDir();
  writeFileSync(join(p, 'sondes.json'), JSON.stringify(o.sonde));
  writeFileSync(join(p, 'cadence.yaml'), `lancement:\n  sondes: cat sondes.json\n  machines: ${o.machines}\n${o.moteur.replaceAll('@P', p)}`);
  return p;
}
const moteur = (...ms: { id: string; etat: string; places?: number }[]) =>
  `moteur:\n  machines:\n${ms.map((m) => `    - id: ${m.id}\n      places: ${m.places ?? 1}\n      lancer: 'echo {machine} {projet}:{lot} >> @P/lances.log'\n      etat: '${m.etat}'\n`).join('')}`;
const runsJson = (...lots: string[]) => JSON.stringify({ runs: lots.map((l, i) => ({ id: `r${i}`, projet: 'ailleurs', lot: l, ...(l.endsWith('!') ? { fini: true } : {}) })) });

describe('L1049 — runsVivantsParMachine : le compte de la clé moteur:', () => {
  it('C10 — commande etat : les runs en cours (pas les finis) ; en échec : sa cause, jamais 0', () => {
    const p = dossier({ machines: '[m1]', sonde: { machines: [] }, moteur: moteur({ id: 'm1', etat: 'cat etat-m1.json' }, { id: 'm2', etat: 'exit 7' }) });
    writeFileSync(join(p, 'etat-m1.json'), runsJson('L1', 'L2', 'L3!'));
    const c = runsVivantsParMachine(p, { env: {}, now: T0, home });
    expect(c.get('m1')).toEqual({ enCours: 2, enGrace: 0 });
    expect(c.get('m2')).toEqual({ erreur: expect.stringMatching(/^état en échec \(code 7\)/), enGrace: 0 });
  });

  it('C11 — etat: registre : les runs vivants du registre local (un run mort ne compte pas)', () => {
    const p = dossier({ machines: '[ici]', sonde: { machines: [] }, moteur: moteur({ id: 'ici', etat: 'registre' }) });
    const d = tempDir();
    writeRun(home, d, 'r1', { lot: 'L1' });
    writeRun(home, d, 'r2', { lot: 'L2' });
    writeRun(home, d, 'r3', { lot: 'L3', pid: dead() });
    expect(runsVivantsParMachine(p, { env: {}, now: T0, home }).get('ici')).toEqual({ enCours: 2, enGrace: 0 });
  });

  it('C12 — un lot lancé par le moteur pendant la grâce compte +1, sur une machine à commande comme au registre ; après la grâce ou fini : non', () => {
    const p = dossier({ machines: '[m1]', sonde: { machines: [] }, moteur: `${moteur({ id: 'm1', etat: 'cat etat-m1.json' }, { id: 'ici', etat: 'registre' })}  grace: 3\n` });
    writeFileSync(join(p, 'etat-m1.json'), runsJson('L1'));
    const e = lireEtat(home);
    e.lances.push({ projet: 'alpha', lot: 'L5', machine: 'm1', a: T0.toISOString() });
    e.lances.push({ projet: 'beta', lot: 'L6', machine: 'ici', a: T0.toISOString() });
    e.lances.push({ projet: 'gamma', lot: 'L7', machine: 'm1', a: T0.toISOString(), fini: T0.toISOString() });
    ecrireEtat(home, e);
    const pendant = runsVivantsParMachine(p, { env: {}, now: plus(1), home });
    expect(pendant.get('m1')).toEqual({ enCours: 1, enGrace: 1 });
    expect(pendant.get('ici')).toEqual({ enCours: 0, enGrace: 1 });
    const apres = runsVivantsParMachine(p, { env: {}, now: plus(4), home });
    expect(apres.get('m1')).toEqual({ enCours: 1, enGrace: 0 });
    expect(apres.get('ici')).toEqual({ enCours: 0, enGrace: 0 });
  });

  it('C13 — un lot lancé que sa machine montre déjà (par l\'id de son run) n\'est pas compté deux fois', () => {
    const p = dossier({ machines: '[m1]', sonde: { machines: [] }, moteur: moteur({ id: 'm1', etat: 'cat etat-m1.json' }) });
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify({ runs: [{ id: 'run-5', projet: 'alpha', lot: 'L5' }] }));
    const e = lireEtat(home);
    e.lances.push({ projet: 'alpha', lot: 'L5', machine: 'm1', a: T0.toISOString(), run: 'run-5' });
    ecrireEtat(home, e);
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('m1')).toEqual({ enCours: 1, enGrace: 0 });
  });

  it('C14 — clé moteur: illisible : une seule cause pour toutes ; sans clé : aucune machine', () => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), 'moteur:\n  machines: 3\n');
    expect(runsVivantsParMachine(p, { env: {}, now: T0, home }).get('*')).toMatch(/^clé moteur: illisible/);
    const q = tempDir();
    writeFileSync(join(q, 'cadence.yaml'), 'priority: []\n');
    expect(runsVivantsParMachine(q, { env: {}, now: T0, home }).size).toBe(0);
  });
});

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-03', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '9' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function projet(parent: string, name: string, titres: string[]): Promise<void> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, T0, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const t of titres) plan.add(t, '2026-12-03', { estimate: 1 });
  plan.save();
}

describe('L1049 — cadence suivant, lead release et le moteur appliquent le plafond', () => {
  const MINI = { machines: [sonde('mini', { cpu: 70, temp: 84, load: [20, 18, 15], cores: 20 })] };
  const cle = '[{ id: mini, seuils: { runs: 3 } }]';

  it('C15 — cadence suivant : 3 runs vus par la clé moteur: (sonde sans runs) → attendre ; 2 runs → sur mini', async () => {
    const p = dossier({ machines: cle, sonde: MINI, moteur: moteur({ id: 'mini', etat: 'cat etat-mini.json', places: 5 }) });
    await projet(p, 'proj', ['Lot prêt']);
    writeFileSync(join(p, 'etat-mini.json'), runsJson('L1', 'L2', 'L3'));
    const plein = await cad(p, T0, 'suivant');
    expect(plein.code).toBe(1);
    expect(plein.out).toContain('rien : attendre, aucune machine sous les seuils (proj:L1 attend)');
    expect(plein.out).toContain('  machine mini : processeur 70 % · 64 Go libres · 84 °C · charge 20 / 18 sur 20 cœurs · 3 runs sur 3 — écartée : 3 runs vivants ≥ plafond 3');
    writeFileSync(join(p, 'etat-mini.json'), runsJson('L1', 'L2'));
    const libre = await cad(p, T0, 'suivant');
    expect(libre.code).toBe(0);
    expect(libre.out.split('\n')[0]).toContain('· sur mini');
  });

  it('C16 — lead release : le compte de la clé moteur: (registre) écarte la machine pleine, « attendre » sans ⚠', async () => {
    const p = dossier({ machines: cle, sonde: MINI, moteur: moteur({ id: 'mini', etat: 'registre', places: 5 }) });
    await projet(p, 'proj', ['Lot prêt']);
    const d = tempDir();
    for (const id of ['r1', 'r2']) writeRun(home, d, id, { lot: 'L9' });
    await cad(p, T0, 'lead', 'hold', 'revue');
    const libre = (await cad(p, T0, 'lead', 'release', 'revue')).out;
    expect(libre).toContain('lancer sur : mini');
    expect(libre).toContain('· 2 runs sur 3 — retenue');
    writeRun(home, d, 'r3', { lot: 'L9' });
    await cad(p, T0, 'lead', 'hold', 'revue');
    const plein = (await cad(p, T0, 'lead', 'release', 'revue')).out;
    expect(plein).toContain('attendre : aucune machine sous les seuils');
    expect(plein).toContain('écartée : 3 runs vivants ≥ plafond 3');
    expect(plein).not.toContain('⚠');
  });

  it('C17 — moteur : la sonde voit 2 runs que l\'état ne montre pas, plafond 3, 5 places : un seul lancement', async () => {
    const p = dossier({ machines: cle, sonde: { machines: [{ ...MINI.machines[0]!, runs: 2 }] }, moteur: moteur({ id: 'mini', etat: 'cat etat-mini.json', places: 5 }) });
    writeFileSync(join(p, 'etat-mini.json'), '[]');
    for (const n of ['alpha', 'beta', 'gamma']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(r.code).toBe(0);
    const lances = readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n');
    expect(lances).toEqual(['mini alpha:L1']);
    expect(r.out).toContain('machine mini : 1/5 places prises — plafond de runs atteint (4 places laissées libres)');
  });

  it('C18 — moteur : 3 places prises sous un plafond de 3 : libre pour le plafond, sans trou ; sans plafond, il remplit', async () => {
    const p = dossier({ machines: cle, sonde: MINI, moteur: moteur({ id: 'mini', etat: 'cat etat-mini.json', places: 5 }) });
    writeFileSync(join(p, 'etat-mini.json'), runsJson('L1', 'L2', 'L3'));
    await projet(p, 'alpha', ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(r.out).toContain('machine mini : 3/5 places prises — libre, plafond de runs : 3 runs vivants ≥ plafond 3');
    expect(existsSync(join(p, 'lances.log'))).toBe(false);
    const q = dossier({ machines: '[mini]', sonde: MINI, moteur: moteur({ id: 'mini', etat: 'cat etat-mini.json', places: 5 }) });
    writeFileSync(join(q, 'etat-mini.json'), runsJson('L1', 'L2', 'L3'));
    await projet(q, 'alpha', ['Lot']);
    await cad(q, T0, 'moteur', 'passe');
    expect(readFileSync(join(q, 'lances.log'), 'utf8').trim()).toBe('mini alpha:L1');
  });
});

describe('L1049 — la porte (revue r1, majeur 1)', () => {
  /** Un dossier de lead dont la machine `mini` déclare `porte: local` et un plafond de runs de 3, et un dépôt dedans. */
  const porte = (s: unknown): string => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify(s));
    writeFileSync(join(p, 'cadence.yaml'), 'lancement:\n  sondes: cat sondes.json\n  machines: [{ id: mini, porte: local, coeurs: 20, seuils: { processeur: 60, runs: 3 } }]\n');
    const repo = join(p, 'depot');
    mkdirSync(repo);
    return repo;
  };

  it('C19 — le plafond de runs ne joue pas pour la porte : runs non comptés (sonde sans runs), mini reste retenue', () => {
    const r = machineDePorte(porte({ machines: [sonde('mini', { cpu: 20, load: [5, 5, 5] })] }), {})!;
    expect(r.choix).toBe('mini');
    expect(r.porte).toBe('local');
    expect(r.machines[0]!.raisons).toEqual([]);
    // même à 5 runs comptés par la sonde
    expect(machineDePorte(porte({ machines: [sonde('mini', { cpu: 20, runs: 5 })] }), {})!.choix).toBe('mini');
  });

  it('C20 — la charge, elle, écarte la machine de la porte (20 cœurs déclarés, 30 sur 1 min)', () => {
    const r = machineDePorte(porte({ machines: [sonde('mini', { cpu: 20, load: [30, 5, 5] })] }), {})!;
    expect(r.choix).toBeNull();
    expect(r.porte).toBeNull();
    expect(r.machines[0]!.raisons).toEqual(['charge 1 min 30 ≥ 30 (1,5 × 20 cœurs)']);
  });
});

// Revue r2 (10-12, Claude et Codex) : chaque défaut retenu avec le scénario de la revue.
describe('L1049 r2 — la charge mesurée quand la sonde ne la publie pas (majeur 1)', () => {
  /** La sonde réelle de blue-fleet : processeur, mémoire, température, ni loadAverage ni cores. */
  const REELLE = { machines: [{ id: 'mini', cpuPercent: 70, memory: { availableBytes: 64e9 }, temperatures: { cpuCelsius: 84 } }] };
  const lead = (machine: string): string => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify(REELLE));
    writeFileSync(join(p, 'cadence.yaml'), `lancement:\n  sondes: cat sondes.json\n  machines:\n    - ${machine}\n`);
    return p;
  };

  it('R1 — le 03-12 rejoué avec la sonde réelle : 109 sur 20 cœurs lus par la commande charge → écartée', () => {
    const p = lead(`{ id: mini, charge: "printf '109.00 80.00 50.00 3/900 1234\\\\n20\\\\n'" }`);
    const d = disponibilite(p, {}, { runs: new Map() })!;
    expect(d.choix).toBeNull();
    expect(d.machines[0]!.raisons).toEqual(['charge 1 min 109 ≥ 30 (1,5 × 20 cœurs)']);
    expect(machineLines(d)[0]).toContain('· charge 109 / 80 sur 20 cœurs — écartée');
  });

  it('R2 — la commande charge rend une charge basse : retenue ; ses cœurs passent après ceux de la sonde, avant les déclarés', () => {
    expect(disponibilite(lead(`{ id: mini, coeurs: 4, charge: "printf '12 9 5 1/2 3\\\\n20\\\\n'" }`), {}, { runs: new Map() })!.choix).toBe('mini');
    // sans ligne de cœurs : les cœurs déclarés (4) jugent 12 ≥ 6
    const d = disponibilite(lead(`{ id: mini, coeurs: 4, charge: "printf '12 9 5 1/2 3\\\\n'" }`), {}, { runs: new Map() })!;
    expect(d.machines[0]!.raisons).toEqual(['charge 1 min 12 ≥ 6 (1,5 × 4 cœurs)']);
  });

  it('R3 — commande charge déclarée en échec ou illisible : écartée avec la cause, jamais une charge devinée', () => {
    const coupee = disponibilite(lead('{ id: mini, charge: "echo ssh: connexion refusée >&2; exit 255" }'), {}, { runs: new Map() })!;
    expect(coupee.choix).toBeNull();
    expect(coupee.machines[0]!.raisons).toEqual(['charge non mesurée (code 255 : ssh: connexion refusée)']);
    const illisible = disponibilite(lead('{ id: mini, charge: "echo bonjour" }'), {}, { runs: new Map() })!;
    expect(illisible.machines[0]!.raisons[0]).toMatch(/^charge non mesurée \(sortie illisible/);
  });

  it('R4 — lireCharge : /proc/loadavg et cœurs ; deux sorties différentes ne donnent pas la même mesure', () => {
    expect(lireCharge('109.00 80.00 50.00 3/900 1234\n20\n')).toEqual({ charge1: 109, charge5: 80, coeurs: 20 });
    expect(lireCharge('80.00 109.00 50.00 3/900 1234\n')).toEqual({ charge1: 80, charge5: 109, coeurs: null });
    expect(lireCharge('')).toMatchObject({ erreur: expect.stringMatching(/^sortie illisible/) });
    expect(lireCharge('1 2 3\n0\n')).toMatchObject({ erreur: expect.stringMatching(/^cœurs illisibles/) });
    expect(lireCharge('1 2 3\nvingt\n')).toMatchObject({ erreur: expect.stringMatching(/^cœurs illisibles/) });
  });

  it('R5 — la charge de la sonde, quand elle existe, prime : la commande n\'est pas jouée', () => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [sonde('mini', { load: [2, 2, 2], cores: 20 })] }));
    writeFileSync(join(p, 'cadence.yaml'), `lancement:\n  sondes: cat sondes.json\n  machines: [{ id: mini, charge: "touch ${join(p, 'joue')}; echo x" }]\n`);
    expect(disponibilite(p, {}, { runs: new Map() })!.choix).toBe('mini');
    expect(existsSync(join(p, 'joue'))).toBe(false);
  });

  it('R6 — la porte mesure la charge par la même commande (sonde sans charge)', () => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify(REELLE));
    writeFileSync(join(p, 'cadence.yaml'), `lancement:\n  sondes: cat sondes.json\n  machines: [{ id: mini, porte: local, seuils: { processeur: 80 }, charge: "printf '45 40 30 1/2 3\\\\n20\\\\n'" }]\n`);
    const r = machineDePorte(p, {})!;
    expect(r.porte).toBeNull();
    expect(r.machines[0]!.raisons).toEqual(['charge 1 min 45 ≥ 30 (1,5 × 20 cœurs)']);
  });
});

describe('L1049 r2 — le compte des runs vivants', () => {
  it('R7 (majeur 2) — registre : plafond 3, deux runs vivants dont un lancé il y a une minute par le moteur → 2, la place libre reste', async () => {
    const p = dossier({ machines: '[{ id: ici, seuils: { runs: 3 } }]', sonde: { machines: [sonde('ici')] }, moteur: moteur({ id: 'ici', etat: 'registre', places: 5 }) });
    const d = tempDir();
    writeRun(home, d, 'r1', { lot: 'L1' });
    writeRun(home, d, 'r2', { lot: 'L2' });
    const e = lireEtat(home);
    // le moteur a lancé proj:L2 (sans id de run encore), son dépôt noté au lancement ; le registre le montre déjà
    e.lances.push({ projet: 'proj', lot: 'L2', machine: 'ici', a: T0.toISOString(), depot: join(d, 'proj') });
    ecrireEtat(home, e);
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('ici')).toEqual({ enCours: 2, enGrace: 0 });
    const dispo = disponibilite(p, {}, { home, now: plus(1) })!;
    expect(dispo.choix).toBe('ici');
    expect(machineLines(dispo)[0]).toContain('· 2 runs sur 3 — retenue');
    // même lot dans un autre dépôt : ce n'est pas lui, il compte en grâce
    e.lances[0]!.depot = join(d, 'autre');
    ecrireEtat(home, e);
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('ici')).toEqual({ enCours: 2, enGrace: 1 });
  });

  it('R8 — le moteur note le dépôt du lot qu\'il lance (pour le reconnaître au registre)', async () => {
    const p = dossier({ machines: '[mini]', sonde: { machines: [sonde('mini')] }, moteur: moteur({ id: 'mini', etat: 'echo []' }) });
    await projet(p, 'alpha', ['Lot']);
    await cad(p, T0, 'moteur', 'passe');
    const racine = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: join(p, 'alpha'), encoding: 'utf8' }).trim();
    expect(lireEtat(home).lances).toMatchObject([{ projet: 'alpha', lot: 'L1', machine: 'mini', depot: racine }]);
  });

  it('R9 (Codex 2) — la sonde voit 2 runs, le moteur vient d\'en lancer un 3e invisible : 3 sous un plafond de 3, écartée', () => {
    const r = juge1(sonde('m', { runs: 2 }), { seuils: { runs: 3 } }, new Map([['m', { enCours: 0, enGrace: 1 }]]));
    expect(r.machines[0]!.raisons).toEqual(['3 runs vivants ≥ plafond 3']);
    // l'état montre les 2 runs que voit la sonde : ils ne s'additionnent pas
    expect(juge1(sonde('m', { runs: 2 }), { seuils: { runs: 4 } }, new Map([['m', { enCours: 2, enGrace: 1 }]])).machines[0]!.runs).toBe(3);
  });

  it('R10 (Codex 3) — plafond global sans liste de machines : une machine de moteur: absente des sondes est écartée', () => {
    const r = jugerSondes({ machines: [sonde('big')] }, { machines: null, systemes: ['linux'], seuils: { ...BASE, runs: 3 } }, {
      runsMoteur: () => comptes(new Map([['big', 0], ['mini', 3]])),
    });
    expect(r.choix).toBe('big');
    expect(r.machines.find((m) => m.id === 'mini')!.raisons).toEqual(['absente des sondes']);
  });

  it('R11 (Codex 3) — moteur : plafond global 3, sonde sans mini, 3 runs vivants et 5 places : aucun lancement', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [] }));
    writeFileSync(join(p, 'cadence.yaml'), `lancement:\n  sondes: cat sondes.json\n  seuils: { runs: 3 }\n${moteur({ id: 'mini', etat: 'cat etat-mini.json', places: 5 }).replaceAll('@P', p)}`);
    writeFileSync(join(p, 'etat-mini.json'), runsJson('L1', 'L2', 'L3'));
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(existsSync(join(p, 'lances.log'))).toBe(false);
    expect(r.out).toContain('machine mini : 3/5 places prises — libre, machine chaude : absente des sondes');
  });

  it('R12 (Codex 6) — état avec « project » au lieu de « projet » : la cause, jamais 0 sous un plafond', () => {
    const p = dossier({ machines: '[{ id: m1, seuils: { runs: 3 } }]', sonde: { machines: [sonde('m1')] }, moteur: moteur({ id: 'm1', etat: 'cat etat-m1.json' }) });
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify({ runs: [1, 2, 3].map((i) => ({ id: `r${i}`, project: 'x', lot: `L${i}` })) }));
    expect(runsVivantsParMachine(p, { env: {}, now: T0, home }).get('m1')).toEqual({ erreur: expect.stringMatching(/^état illisible \(entrée 0 sans « projet »/), enGrace: 0 });
    const d = disponibilite(p, {}, { home, now: T0 })!;
    expect(d.choix).toBeNull();
    expect(d.machines[0]!.raisons[0]).toMatch(/^runs vivants non comptés \(plafond 3 ; état illisible/);
  });

  it('R13 (mineur 3) — après la grâce, un lot lancé jamais montré sort du compte du lead comme de celui du moteur', async () => {
    const p = dossier({ machines: '[{ id: mini, seuils: { runs: 3 } }]', sonde: { machines: [sonde('mini')] }, moteur: `${moteur({ id: 'mini', etat: 'cat etat-mini.json', places: 5 })}  grace: 3\n` });
    writeFileSync(join(p, 'etat-mini.json'), runsJson('L1', 'L2'));
    const e = lireEtat(home);
    e.lances.push({ projet: 'fantome', lot: 'L9', machine: 'mini', a: T0.toISOString() });
    ecrireEtat(home, e);
    expect(runsVivantsParMachine(p, { env: {}, now: plus(2), home }).get('mini')).toEqual({ enCours: 2, enGrace: 1 });
    expect(runsVivantsParMachine(p, { env: {}, now: plus(4), home }).get('mini')).toEqual({ enCours: 2, enGrace: 0 });
    await projet(p, 'alpha', ['Lot']);
    // le moteur, après la grâce : 2 runs, une place sous le plafond, un lancement
    await cad(p, plus(4), 'moteur', 'passe');
    expect(readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n')).toEqual(['mini alpha:L1']);
  });
});

describe('L1049 r2 — un lancement en échec sous le plafond (Codex 4)', () => {
  it('R14 — ssh rend 255 après avoir lancé le run : la place est prise, pas de 2e lancement, le message dit que le run a pu démarrer', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [sonde('mini', { runs: 2 })] }));
    writeFileSync(join(p, 'etat-mini.json'), '[]');
    writeFileSync(join(p, 'cadence.yaml'), [
      'lancement:', '  sondes: cat sondes.json', '  machines: [{ id: mini, seuils: { runs: 3 } }]',
      'moteur:', '  machines:', '    - id: mini', '      places: 5',
      `      lancer: 'echo {machine} {projet}:{lot} >> ${p}/lances.log; echo Connection closed >&2; exit 255'`, "      etat: 'cat etat-mini.json'", '',
    ].join('\n'));
    for (const n of ['alpha', 'beta', 'gamma']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n')).toEqual(['mini alpha:L1']);
    expect(r.out).toContain('douteux alpha:L1 sur mini : code 255 : Connection closed (connexion ssh coupée : le run a peut-être démarré, vérifier sur mini) — mini en pause');
    expect(r.out).toContain('machine mini : 1/5 places prises, dont 1 par un lancement en échec qui a pu démarrer — plafond de runs atteint (4 places laissées libres)');
  });

  it('R15 — sans plafond, un refus franc (code 1) passe au lot suivant comme avant', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'etat-mini.json'), '[]');
    writeFileSync(join(p, 'cadence.yaml'), [
      'moteur:', '  machines:', '    - id: mini', '      places: 1',
      `      lancer: 'echo {machine} {projet}:{lot} >> ${p}/lances.log; test {projet} = beta'`, "      etat: 'cat etat-mini.json'", '',
    ].join('\n'));
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n')).toEqual(['mini alpha:L1', 'mini beta:L1']);
    expect(r.out).not.toContain('connexion ssh coupée');
  });
});

describe('L1049 r3 — sous un plafond, seul un lancement qui a pu démarrer prend une place (majeur r3)', () => {
  /** mini sous un plafond de 3 runs, la sonde en voit `runs`, 5 places ; `lancer` reçoit {projet} ; `delai` en secondes. */
  const plafonne = (lancer: string, o: { runs?: number; delai?: number } = {}): string => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [sonde('mini', { runs: o.runs ?? 2 })] }));
    writeFileSync(join(p, 'etat-mini.json'), '[]');
    writeFileSync(join(p, 'cadence.yaml'), [
      'lancement:', '  sondes: cat sondes.json', '  machines: [{ id: mini, seuils: { runs: 3 } }]',
      'moteur:', '  machines:', '    - id: mini', '      places: 5', ...(o.delai ? [`      delai: ${o.delai}`] : []),
      `      lancer: 'echo {machine} {projet}:{lot} >> ${p}/lances.log; ${lancer}'`, "      etat: 'cat etat-mini.json'", '',
    ].join('\n'));
    return p;
  };
  const lances = (p: string): string[] => readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n');

  it('R16 — plafond 3, 2 runs : alpha refusé en code 1, beta part ; la ligne ne parle pas d\'un échec qui a pu démarrer', async () => {
    const p = plafonne('test {projet} != alpha');
    for (const n of ['alpha', 'beta', 'gamma']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1']);
    expect(r.out).toContain('refusé alpha:L1 sur mini (1/2) : code 1 — lot suivant');
    expect(r.out).toContain('lancé beta:L1 sur mini');
    expect(r.out).toContain('machine mini : 1/5 places prises — plafond de runs atteint (4 places laissées libres)');
    expect(r.out).not.toContain('qui a pu démarrer');
    expect(r.out).not.toContain('connexion ssh coupée');
  });

  it('R17 — code 127 (commande introuvable) et refus de la garde (code 1 avec sa raison) rendent aussi la place', async () => {
    const p = plafonne('case {projet} in alpha) commande-introuvable-l1049;; beta) echo "garde : lot déjà en cours" >&2; exit 1;; esac');
    for (const n of ['alpha', 'beta', 'gamma']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1', 'mini gamma:L1']);
    expect(r.out).toMatch(/refusé alpha:L1 sur mini \(1\/2\) : code 127\b/);
    expect(r.out).toContain('refusé beta:L1 sur mini (1/2) : code 1 : garde : lot déjà en cours — lot suivant');
    expect(r.out).toContain('lancé gamma:L1 sur mini');
    expect(r.out).not.toContain('qui a pu démarrer');
  });

  it('R18 — tous refusés en code 1 sous le plafond : la place reste libre, c\'est un trou, pas « plafond de runs atteint »', async () => {
    const p = plafonne('exit 1');
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1']);
    expect(r.out).toContain('machine mini : 0/5 places prises — 1 libre, trou : lancement de beta:L1 refusé : code 1');
    expect(r.out).not.toContain('plafond de runs atteint');
    expect(lireEtat(home).trous.mini?.cause).toBe('lancement de beta:L1 refusé : code 1');
  });

  it('R19 — deux places sous le plafond : alpha code 1 la rend, beta part, delta 255 prend l\'autre, gamma attend', async () => {
    const p = plafonne('case {projet} in alpha) exit 1;; delta) echo Connection closed >&2; exit 255;; esac', { runs: 1 });
    // tirage par ordre alphabétique : alpha, beta, delta, gamma
    for (const n of ['alpha', 'beta', 'gamma', 'delta']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1', 'mini delta:L1']);
    expect(r.out).toContain('machine mini : 2/5 places prises, dont 1 par un lancement en échec qui a pu démarrer — plafond de runs atteint (3 places laissées libres)');
  });

  it('R20 — délai dépassé sous le plafond : la place est prise, la ligne dit que le lancement a pu démarrer', async () => {
    const p = plafonne('sleep 5', { delai: 1 });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1']);
    expect(r.out).toContain('machine mini : 1/5 places prises, dont 1 par un lancement en échec qui a pu démarrer — plafond de runs atteint (4 places laissées libres)');
  }, 20_000);
});

// Revue du 11-12 18 h 04 (sur main 0707c4c4) : un test par scénario de la revue.
describe('L1049 — revue du 11-12 : course moteur/lead, lancement en échec qui a pu démarrer', () => {
  /**
   * mini : `places`, les runs de `etat-mini.json`, un plafond de runs si `plafond` ; `lancer` ajoute `<machine> <projet>:<lot>` à lances.log
   * puis joue `suite` (une commande sh qui reçoit {projet}). `parDepot` : runs au plus par dépôt (L1096 ; 1 quand le test veut qu'un run tienne son dépôt).
   */
  const mini = (o: { places: number; suite: string; plafond?: number; runs?: string[]; recuperer?: string; parDepot?: number }): string => {
    const p = tempDir();
    writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [sonde('mini')] }));
    writeFileSync(join(p, 'etat-mini.json'), runsJson(...(o.runs ?? [])));
    writeFileSync(join(p, 'cadence.yaml'), [
      ...(o.plafond ? ['lancement:', '  sondes: cat sondes.json', `  machines: [{ id: mini, seuils: { runs: ${o.plafond} } }]`] : []),
      'moteur:', ...(o.parDepot ? [`  parDepot: ${o.parDepot}`] : []), '  machines:', '    - id: mini', `      places: ${o.places}`,
      `      lancer: 'echo {machine} {projet}:{lot} >> ${p}/lances.log; ${o.suite}'`, "      etat: 'cat etat-mini.json'",
      ...(o.recuperer ? [`      recuperer: '${o.recuperer}'`] : []), '',
    ].join('\n'));
    return p;
  };
  const lances = (p: string): string[] => readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n');
  const SSH_COUPE = 'echo Connection closed >&2; exit 255';
  const etatMoteur = (): string => join(home, 'moteur', 'etat.json');
  /** Où le lancement copie l'état qu'il voit (P1, P2) : un dossier par test, sous le home du test. */
  const vus = (): string => {
    mkdirSync(join(home, 'vus'), { recursive: true });
    return join(home, 'vus');
  };

  it('P1 (majeur 1) — plafond 3, 2 runs : pendant que le lancement d\'alpha attend ssh, l\'état lu par le lead porte déjà alpha, cadence suivant ne lance pas un 4e run', async () => {
    // le lancement copie l'état du moteur tel qu'un lecteur le lirait à cet instant, ssh encore en attente
    const p = mini({ places: 5, plafond: 3, runs: ['L1', 'L2'], suite: `cp ${etatMoteur()} ${vus()}/vu-{projet}.json` });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1']);
    const vu = join(vus(), 'vu-alpha.json');
    expect(JSON.parse(readFileSync(vu, 'utf8')).lances).toMatchObject([{ projet: 'alpha', lot: 'L1', machine: 'mini' }]);
    // le lead lit cet état-là : 2 runs en cours + alpha en grâce = 3 sous un plafond de 3
    writeFileSync(etatMoteur(), readFileSync(vu, 'utf8'));
    expect(runsVivantsParMachine(p, { env: {}, now: T0, home }).get('mini')).toEqual({ enCours: 2, enGrace: 1 });
    const s = await cad(p, T0, 'suivant');
    expect(s.code).toBe(1);
    expect(s.out).toContain('rien : attendre, aucune machine sous les seuils (beta:L1 attend)');
    expect(s.out).toContain('· 3 runs sur 3 — écartée : 3 runs vivants ≥ plafond 3');
  });

  it('P2 (majeur 1) — un refus franc retire le lot écrit avant le lancement : l\'état vu au lancement suivant ne porte plus alpha, la place est rendue', async () => {
    const p = mini({ places: 5, plafond: 3, runs: ['L1', 'L2'], suite: `cp ${etatMoteur()} ${vus()}/vu-{projet}.json; test {projet} != alpha` });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1']);
    const vu = (n: string) => (JSON.parse(readFileSync(join(vus(), `vu-${n}.json`), 'utf8')) as { lances: { projet: string }[] }).lances.map((l) => l.projet);
    expect(vu('alpha')).toEqual(['alpha']);
    expect(vu('beta')).toEqual(['beta']);
    expect(lireEtat(home).lances.map((l) => l.projet)).toEqual(['beta']);
  });

  it('P3 (majeur 1) — les lecteurs lisent l\'état du moteur après les machines : un lot lancé pendant que la machine répondait est compté et tient son dépôt', () => {
    const p = tempDir();
    const pendant = { lances: [{ projet: 'alpha', lot: 'L1', machine: 'mini', a: T0.toISOString() }] };
    writeFileSync(join(p, 'pendant.json'), JSON.stringify(pendant));
    // la commande d'état de mini met du temps : le moteur lance alpha (et l'écrit) avant qu'elle réponde, mini ne le montre pas encore
    const etat = `mkdir -p ${home}/moteur; cp ${p}/pendant.json ${etatMoteur()}; echo []`;
    writeFileSync(join(p, 'cadence.yaml'), `moteur:\n  machines:\n    - id: mini\n      places: 5\n      lancer: 'true'\n      etat: '${etat}'\n`);
    expect(existsSync(etatMoteur())).toBe(false);
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('mini')).toEqual({ enCours: 0, enGrace: 1 });
    rmSync(etatMoteur());
    expect(runsDistants(p, [], { env: {}, now: plus(1), home })!.ailleurs.get('alpha')?.[0]?.quoi).toBe('L1 lancé sur mini à 15:10 UTC');
  });

  it('P4 (majeur 2) — sans seuils.runs : 3 places, 2 runs, alpha rend 255 après avoir démarré : beta ne part pas ; en code 1, beta part', async () => {
    const p = mini({ places: 3, runs: ['L1', 'L2'], suite: SSH_COUPE });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1']);
    expect(r.out).toContain('machine mini : 3/3 places prises, dont 1 par un lancement en échec qui a pu démarrer');
    expect(r.out).not.toContain('plafond de runs');
    rmSync(etatMoteur()); // second montage : un moteur neuf
    const q = mini({ places: 3, runs: ['L1', 'L2'], suite: 'test {projet} != alpha' });
    for (const n of ['alpha', 'beta']) await projet(q, n, ['Lot']);
    await cad(q, T0, 'moteur', 'passe');
    expect(lances(q)).toEqual(['mini alpha:L1', 'mini beta:L1']);
  });

  it('P5 (majeur 2) — avec seuils.runs, même scénario : plafond 3, 2 runs, alpha rend 255 : beta ne part pas', async () => {
    const p = mini({ places: 5, plafond: 3, runs: ['L1', 'L2'], suite: SSH_COUPE });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini alpha:L1']);
    expect(r.out).toContain('machine mini : 3/5 places prises, dont 1 par un lancement en échec qui a pu démarrer — plafond de runs atteint (2 places laissées libres)');
  });

  /** 5 places sans plafond ; alpha (deux lots) rend 255, abel, tiré avant lui, part (L1168 : après le 255 la machine est en pause). L1096 : un run par dépôt (parDepot 1), le douteux remplit celui d'alpha. */
  const coupe = async (): Promise<string> => {
    const p = mini({ places: 5, parDepot: 1, suite: 'case {projet} in alpha) echo Connection closed >&2; exit 255;; esac' });
    await projet(p, 'alpha', ['Lot 1', 'Lot 2']);
    await projet(p, 'abel', ['Lot']);
    return p;
  };

  it('P6 (majeur 3) — le run qui a rendu 255 entre dans lances : son dépôt est tenu (alpha:L2 n\'est pas tiré), il compte en grâce, il n\'est pas relancé au passage suivant', async () => {
    const p = await coupe();
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini abel:L1', 'mini alpha:L1']);
    expect(r.out).toContain('machine mini : 2/5 places prises, dont 1 par un lancement en échec qui a pu démarrer');
    expect(lireEtat(home).lances).toMatchObject([{ projet: 'abel', lot: 'L1' }, { projet: 'alpha', lot: 'L1', machine: 'mini', douteux: 'code 255 : Connection closed' }]);
    expect(lireEtat(home).lances[0]!.douteux).toBeUndefined();
    // le lead : deux lots en grâce, le dépôt d'alpha tenu
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('mini')).toEqual({ enCours: 0, enGrace: 2 });
    expect(runsDistants(p, [], { env: {}, now: plus(1), home })!.ailleurs.get('alpha')?.[0]?.quoi).toBe('L1 lancé sur mini à 15:10 UTC');
    // passage suivant, pendant la grâce : rien de relancé, ni alpha:L1 ni alpha:L2
    const r2 = await cad(p, plus(1), 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini abel:L1', 'mini alpha:L1']);
    expect(r2.out).toContain('machine mini : 2/5 places prises');
  });

  it('P7 (majeur 3) — mini montre le run d\'alpha : c\'est un lancement comme un autre, suivi par son id, et ce n\'était pas un refus', async () => {
    const p = await coupe();
    await cad(p, T0, 'moteur', 'passe');
    expect(lireEtat(home).refus).toEqual({});
    writeFileSync(join(p, 'etat-mini.json'), JSON.stringify([{ id: 'run-a', projet: 'alpha', lot: 'L1' }, { id: 'run-ab', projet: 'abel', lot: 'L1' }]));
    const r = await cad(p, plus(2), 'moteur', 'passe');
    expect(r.out).toContain('démarré alpha:L1 sur mini (run run-a) : le lancement en échec de 15:10 UTC avait bien démarré');
    const e = lireEtat(home);
    expect(e.lances).toMatchObject([{ projet: 'abel', lot: 'L1', run: 'run-ab' }, { projet: 'alpha', lot: 'L1', run: 'run-a' }]);
    expect(e.lances[1]!.douteux).toBeUndefined();
    expect(e.refus).toEqual({});
    expect(lances(p)).toEqual(['mini abel:L1', 'mini alpha:L1']);
  });

  it('P8 (majeur 3) — jamais vu après la grâce : il n\'avait pas démarré ; ni FINI ni « à récupérer », le lot est tiré de nouveau, sans refus compté (L1168)', async () => {
    const p = await coupe();
    await cad(p, T0, 'moteur', 'passe');
    // le lead, la grâce passée (3 min) et avant tout passage : abel attend d'être récupéré, alpha non
    const d = runsDistants(p, [], { env: {}, now: plus(4), home })!;
    expect([...d.finis.keys()]).toEqual(['abel:L1']);
    expect(d.ailleurs.has('alpha')).toBe(false);
    const r = await cad(p, plus(4), 'moteur', 'passe');
    expect(r.out).toContain('non démarré alpha:L1 sur mini : lancement en échec à 15:10 UTC, aucun run vu depuis (3 min de grâce) — de nouveau tirable');
    expect(r.out).toContain('FINI abel:L1 sur mini');
    expect(r.out).not.toContain('FINI alpha:L1');
    expect(lances(p)).toEqual(['mini abel:L1', 'mini alpha:L1', 'mini alpha:L1']);
    expect(r.out).not.toContain('refusé alpha:L1');
    expect(lireEtat(home).refus).toEqual({});
  });

  it('P9 (libellé) — 2 places, plafond 5, abel part puis alpha rend 255 : « 2/2 places prises », sans « plafond de runs atteint »', async () => {
    const p = mini({ places: 2, plafond: 5, suite: 'case {projet} in alpha) echo Connection closed >&2; exit 255;; esac' });
    for (const n of ['alpha', 'abel', 'gamma']) await projet(p, n, ['Lot']);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual(['mini abel:L1', 'mini alpha:L1']);
    expect(r.out).toContain('machine mini : 2/2 places prises, dont 1 par un lancement en échec qui a pu démarrer');
    expect(r.out).not.toContain('plafond de runs atteint');
    expect(r.out).not.toContain('laissée');
  });

  it('P10 (libellé) — le plafond borne (2 places, plafond 1) : « plafond de runs atteint (1 place laissée libre) » ; un 255 : la machine est en pause, une seule place prise (L1168)', async () => {
    const p = mini({ places: 2, plafond: 1, suite: 'true' });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    expect((await cad(p, T0, 'moteur', 'passe')).out).toContain('machine mini : 1/2 places prises — plafond de runs atteint (1 place laissée libre)');
    rmSync(etatMoteur()); // second montage : un moteur neuf
    const q = mini({ places: 2, suite: SSH_COUPE });
    for (const n of ['alpha', 'beta', 'gamma']) await projet(q, n, ['Lot']);
    const r = await cad(q, T0, 'moteur', 'passe');
    expect(lances(q)).toEqual(['mini alpha:L1']);
    expect(r.out).toContain('machine mini : 1/2 places prises, dont 1 par un lancement en échec qui a pu démarrer');
  });

  // Revue du 11-12 19 h 09 : un lancement en cours a son état à lui (« en lancement »), daté de l'heure réelle, compté quelle que soit la grâce.
  const lireVu = (n: string): EtatMoteur => JSON.parse(readFileSync(join(vus(), `vu-${n}.json`), 'utf8')) as EtatMoteur;
  const COPIE = (): string => `cp ${etatMoteur()} ${vus()}/vu-{projet}.json`;

  it('Q1 (majeur) — plafond 3, 2 runs, le lancement d\'alpha attend plus que la grâce : le lot est « en lancement », compté tant qu\'il l\'est, cadence suivant ne lance pas un 4e run', async () => {
    const p = mini({ places: 5, plafond: 3, runs: ['L1', 'L2'], suite: COPIE() });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    // une horloge qui avance d'une minute à chaque lecture : l'heure du lancement n'est pas celle du début du passage
    let n = 0;
    const out: string[] = [];
    await run(['moteur', 'passe'], {
      cwd: p, env: { RAF_TODAY: '2026-12-03', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '9' }, out: (l) => out.push(l), err: () => {}, now: () => plus(n++),
    });
    const debut = Date.parse(`${/passage du moteur à (\S+ \S+) UTC/.exec(out.join('\n'))![1]!.replace(' ', 'T')}:00Z`);
    const pendant = lireVu('alpha');
    expect(pendant.lances).toMatchObject([{ projet: 'alpha', lot: 'L1', machine: 'mini', enLancement: { pid: process.pid } }]);
    expect(Date.parse(pendant.lances[0]!.a)).toBeGreaterThan(debut);
    // au retour de la commande : lancé, plus « en lancement », daté du retour
    const apres = lireEtat(home).lances[0]!;
    expect(apres.enLancement).toBeUndefined();
    expect(Date.parse(apres.a)).toBeGreaterThan(Date.parse(pendant.lances[0]!.a));
    // le lead lit l'état d'en plein lancement, 10 min après (grâce : 3 min) : alpha compte toujours, son dépôt est tenu, il n'est pas « fini »
    writeFileSync(etatMoteur(), JSON.stringify(pendant));
    expect(runsVivantsParMachine(p, { env: {}, now: plus(10), home }).get('mini')).toEqual({ enCours: 2, enGrace: 1 });
    const d = runsDistants(p, [], { env: {}, now: plus(10), home })!;
    expect(d.ailleurs.get('alpha')?.[0]?.quoi).toMatch(/^L1 en lancement sur mini depuis \d\d:\d\d UTC$/);
    expect(d.finis.has('alpha:L1')).toBe(false);
    const s = await cad(p, plus(10), 'suivant');
    expect(s.code).toBe(1);
    expect(s.out).toContain('rien : attendre, aucune machine sous les seuils (beta:L1 attend)');
    expect(s.out).toContain('· 3 runs sur 3 — écartée : 3 runs vivants ≥ plafond 3');
    // l'autre côté : le même lot simplement lancé (plus « en lancement ») sort du compte après la grâce, et le lead peut lancer
    const lance = { ...pendant, lances: pendant.lances.map(({ enLancement: _, ...l }) => l) };
    writeFileSync(etatMoteur(), JSON.stringify(lance));
    expect(runsVivantsParMachine(p, { env: {}, now: plus(10), home }).get('mini')).toEqual({ enCours: 2, enGrace: 0 });
    expect(runsDistants(p, [], { env: {}, now: plus(10), home })!.finis.has('alpha:L1')).toBe(true);
    expect((await cad(p, plus(10), 'suivant')).out).toContain('· 2 runs sur 3 — retenue');
  });

  it('Q2 (majeur) — au retour de la commande le lot n\'est plus « en lancement » : lancé (code 0) ou douteux (255), jamais les deux', async () => {
    const p = mini({ places: 5, suite: `${COPIE()}; case {projet} in alpha) echo Connection closed >&2; exit 255;; esac` });
    for (const n of ['alpha', 'abel']) await projet(p, n, ['Lot']);
    await cad(p, T0, 'moteur', 'passe');
    expect(lireVu('abel').lances.map((l) => [l.projet, l.enLancement?.pid, l.douteux])).toEqual([['abel', process.pid, undefined]]);
    expect(lireVu('alpha').lances.map((l) => [l.projet, l.enLancement?.pid, l.douteux])).toEqual([['abel', undefined, undefined], ['alpha', process.pid, undefined]]);
    expect(lireEtat(home).lances.map((l) => [l.projet, l.enLancement, l.douteux])).toEqual([['abel', undefined, undefined], ['alpha', undefined, 'code 255 : Connection closed']]);
  });

  /** L'état que laisse un passage tué pendant le lancement de beta (alpha déjà lancé) ; `pid` : celui du passage mort (par défaut un pid mort). */
  const passageTue = async (o: { pid?: number } = {}): Promise<string> => {
    const p = mini({ places: 5, suite: COPIE(), recuperer: `echo {projet}:{lot} >> ${home}/recuperes.log` });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    await cad(p, T0, 'moteur', 'passe');
    const e = lireVu('beta');
    expect(e.lances.map((l) => [l.projet, l.enLancement?.pid])).toEqual([['alpha', undefined], ['beta', process.pid]]);
    e.lances[1]!.enLancement = { pid: o.pid ?? dead() };
    writeFileSync(etatMoteur(), JSON.stringify(e));
    return p;
  };

  it('Q3 (mineur) — passage tué pendant le lancement, run jamais démarré : le lead ne le compte que pendant la grâce et ne le dit pas « à récupérer »', async () => {
    const p = await passageTue();
    // pendant la grâce : il a pu démarrer, il tient sa place et son dépôt
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('mini')).toEqual({ enCours: 0, enGrace: 2 });
    expect(runsDistants(p, [], { env: {}, now: plus(1), home })!.ailleurs.get('beta')?.[0]?.quoi).toBe('L1 lancé sur mini à 15:10 UTC');
    // la grâce passée : ni compté, ni « fini, à récupérer » (alpha, lancé pour de bon, l'est)
    expect(runsVivantsParMachine(p, { env: {}, now: plus(4), home }).get('mini')).toEqual({ enCours: 0, enGrace: 0 });
    const d = runsDistants(p, [], { env: {}, now: plus(4), home })!;
    expect([...d.finis.keys()]).toEqual(['alpha:L1']);
    expect(d.ailleurs.has('beta')).toBe(false);
    // l'autre côté : le passage vit encore (pid vivant), le lot est en lancement et compte après la grâce
    const vivant = lireEtat(home);
    vivant.lances[1]!.enLancement = { pid: process.pid };
    ecrireEtat(home, vivant);
    expect(runsVivantsParMachine(p, { env: {}, now: plus(4), home }).get('mini')).toEqual({ enCours: 0, enGrace: 1 });
  });

  it('Q4 (mineur) — le passage suivant marque douteux le lot « en lancement » d\'un passage mort ; jamais vu après la grâce : retiré, ni FINI ni récupération, de nouveau tiré', async () => {
    // le pid du passage mort est celui d'un processus vivant (pid repris) : le porteur du verrou sait que ce lancement n'est pas le sien
    const p = await passageTue({ pid: process.pid });
    // pendant la grâce : douteux, place et dépôt tenus, rien de relancé
    const r1 = await cad(p, plus(1), 'moteur', 'passe');
    expect(r1.out).toContain('⚠ lancement de beta:L1 sur mini à 15:10 UTC interrompu (passage arrêté pendant la commande) : le run a peut-être démarré');
    expect(r1.out).toContain('machine mini : 2/5 places prises');
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1']);
    expect(lireEtat(home).lances.map((l) => [l.projet, l.enLancement, l.douteux])).toEqual([['alpha', undefined, undefined], ['beta', undefined, 'passage arrêté pendant le lancement']]);
    expect(r1.out).not.toContain('FINI');
    // la grâce passée : alpha (lancé) passe FINI et est récupéré ; beta, jamais vu, est retiré sans FINI ni récupération, puis tiré de nouveau
    const r2 = await cad(p, plus(4), 'moteur', 'passe');
    expect(r2.out).toContain('FINI alpha:L1 sur mini');
    expect(r2.out).not.toContain('FINI beta:L1');
    expect(r2.out).toContain('non démarré beta:L1 sur mini : lancement en échec à 15:10 UTC, aucun run vu depuis (3 min de grâce) — de nouveau tirable');
    expect(readFileSync(join(home, 'recuperes.log'), 'utf8').trim().split('\n')).toEqual(['alpha:L1']);
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1', 'mini beta:L1']);
    expect(lireEtat(home).lances.map((l) => [l.projet, l.fini !== undefined, l.douteux])).toEqual([['alpha', true, undefined], ['beta', false, undefined]]);
  });

  it('Q5 (mineur) — passage tué pendant le lancement, run démarré : vu sur sa machine au passage suivant, c\'est un lancement comme un autre', async () => {
    const p = await passageTue({ pid: process.pid });
    writeFileSync(join(p, 'etat-mini.json'), JSON.stringify([{ id: 'run-a', projet: 'alpha', lot: 'L1' }, { id: 'run-b', projet: 'beta', lot: 'L1' }]));
    const r = await cad(p, plus(4), 'moteur', 'passe');
    expect(r.out).toContain('démarré beta:L1 sur mini (run run-b)');
    expect(r.out).not.toContain('non démarré');
    expect(r.out).not.toContain('FINI');
    const e = lireEtat(home);
    expect(e.lances.map((l) => [l.projet, l.run, l.enLancement, l.douteux])).toEqual([['alpha', 'run-a', undefined, undefined], ['beta', 'run-b', undefined, undefined]]);
    expect(e.refus).toEqual({});
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1']);
    expect(existsSync(join(home, 'recuperes.log'))).toBe(false);
  });

  it('Q6 (mineur) — bilan : un lancement douteux puis confirmé est un lot lancé, pas un lancement refusé ; jamais vu, il n\'est pas compté refusé (L1168) ; un refus franc l\'est tout de suite', async () => {
    const jour = '2026-12-03';
    const compte = (now: Date) => {
      const b = bilan(home, jour, now);
      return { lances: b.lances, refus: b.refus };
    };
    const p = await coupe();
    await cad(p, T0, 'moteur', 'passe');
    // alpha a rendu 255 : ni lancé ni refusé tant qu'on ne sait pas ; abel est lancé
    expect(compte(plus(1))).toEqual({ lances: 1, refus: 0 });
    writeFileSync(join(p, 'etat-mini.json'), JSON.stringify([{ id: 'run-a', projet: 'alpha', lot: 'L1' }, { id: 'run-ab', projet: 'abel', lot: 'L1' }]));
    await cad(p, plus(2), 'moteur', 'passe');
    expect(compte(plus(2))).toEqual({ lances: 2, refus: 0 });
    expect((await cad(p, plus(2), 'moteur', 'bilan')).out).toContain('lots lancés : 2 · lancements refusés : 0');
    // second montage : jamais vu après la grâce : la machine était injoignable, le lot n'y est pour rien
    rmSync(join(home, 'moteur'), { recursive: true });
    const q = await coupe();
    await cad(q, T0, 'moteur', 'passe');
    await cad(q, plus(4), 'moteur', 'passe');
    expect(compte(plus(4))).toEqual({ lances: 1, refus: 0 });
    // troisième montage : un refus franc (code 1) est compté au passage même
    rmSync(join(home, 'moteur'), { recursive: true });
    const f = mini({ places: 1, suite: 'exit 1' });
    await projet(f, 'alpha', ['Lot']);
    await cad(f, T0, 'moteur', 'passe');
    expect(compte(plus(1))).toEqual({ lances: 0, refus: 1 });
  });

  // Revue du 12-12 12 h 27 (majeur) : un lancement douteux que sa machine montre FINI sans l'avoir montré en cours était traité comme
  // « jamais vu » (« non démarré … de nouveau tirable », journal `refus`, pas de `recuperer`). Un run fini de ce lot sur sa machine est le sien.
  const RECUP = (): string => `echo {projet}:{lot} >> ${home}/recuperes.log`;
  const recuperes = (): string[] => (existsSync(join(home, 'recuperes.log')) ? readFileSync(join(home, 'recuperes.log'), 'utf8').trim().split('\n') : []);
  const ALPHA_255 = 'case {projet} in alpha) echo Connection closed >&2; exit 255;; esac';
  /** 5 places, `recuperer` déclaré ; abel part, puis alpha rend 255 (un lot chacun). */
  const coupeRecup = async (): Promise<string> => {
    const p = mini({ places: 5, suite: ALPHA_255, recuperer: RECUP() });
    for (const n of ['alpha', 'abel']) await projet(p, n, ['Lot']);
    return p;
  };
  const journalDe = (cle: string): string[] => lireJournal(home).filter((e) => `${e.projet}:${e.lot}` === cle).map((e) => e.type);
  const montre = (p: string, runs: unknown[], machine = 'mini'): void => writeFileSync(join(p, `etat-${machine}.json`), JSON.stringify(runs));

  it('S1 (majeur) — douteux jamais vu en cours, montré fini (sans id) après la grâce : démarré, FINI, récupéré, journal lance puis fini, aucun refus', async () => {
    const p = await coupeRecup();
    await cad(p, T0, 'moteur', 'passe');
    expect(lireEtat(home).refus).toEqual({});
    // le run d'alpha est mort avec sa connexion : mini ne l'a jamais montré en cours, elle le montre fini
    montre(p, [{ projet: 'alpha', lot: 'L1', fini: true }]);
    // le lead, avant le passage, le dit déjà « à récupérer » : le moteur doit dire la même chose
    expect(runsDistants(p, [], { env: {}, now: plus(4), home })!.finis.has('alpha:L1')).toBe(true);
    const r = await cad(p, plus(4), 'moteur', 'passe');
    expect(r.out).toContain('démarré alpha:L1 sur mini : le lancement en échec de 15:10 UTC avait bien démarré');
    expect(r.out).toContain('FINI alpha:L1 sur mini, lancé à 15:10 UTC');
    expect(r.out).not.toContain('non démarré');
    expect(r.out).not.toContain('de nouveau tirable');
    expect(recuperes()).toEqual(['abel:L1', 'alpha:L1']);
    expect(journalDe('alpha:L1')).toEqual(['douteux', 'lance', 'fini', 'recupere']);
    const e = lireEtat(home);
    expect(e.lances.map((l) => [l.projet, l.fini !== undefined, l.douteux])).toEqual([['abel', true, undefined], ['alpha', true, undefined]]);
    expect(e.refus).toEqual({});
    const b = bilan(home, '2026-12-03', plus(4));
    expect({ lances: b.lances, refus: b.refus }).toEqual({ lances: 2, refus: 0 });
    // le lot n'est pas relancé : il est à intégrer
    expect(lances(p)).toEqual(['mini abel:L1', 'mini alpha:L1']);
    expect(r.out).toContain('L1 lancé, run fini : à intégrer');
  });

  it('S2 (majeur) — douteux montré fini avec un id pendant la grâce : FINI tout de suite, suivi par cet id ; abel, pas montré, attend la grâce', async () => {
    const p = await coupeRecup();
    await cad(p, T0, 'moteur', 'passe');
    montre(p, [{ id: 'run-a', projet: 'alpha', lot: 'L1', fini: true }]);
    const r = await cad(p, plus(1), 'moteur', 'passe');
    expect(r.out).toContain('démarré alpha:L1 sur mini (run run-a) : le lancement en échec de 15:10 UTC avait bien démarré');
    expect(r.out).toContain('FINI alpha:L1 sur mini (run run-a), lancé à 15:10 UTC');
    expect(r.out).not.toContain('FINI abel:L1');
    expect(lireEtat(home).lances.map((l) => [l.projet, l.run, l.fini !== undefined])).toEqual([['abel', undefined, false], ['alpha', 'run-a', true]]);
    expect(lireJournal(home).filter((e) => e.projet === 'alpha' && e.type !== 'douteux').map((e) => [e.type, e.run])).toEqual([['lance', 'run-a'], ['fini', 'run-a'], ['recupere', 'run-a']]);
    expect(recuperes()).toEqual(['alpha:L1']);
  });

  it('S3 (majeur, l\'autre côté) — un run fini d\'un autre lot, d\'un autre projet, sans lot, ou oublié par le lead n\'est pas le sien : non démarré, ni FINI ni récupération', async () => {
    const autres: { runs: unknown[]; ignores?: string[] }[] = [
      { runs: [{ id: 'x', projet: 'alpha', lot: 'L2', fini: true }] },
      { runs: [{ id: 'x', projet: 'gamma', lot: 'L1', fini: true }] },
      { runs: [{ id: 'x', projet: 'alpha', fini: true }] },
      { runs: [{ id: 'vieux', projet: 'alpha', lot: 'L1', fini: true }], ignores: ['vieux'] },
    ];
    for (const [i, a] of autres.entries()) {
      rmSync(join(home, 'moteur'), { recursive: true, force: true });
      rmSync(join(home, 'recuperes.log'), { force: true });
      const p = await coupeRecup();
      await cad(p, T0, 'moteur', 'passe');
      ecrireEtat(home, { ...lireEtat(home), runsIgnores: a.ignores ?? [] });
      montre(p, a.runs);
      const r = await cad(p, plus(4), 'moteur', 'passe');
      expect(r.out, `cas ${i}`).toContain('non démarré alpha:L1 sur mini : lancement en échec à 15:10 UTC, aucun run vu depuis (3 min de grâce) — de nouveau tirable');
      expect(r.out, `cas ${i}`).not.toContain('FINI alpha:L1');
      expect(recuperes(), `cas ${i}`).toEqual(['abel:L1']);
      expect(journalDe('alpha:L1').slice(0, 2), `cas ${i}`).toEqual(['douteux', 'pause']);
      // de nouveau tirable, pour de vrai : il est relancé
      expect(lances(p), `cas ${i}`).toEqual(['mini abel:L1', 'mini alpha:L1', 'mini alpha:L1']);
    }
  });

  it('S4 — un lot lancé (code 0) dont le run finit entre deux passages, montré fini pendant la grâce : FINI avec son id, sans « démarré » ; pas montré : rien avant la grâce', async () => {
    const p = mini({ places: 5, suite: 'true', recuperer: RECUP() });
    for (const n of ['alpha', 'beta']) await projet(p, n, ['Lot']);
    await cad(p, T0, 'moteur', 'passe');
    montre(p, [{ id: 'run-a', projet: 'alpha', lot: 'L1', fini: true }]);
    const r = await cad(p, plus(1), 'moteur', 'passe');
    expect(r.out).toContain('FINI alpha:L1 sur mini (run run-a), lancé à 15:10 UTC');
    expect(r.out).not.toContain('FINI beta:L1');
    expect(r.out).not.toContain('démarré');
    expect(journalDe('alpha:L1')).toEqual(['lance', 'fini', 'recupere']);
    expect(recuperes()).toEqual(['alpha:L1']);
  });

  it('S5 (majeur) — passage tué pendant le lancement, run montré fini au passage suivant : démarré, FINI et récupéré, pas « non démarré »', async () => {
    const p = await passageTue({ pid: process.pid });
    montre(p, [{ id: 'run-b', projet: 'beta', lot: 'L1', fini: true }]);
    const r = await cad(p, plus(4), 'moteur', 'passe');
    expect(r.out).toContain('⚠ lancement de beta:L1 sur mini à 15:10 UTC interrompu');
    expect(r.out).toContain('démarré beta:L1 sur mini (run run-b)');
    expect(r.out).toContain('FINI beta:L1 sur mini (run run-b)');
    expect(r.out).not.toContain('non démarré');
    expect(recuperes()).toEqual(['alpha:L1', 'beta:L1']);
    expect(lireEtat(home).refus).toEqual({});
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini beta:L1']);
  });

  it('S6 (message) — retiré au 2e refus : la ligne dit « lot sauté », pas « de nouveau tirable » ; au 1er : « de nouveau tirable » et il est relancé', async () => {
    // L1168 : un délai dépassé reste compté au lot (un 255 de ssh, non)
    const p = mini({ places: 1, suite: 'sleep 5' });
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace('places: 1', 'places: 1\n      delai: 1'));
    await projet(p, 'alpha', ['Lot']);
    await cad(p, T0, 'moteur', 'passe');
    const r1 = await cad(p, plus(4), 'moteur', 'passe');
    expect(r1.out).toContain('aucun run vu depuis (3 min de grâce) — de nouveau tirable');
    expect(r1.out).toContain('refusé alpha:L1 sur mini (2/2)');
    const r2 = await cad(p, plus(8), 'moteur', 'passe');
    expect(r2.out).toContain('non démarré alpha:L1 sur mini : lancement en échec à 15:14 UTC, aucun run vu depuis (3 min de grâce) — refusé 2 fois : lot sauté (cadence moteur oublier alpha:L1 pour le reprendre)');
    expect(r2.out).not.toContain('de nouveau tirable');
    expect(lances(p)).toEqual(['mini alpha:L1', 'mini alpha:L1']);
  }, 20_000);

  it('S7 (message) — retiré alors qu\'une autre machine montre un run de ce lot : la ligne le dit (en cours, fini), le lot n\'est pas relancé ; run fini oublié : de nouveau tirable, relancé', async () => {
    const cas: { run: Record<string, unknown>; ignores?: string[]; suite: string; relance: boolean }[] = [
      { run: { id: 'd1', projet: 'alpha', lot: 'L1' }, suite: 'pas tiré de nouveau : dark montre un run en cours de ce lot', relance: false },
      { run: { id: 'd1', projet: 'alpha', lot: 'L1', fini: true }, suite: 'pas tiré de nouveau : dark montre un run fini de ce lot', relance: false },
      { run: { id: 'd1', projet: 'alpha', lot: 'L1', fini: true }, ignores: ['d1'], suite: 'de nouveau tirable', relance: true },
      { run: { id: 'd1', projet: 'alpha', lot: 'L2' }, suite: 'de nouveau tirable', relance: false },
    ];
    for (const [i, c] of cas.entries()) {
      rmSync(join(home, 'moteur'), { recursive: true, force: true });
      const p = tempDir();
      montre(p, []);
      montre(p, [], 'dark');
      writeFileSync(join(p, 'cadence.yaml'), [
        'moteur:', '  parDepot: 1', '  machines:', // L1096 : un run (alpha:L2 sur dark, cas 3) remplit le dépôt ; L1168 : mini en pause passe après dark
        '    - id: mini', '      places: 1', `      lancer: 'echo {machine} {projet}:{lot} >> ${p}/lances.log; ${SSH_COUPE}'`, "      etat: 'cat etat-mini.json'",
        '    - id: dark', '      places: 1', `      lancer: 'echo {machine} {projet}:{lot} >> ${p}/lances.log; exit 1'`, "      etat: 'cat etat-dark.json'", '',
      ].join('\n'));
      await projet(p, 'alpha', ['Lot']);
      await cad(p, T0, 'moteur', 'passe');
      expect(lances(p), `cas ${i}`).toEqual(['mini alpha:L1']);
      ecrireEtat(home, { ...lireEtat(home), runsIgnores: c.ignores ?? [] });
      montre(p, [c.run], 'dark');
      const r = await cad(p, plus(4), 'moteur', 'passe');
      expect(r.out, `cas ${i}`).toContain(`non démarré alpha:L1 sur mini : lancement en échec à 15:10 UTC, aucun run vu depuis (3 min de grâce) — ${c.suite}`);
      // cas 3 : alpha:L2 en cours sur dark tient le dépôt d'alpha, le lot est tirable mais pas tiré à ce passage
      expect(lances(p), `cas ${i}`).toEqual(c.relance ? ['mini alpha:L1', 'dark alpha:L1'] : ['mini alpha:L1']);
    }
  });

  it('S8 (écriture) — confirmé ou retiré, l\'état est écrit aussitôt : un passage coupé ensuite ne journalise pas deux fois le même lancement', async () => {
    /** comme coupe(), avec des sondes qui copient l'état du moteur tel qu'il est sur disque quand le passage les lit (après le suivi des lots) */
    const avecSondes = async (): Promise<string> => {
      const p = tempDir();
      writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [sonde('mini')] }));
      montre(p, []);
      writeFileSync(join(p, 'cadence.yaml'), [
        'lancement:', `  sondes: 'cp ${etatMoteur()} ${vus()}/vu-sondes.json; cat sondes.json'`, '  machines: [mini]',
        'moteur:', '  machines:', '    - id: mini', '      places: 5', `      lancer: '${ALPHA_255}'`, "      etat: 'cat etat-mini.json'", '',
      ].join('\n'));
      for (const n of ['alpha', 'abel']) await projet(p, n, ['Lot']);
      await cad(p, T0, 'moteur', 'passe');
      expect(lireEtat(home).lances.map((l) => [l.projet, l.douteux !== undefined])).toEqual([['abel', false], ['alpha', true]]);
      return p;
    };
    const vuAuxSondes = (): EtatMoteur => lireVu('sondes');
    // confirmé (vu en cours) : sur disque, le lot n'est déjà plus douteux
    const p = await avecSondes();
    montre(p, [{ id: 'run-a', projet: 'alpha', lot: 'L1' }, { id: 'run-ab', projet: 'abel', lot: 'L1' }]);
    await cad(p, plus(2), 'moteur', 'passe');
    expect(vuAuxSondes().lances.map((l) => [l.projet, l.run, l.douteux])).toEqual([['abel', 'run-ab', undefined], ['alpha', 'run-a', undefined]]);
    expect(vuAuxSondes().refus).toEqual({});
    // le passage « coupé » : rejoué depuis l'état vu aux sondes, il ne confirme pas une seconde fois
    writeFileSync(etatMoteur(), JSON.stringify(vuAuxSondes()));
    await cad(p, plus(2), 'moteur', 'passe');
    expect(journalDe('alpha:L1')).toEqual(['douteux', 'lance']);
    // retiré (jamais vu) : sur disque, le lot n'est déjà plus dans les lancements
    rmSync(join(home, 'moteur'), { recursive: true });
    const q = await avecSondes();
    await cad(q, plus(4), 'moteur', 'passe');
    expect(vuAuxSondes().lances.map((l) => l.projet)).toEqual(['abel']);
    expect(journalDe('alpha:L1').slice(0, 2)).toEqual(['douteux', 'pause']);
  });

  it('S9 (mineur) — état de la machine illisible : les lots lancés là pendant la grâce s\'ajoutent au compte de la sonde, jamais oubliés', async () => {
    const p = dossier({
      machines: '[{ id: mini, seuils: { runs: 3 } }]', sonde: { machines: [sonde('mini', { runs: 2 })] }, moteur: moteur({ id: 'mini', etat: 'exit 7', places: 5 }),
    });
    await projet(p, 'proj', ['Lot prêt']);
    ecrireEtat(home, { ...lireEtat(home), lances: [{ projet: 'alpha', lot: 'L9', machine: 'mini', a: T0.toISOString() }, { projet: 'beta', lot: 'L9', machine: 'ailleurs', a: T0.toISOString() }] });
    // pendant la grâce : la cause ET le lot en grâce de cette machine (pas celui d'une autre)
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('mini')).toEqual({ erreur: expect.stringMatching(/^état en échec \(code 7\)/), enGrace: 1 });
    const s = await cad(p, plus(1), 'suivant');
    expect(s.code).toBe(1);
    expect(s.out).toContain('· 3 runs sur 3 — écartée : 3 runs vivants ≥ plafond 3');
    // la grâce passée : la sonde seule, comme avant
    expect(runsVivantsParMachine(p, { env: {}, now: plus(4), home }).get('mini')).toMatchObject({ enGrace: 0 });
    expect((await cad(p, plus(4), 'suivant')).out).toContain('· 2 runs sur 3 — retenue');
    // le jugement (pur) : la sonde + les lots en grâce ; sans compte de sonde, la cause est dite, jamais un compte deviné
    const juge = (runs: number | undefined, enGrace: number) => jugerSondes(
      { machines: [sonde('m', runs === undefined ? {} : { runs })] }, cfg([{ id: 'm', seuils: { runs: 3 } }]),
      { runsMoteur: () => new Map([['m', { erreur: 'état sans réponse en 30 s', enGrace }]]) },
    );
    expect(juge(2, 1).machines[0]!.raisons).toEqual(['3 runs vivants ≥ plafond 3']);
    expect(juge(2, 0).choix).toBe('m');
    expect(juge(1, 1).machines[0]!.runs).toBe(2);
    expect(juge(undefined, 1).machines[0]!.raisons).toEqual(['runs vivants non comptés (plafond 3 ; état sans réponse en 30 s)']);
  });
});
