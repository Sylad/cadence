import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { disponibilite, jugerSondes, machineDePorte, machineLines } from '../src/lead/lancement.js';
import { runsVivantsParMachine } from '../src/lead/runs-distants.js';
import { ecrireEtat, lireEtat } from '../src/lead/moteur-etat.js';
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
const juge1 = (m: ReturnType<typeof sonde>, decl: { seuils?: S; coeurs?: number } = {}, runs?: Map<string, number | string>) =>
  jugerSondes({ machines: [m] }, cfg([{ id: m.id, ...decl }]), runs ? { runsMoteur: () => runs } : {});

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
    jugerSondes({ machines: [sonde('a'), sonde('b')] }, cfg([{ id: 'a' }, { id: 'b' }]), { runsMoteur: lu });
    expect(lu).not.toHaveBeenCalled();
    jugerSondes({ machines: [sonde('a'), sonde('b')] }, cfg([{ id: 'a', seuils: { runs: 2 } }, { id: 'b', seuils: { runs: 2 } }]), { runsMoteur: lu });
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
    expect(c.get('m1')).toBe(2);
    expect(c.get('m2')).toMatch(/^état en échec \(code 7\)/);
  });

  it('C11 — etat: registre : les runs vivants du registre local (un run mort ne compte pas)', () => {
    const p = dossier({ machines: '[ici]', sonde: { machines: [] }, moteur: moteur({ id: 'ici', etat: 'registre' }) });
    const d = tempDir();
    writeRun(home, d, 'r1', { lot: 'L1' });
    writeRun(home, d, 'r2', { lot: 'L2' });
    writeRun(home, d, 'r3', { lot: 'L3', pid: dead() });
    expect(runsVivantsParMachine(p, { env: {}, now: T0, home }).get('ici')).toBe(2);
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
    expect(pendant.get('m1')).toBe(2);
    expect(pendant.get('ici')).toBe(1);
    const apres = runsVivantsParMachine(p, { env: {}, now: plus(4), home });
    expect(apres.get('m1')).toBe(1);
    expect(apres.get('ici')).toBe(0);
  });

  it('C13 — un lot lancé que sa machine montre déjà (par l\'id de son run) n\'est pas compté deux fois', () => {
    const p = dossier({ machines: '[m1]', sonde: { machines: [] }, moteur: moteur({ id: 'm1', etat: 'cat etat-m1.json' }) });
    writeFileSync(join(p, 'etat-m1.json'), JSON.stringify({ runs: [{ id: 'run-5', projet: 'alpha', lot: 'L5' }] }));
    const e = lireEtat(home);
    e.lances.push({ projet: 'alpha', lot: 'L5', machine: 'm1', a: T0.toISOString(), run: 'run-5' });
    ecrireEtat(home, e);
    expect(runsVivantsParMachine(p, { env: {}, now: plus(1), home }).get('m1')).toBe(1);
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
