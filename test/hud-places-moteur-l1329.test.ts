// L1329, C3 (D-143) : la bande dit les places du moteur par machine. Constat du 31-12 à 09 h 35 (fiche du lot) : moteur actif, 7 runs (big-blue 2,
// dark-blue 3, mini-blue 2), places 3/3/2, et la bande disait « 2 sur 5 » de cette seule machine. Le collecteur réel lit ici le relevé du moteur,
// `.cadence/places-releve.tsv`, celui que lit la salle ; la forme de ses lignes : test/salle-affichages-l1297.test.ts (« 1798625483 dark-blue 2 4 possible »).
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { placesDesReleves } from '../src/salle/salle-places.js';
import { tempDir } from './helpers.js';

const mod = async (f: string) => await import(new URL(`../plugins/cadence-hud/hooks/${f}.ts`, import.meta.url).href) as Record<string, unknown>;
type Moteur = { places?: { machine: string; prises: number; places: number; at: number }[]; actif: boolean; runs: unknown[] };
const { COLLECTOR } = await mod('collect') as { COLLECTOR: string };
const { engineOf } = await mod('moteur') as { engineOf: (x: unknown) => Moteur | null };
const { slotsLine } = await mod('format') as { slotsLine: (h: unknown[], cap: number, runs: unknown[], setting: number, e: unknown) => string | null };

const quand = (min: number): string => {
  const d = new Date(Date.now() - min * 60_000), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const LANCES = [['big-blue', 'a:L1'], ['big-blue', 'a:L2'], ['dark-blue', 'b:L3'], ['dark-blue', 'b:L4'], ['dark-blue', 'b:L5'], ['mini-blue', 'c:L6'], ['mini-blue', 'c:L7']];
const RELEVE = '1798704600\tbig-blue\t2\t3\tpossible\n1798704600\tdark-blue\t3\t3\tpossible\n1798704600\tmini-blue\t2\t2\tpossible\n';

function collecte(releve: string | null): Moteur | null {
  const root = tempDir(), parent = join(root, 'dev'), cwd = join(parent, 'proj');
  for (const d of [join(parent, '.cadence'), join(parent, '.cadence-run'), cwd]) mkdirSync(d, { recursive: true });
  writeFileSync(join(parent, '.cadence', 'moteur.log'), LANCES.map(([m, l]) => `${quand(30)} LANCÉ ${m} ${l}\n`).join(''));
  if (releve !== null) writeFileSync(join(parent, '.cadence', 'places-releve.tsv'), releve);
  const env: NodeJS.ProcessEnv = { ...process.env, CADENCE_HOME: join(root, 'home'), CADENCE_HUD_BOUCLE: `sans-boucle-${process.pid}`, CADENCE_HUD_MACHINE: 'Dark-Blue' };
  delete env.CADENCE_HUD_JOURNAL;
  const r = spawnSync('python3', ['-I', '-c', COLLECTOR], { encoding: 'utf8', cwd, env });
  expect(r.status, r.stderr).toBe(0);
  return engineOf((JSON.parse(r.stdout) as { moteur: unknown }).moteur);
}

const H = (s: number) => { const d = new Date(s * 1000); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`; };

it('vécu 31-12 : 7 runs, places 3/3/2 : la bande donne chaque machine, jamais « sur 5 »', () => {
  const m = collecte(RELEVE)!;
  expect(m.places).toEqual([['big-blue', 2, 3], ['dark-blue', 3, 3], ['mini-blue', 2, 2]].map(([machine, prises, places]) => ({ machine, prises, places, at: 1798704600_000 })));
  expect(m.runs).toHaveLength(7);
  const dit = `places du moteur relevées à ${H(1798704600)}, avant ses lancements : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2`;
  expect(slotsLine([], 5, [], 5, { ...m, actif: true })).toBe(dit);
  expect(slotsLine([], 5, [{ id: 'x', repo: '/d/z' }], 5, { ...m, actif: false })).toBe('runs cadence run : 1 · créneaux libres : 4 sur 5'); // le moteur arrêté
});

it('relecture : les prises sont celles que le moteur a notées, pas les runs du journal (vécu 31-12 : « dark-blue 4 sur 3 », le relevé disait 2)', () => {
  const m = collecte(RELEVE.replace('dark-blue\t3\t3', 'dark-blue\t2\t3'))!; // 3 LANCÉ au journal, dont un run fini sans ligne qui le ferme
  expect(slotsLine([], 5, [], 5, { ...m, actif: true })).toContain('dark-blue 2 sur 3');
});

it('le relevé se lit comme la salle : dernière ligne entière de chaque machine, une autre forme ignorée, zéro place gardé ; sans relevé, aucune place', () => {
  const releve = `${RELEVE}1798705000\tdark-blue\t2\t4\tpossible\nabc\tdark-blue\t2\t9\tx\n1798705000\tmini-blue\t0\t0\tarrêt\n1798705100\tbig-blue\t2\t9`;
  const m = collecte(releve)!;
  expect(m.places!.map((p) => [p.machine, p.prises, p.places])).toEqual([['big-blue', 2, 3], ['dark-blue', 2, 4], ['mini-blue', 0, 0]]);
  const d = tempDir();
  mkdirSync(join(d, '.cadence'));
  writeFileSync(join(d, '.cadence', 'places-releve.tsv'), releve);
  const salle = placesDesReleves(d);
  for (const p of m.places!) expect(salle[p.machine], p.machine).toBe(p.places);
  for (const vide of [null, '', 'illisible\n']) expect(collecte(vide)!.places, String(vide)).toBeUndefined();
});

// Relecture (31-12) : un relevé est daté à sa machine. Il précède les lancements du passage (moteur-lots.sh : releve_places, puis la boucle qui lance),
// et la bande nomme des runs plus récents que lui : sous l'heure d'une autre machine, son chiffre passait pour actuel et se contredisait.
const { withMachines } = await mod('ailleurs') as { withMachines: (e: unknown, b: unknown, now: number) => Moteur };
const { engineRunRows } = await mod('format') as { engineRunRows: (e: unknown) => string[] };
const a = (h: number, min: number) => new Date(2026, 11, 31, h, min).getTime();
const place = (machine: string, prises: number, places: number, at: number) => ({ machine, prises, places, at });
const DIT = (heure: string) => `places du moteur relevées à ${heure}, avant ses lancements : `;

it('un run lancé à la main après le relevé de sa machine : ce relevé garde son heure, pas celle d’une autre machine', () => {
  const e = withMachines({ actif: true, runs: [], places: [place('dark-blue', 0, 2, a(9, 30)), place('mini-blue', 2, 2, a(9, 36))] },
    { remote: [{ name: 'dark-blue', readAt: a(9, 34), error: null, runs: [{ id: 'r1', repo: '/dev/cadence', lot: 'L1003', live: true }] }] }, a(9, 36));
  expect(engineRunRows(e)).toEqual(['▶ sur dark-blue : cadence:L1003']);
  expect(slotsLine([], 5, [], 5, e)).toBe(`${DIT('9 h 36')}dark-blue 0 sur 2 (à 9 h 30) · mini-blue 2 sur 2`);
});

it('un run intégré après le relevé de sa machine, que le moteur n’a pas relevée depuis : la prise reste datée de son relevé', () => {
  const r = { machine: 'dark-blue', projet: 'cadence', lot: 'L1294', run: 'r1', at: a(10, 0) };
  const e = withMachines({ actif: true, runs: [r], releves: [r], places: [place('dark-blue', 1, 2, a(10, 0)), place('mini-blue', 0, 2, a(10, 8))] },
    { remote: [{ name: 'dark-blue', error: null, readAt: a(10, 5), runs: [{ id: 'r1', repo: '/dev/cadence', lot: 'L1294', etat: 'integre', live: false }] }] }, a(10, 8));
  expect(e.runs).toEqual([]);
  expect(slotsLine([], 5, [], 5, e)).toBe(`${DIT('10 h 08')}dark-blue 1 sur 2 (à 10 h 00) · mini-blue 0 sur 2`);
});

it('moteur suspendu ou hors fenêtre, plus aucun relevé n’est écrit (moteur-lots.sh sort avant releve_places) : celui d’un autre jour dit son jour', async () => {
  const { engineSlotsLine } = await mod('places-moteur') as { engineSlotsLine: (e: unknown, local: number, held: number, now?: number) => string | null };
  const e = { actif: true, runs: [], places: [place('dark-blue', 1, 2, a(19, 58)), place('mini-blue', 0, 2, a(19, 50))] };
  const lendemain = new Date(2027, 0, 1, 5, 0).getTime();
  expect(engineSlotsLine(e, 0, 0, lendemain)).toBe('places du moteur relevées le 31-12 à 19 h 58, avant ses lancements : dark-blue 1 sur 2 · mini-blue 0 sur 2 (à 19 h 50)');
  expect(engineSlotsLine(e, 0, 0, a(20, 30))).toBe(`${DIT('19 h 58')}dark-blue 1 sur 2 · mini-blue 0 sur 2 (à 19 h 50)`);
});

it('/hud panneau : un run d’ici démarré après le relevé de sa machine ne contredit pas la place vide datée', async () => {
  const c = await mod('cadence') as { parseRunStates: (s: string) => { runs: unknown[] }; buildCadence: (i: unknown) => { places: string | null; enCours: { items: { lot: string }[] } } };
  const { engineSlotsLine } = await mod('places-moteur') as { engineSlotsLine: (e: unknown, local: number, held: number, now?: number) => string | null };
  const at = a(11, 5), e = { actif: true, runs: [], places: [place('dark-blue', 0, 3, a(11, 0)), place('mini-blue', 0, 2, at)] };
  const debut = new Date(a(11, 2)).toISOString();
  const value = c.parseRunStates(JSON.stringify({ runs: [{ id: 'r', repo: '/dev/cadence', lot: 'L1308', live: true, etat: 'en-cours', vu: debut, debut }] }));
  const v = c.buildCadence({ board: { at, fond: null, runs: { ok: true, value } }, slots: { taken: 1, cap: 5, engine: engineSlotsLine(e, 1, 0, at) }, now: at, banc: null, enCours: null });
  expect(v.enCours.items.map((i) => i.lot)).toEqual(['L1308']);
  expect(v.places).toBe(`${DIT('11 h 05')}dark-blue 0 sur 3 (à 11 h 00) · mini-blue 0 sur 2 · runs cadence run : 1`);
});

it('lancés au même passage, juste après le relevé, à la même minute : la ligne dit que les prises sont d’avant ses lancements', () => {
  const m = collecte(RELEVE.replace(/dark-blue\t3\t3/, 'dark-blue\t0\t3'))!; // moteur-lots.sh note 0 sur 3, puis lance b:L3, b:L4, b:L5
  expect(engineRunRows(m)).toContain('▶ sur dark-blue : b:L3 · b:L4 · b:L5');
  expect(slotsLine([], 5, [], 5, { ...m, actif: true })).toMatch(/relevées à [^,]+, avant ses lancements : big-blue 2 sur 3 · dark-blue 0 sur 3 · /);
});
