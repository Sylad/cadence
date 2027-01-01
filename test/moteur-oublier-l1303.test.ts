import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { retenuParLeMoteur } from '../src/lead/hors-moteur.js';
import { ecrireEtat, lireEtat } from '../src/lead/moteur-etat.js';
import { Plan } from '../src/plan/plan.js';
import { dead, reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1303, ticket #105 (gh issue view 105) : dossier du lead dont les projets sont un dossier plus bas (`parent/project`), un run fini sans commit, le lot
// remis à faire, puis `cadence moteur oublier project:L12` tapé au lieu de `parent/project:L12` : code 0, « rien à oublier », et le lot resté 26 h 41 hors
// de la file sans que rien le dise. Les noms et le n° du lot sont ceux du ticket ; chaque commande conseillée est jouée telle qu'elle est écrite.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-28T16:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-28', HOME: home, CADENCE_HOME: home }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
/** Joue la commande conseillée par un message, telle quelle (« cadence … » ou « raf … »), depuis `dir`. */
const taper = (dir: string, now: Date, commande: string) => cad(dir, now, ...commande.split(' ').slice(1));

/** Le dossier du lead : une machine `dark` ; les projets (chemin → n° du premier lot, titres) sous `parent`. */
async function lead(projets: Record<string, { de?: number; lots: { title: string; repos?: string[]; note?: string }[] }>, places = 1): Promise<string> {
  const p = tempDir();
  writeFileSync(join(p, 'etat-dark.json'), '[]');
  writeFileSync(join(p, 'cadence.yaml'), ['depth: 2', 'moteur:', '  parDepot: 9', '  machines:', '    - id: dark', `      places: ${places}`,
    `      lancer: 'echo {projet}:{lot} >> ${p}/lances.log; ! grep -qx {projet}:{lot} ${p}/refus.txt'`, "      etat: 'cat etat-dark.json'", ''].join('\n'));
  writeFileSync(join(p, 'refus.txt'), '');
  for (const [nom, { de = 12, lots }] of Object.entries(projets)) {
    const dir = join(p, nom);
    mkdirSync(dir, { recursive: true });
    await cad(dir, T0, 'init', '--project', nom.split('/').at(-1)!, '--no-hook');
    const f = join(dir, '.cadence/raf.yaml');
    const plan = Plan.load(f);
    for (const l of lots) {
      const id = plan.add(l.title, '2026-12-28', { estimate: 1 });
      if (l.note) plan.note(id, l.note, '2026-12-28');
      if (l.repos) plan.setRepos(id, l.repos.map((path) => ({ path })));
    }
    plan.save();
    // les lots portent le n° du ticket : L1 devient L12, L2 devient L13…
    writeFileSync(f, readFileSync(f, 'utf8').replace(/\bid: L(\d+)/g, (_, n: string) => `id: L${Number(n) + de - 1}`));
    execFileSync('sh', ['-c', 'git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm init --no-verify'], { cwd: dir });
  }
  return p;
}
const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);
const machine = (p: string, runs: object[]): void => writeFileSync(join(p, 'etat-dark.json'), JSON.stringify(runs));

/** Le vécu : le moteur a lancé parent/project:L12, son run est fini sans commit. */
async function runFini(projets: Parameters<typeof lead>[0] = { 'parent/project': { lots: [{ title: 'Lot douze' }] } }): Promise<string> {
  const p = await lead(projets);
  await cad(p, T0, 'moteur', 'passe');
  expect(lances(p)).toEqual(['parent/project:L12']);
  machine(p, [{ id: 'r1', projet: 'parent/project', lot: 'L12', fini: true }]);
  expect((await cad(p, plus(5), 'moteur', 'passe')).out).toContain('FINI parent/project:L12 sur dark (run r1)');
  return p;
}

describe('L1303 critères 1 et 2 — cadence moteur oublier', () => {
  it('la clé du ticket, project:L12 pour parent/project:L12 : prise, nommée en entier, et le lot repart', async () => {
    const p = await runFini();
    const r = await cad(p, plus(6), 'moteur', 'oublier', 'project:L12');
    expect(r).toEqual({ code: 0, out: 'parent/project:L12 oublié : le moteur peut le tirer de nouveau', err: '' });
    await cad(p, plus(7), 'moteur', 'passe');
    expect(lances(p)).toEqual(['parent/project:L12', 'parent/project:L12']);
  });

  it('aucune clé : code 2, rien d\'oublié, et la liste ; la commande listée marche telle quelle', async () => {
    const p = await runFini();
    const avant = lireEtat(home);
    const r = await cad(p, plus(6), 'moteur', 'oublier', 'projet:L12');
    expect(r.code).toBe(2);
    expect(r.err).toBe('raf: moteur oublier : projet:L12 inconnu du moteur, rien n\'est fait ; clés possibles :\n  cadence moteur oublier parent/project:L12');
    expect(r.out + r.err).not.toContain('rien à oublier');
    expect(lireEtat(home)).toEqual(avant);
    expect((await taper(join(p, 'parent/project'), plus(6), r.err.split('\n')[1]!.trim())).out).toContain('parent/project:L12 oublié');
    // déjà oublié : plus rien à oublier, dit en échec
    const deux = await cad(p, plus(6), 'moteur', 'oublier', 'parent/project:L12');
    expect(deux.code).toBe(0); // la machine montre encore son run fini : le geste reste utile tant qu'un passage ne l'a pas consommé
    machine(p, []);
    const trois = await cad(p, plus(6), 'moteur', 'oublier', 'parent/project:L12');
    expect(trois.code).toBe(2);
    expect(trois.err).toContain('aucun lot connu du moteur, rien n\'est fait');
  });

  it('un bout de nom ne suffit pas : ject:L12 et :L12 ne sont pas project:L12', async () => {
    const p = await runFini();
    for (const cle of ['ject:L12', ':L12', 'project:L1', 'project:L2']) {
      const r = await cad(p, plus(6), 'moteur', 'oublier', cle);
      expect([cle, r.code]).toEqual([cle, 2]);
      expect(r.err).toContain('  cadence moteur oublier parent/project:L12');
    }
    expect(lireEtat(home).lances).toHaveLength(1);
  });

  it('plusieurs clés : code 2 et les deux listées ; la clé entière, même si une autre finit comme elle, est prise', async () => {
    const p = await lead({ 'a/project': { lots: [{ title: 'A' }] }, 'b/project': { lots: [{ title: 'B' }] }, project: { lots: [{ title: 'P' }] } }, 3);
    await cad(p, T0, 'moteur', 'passe');
    // le lead a trois projets de même nom à des niveaux différents : l'état connaît les trois
    const lance = (projet: string) => ({ projet, lot: 'L12', machine: 'dark', a: T0.toISOString(), fini: plus(5).toISOString() });
    ecrireEtat(home, { ...lireEtat(home), lances: [lance('a/project'), lance('b/project')] });
    const r = await cad(p, plus(6), 'moteur', 'oublier', 'project:L12');
    expect(r.code).toBe(2);
    expect(r.err).toBe('raf: moteur oublier : project:L12 désigne 2 lots, rien n\'est fait ; taper la clé entière :\n'
      + '  cadence moteur oublier a/project:L12\n  cadence moteur oublier b/project:L12');
    ecrireEtat(home, { ...lireEtat(home), lances: [lance('a/project'), lance('project')] });
    expect((await cad(p, plus(6), 'moteur', 'oublier', 'project:L12')).out).toContain('project:L12 oublié');
    expect(lireEtat(home).lances.map((l) => l.projet)).toEqual(['a/project']);
  });

  it('un run fini que le moteur n\'a pas lancé : sa clé, courte ou entière, est connue par sa machine', async () => {
    const p = await lead({ 'parent/project': { lots: [{ title: 'Lot douze' }] } });
    machine(p, [{ id: 'main-1', projet: 'parent/project', lot: 'L12', fini: true }]);
    await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    expect((await cad(p, plus(1), 'moteur', 'oublier', 'project:L12')).out).toContain('parent/project:L12 oublié');
    await cad(p, plus(2), 'moteur', 'passe');
    expect(lances(p)).toEqual(['parent/project:L12']);
  });

  it('une des deux clés n\'est connue que par sa machine : la clé courte reste ambiguë, code 2 et les deux listées', async () => {
    const p = await runFini({ 'parent/project': { lots: [{ title: 'Lot douze' }] }, 'autre/project': { lots: [] } });
    machine(p, [{ id: 'r1', projet: 'parent/project', lot: 'L12', fini: true }, { id: 'r2', projet: 'autre/project', lot: 'L12', fini: true }]);
    const r = await cad(p, plus(6), 'moteur', 'oublier', 'project:L12');
    expect(r.code).toBe(2);
    expect(r.err).toContain('désigne 2 lots');
    for (const k of ['autre', 'parent']) expect(r.err).toContain(`  cadence moteur oublier ${k}/project:L12`);
    expect(lireEtat(home).oublies).toEqual([]);
  });

  it('`moteur lu` d\'un lot qui court encore : connu du moteur, aucun FINI à marquer', async () => {
    const p = await lead({ 'parent/project': { lots: [{ title: 'Lot douze' }] } });
    await cad(p, T0, 'moteur', 'passe');
    expect(await cad(p, plus(1), 'moteur', 'lu', 'project:L12')).toEqual({ code: 0, out: 'parent/project:L12 : aucun FINI non lu', err: '' });
  });

  it('refusé deux fois : la clé courte l\'oublie aussi ; `moteur lu` prend la clé courte et refuse une clé inconnue', async () => {
    const p = await lead({ 'parent/project': { lots: [{ title: 'Lot douze' }] } });
    writeFileSync(join(p, 'refus.txt'), 'parent/project:L12\n');
    for (const m of [0, 1, 2]) await cad(p, plus(m), 'moteur', 'passe');
    expect(lireEtat(home).refus).toEqual({ 'parent/project:L12': 2 });
    expect((await cad(p, plus(3), 'moteur', 'oublier', 'project:L12')).out).toContain('parent/project:L12 oublié');
    expect(lireEtat(home)).toMatchObject({ refus: {}, questions: [], ecartes: {} });
    const q = await runFini2(p);
    expect((await cad(q, plus(20), 'moteur', 'lu', 'project:L13')).code).toBe(2);
    expect((await cad(q, plus(20), 'moteur', 'lu', 'project:L12')).out).toBe('1 FINI marqué lu (parent/project:L12)');
    expect(await cad(q, plus(20), 'moteur', 'lu', 'parent/project:L12')).toMatchObject({ code: 0, out: 'parent/project:L12 : aucun FINI non lu' });
  });
});

// Revue de la fournée L1303 (31-12) : une clé `projet:lot` n'a de sens que depuis le dossier où le moteur passe.
describe('revue L1303 — app et parent/app : jamais l\'un pour l\'autre', () => {
  const DEUX = { app: { lots: [{ title: 'Lot douze' }] }, 'parent/app': { lots: [{ title: 'Lot douze' }] } };
  const lance = (projet: string, plus_: object = {}) => ({ projet, lot: 'L12', machine: 'dark', a: T0.toISOString(), fini: T0.toISOString(), ...plus_ });
  /** Démarre puis remet L12 en attente dans ce projet ; rend ce que dit `raf todo`. */
  const remettre = async (p: string, projet: string): Promise<string> => {
    await cad(join(p, projet), plus(6), 'start', 'L12');
    return (await cad(join(p, projet), plus(6), 'todo', 'L12')).out;
  };

  it('raf todo : le refus d\'app n\'est pas celui de parent/app, chacun a sa commande', async () => {
    const p = await lead(DEUX);
    ecrireEtat(home, { ...lireEtat(home), refus: { 'app:L12': 2 } });
    expect(await remettre(p, 'parent/app')).toBe('L12 → todo');
    expect(conseil(await remettre(p, 'app'))).toBe('cadence moteur oublier app:L12');
    ecrireEtat(home, { ...lireEtat(home), refus: { 'app:L12': 2, 'parent/app:L12': 2 } });
    const dit = conseil(await remettre(p, 'parent/app'));
    expect(dit).toBe('cadence moteur oublier parent/app:L12');
    await taper(p, plus(7), dit);
    expect(lireEtat(home).refus).toEqual({ 'app:L12': 2 });
  });

  it('un vieux lancement d\'app, sans dépôt noté, ne passe pas devant le refus de parent/app', async () => {
    const p = await lead(DEUX);
    ecrireEtat(home, { ...lireEtat(home), lances: [lance('app')], refus: { 'parent/app:L12': 2 } });
    const dit = conseil(await remettre(p, 'parent/app'));
    expect(dit).toBe('cadence moteur oublier parent/app:L12');
    await taper(p, plus(7), dit);
    expect(lireEtat(home)).toMatchObject({ lances: [lance('app')], refus: {} });
  });

  it('ni clé moteur: au-dessus du dépôt ni passage noté : aucun conseil tiré d\'un nom', async () => {
    const p = await lead(DEUX);
    writeFileSync(join(p, 'cadence.yaml'), 'depth: 2\n');
    ecrireEtat(home, { ...lireEtat(home), refus: { 'app:L12': 2 } });
    expect(await remettre(p, 'parent/app')).toBe('L12 → todo');
  });

  it('cadence suivant parti de parent/ : rien d\'app n\'est prêté à parent/app ; ce qui est à lui est dit avec sa clé', async () => {
    const p = await lead(DEUX);
    const sous = join(p, 'parent');
    const tous = async (): Promise<string> => (await cad(sous, plus(6), 'suivant', '--tous', '--project', 'app')).out;
    ecrireEtat(home, { ...lireEtat(home), lances: [lance('app', { depot: join(p, 'app'), integration: { a: T0.toISOString(), sha: 'aabbccdde' } })] });
    expect(await tous()).not.toContain('le moteur ne tirera pas');
    ecrireEtat(home, { ...lireEtat(home), lances: [], refus: { 'parent/app:L12': 2 } });
    expect(await tous()).toContain('le moteur ne tirera pas app:L12 : lancement refusé 2 fois — cadence moteur oublier parent/app:L12 pour le reprendre');
    const ecartes = { 'app:L12': { a: T0.toISOString(), cause: 'celle d\'app' }, 'parent/app:L12': { a: T0.toISOString(), cause: 'la sienne' } };
    ecrireEtat(home, { ...lireEtat(home), refus: {}, ecartes });
    expect(await tous()).toContain('le moteur ne tirera pas app:L12 : écarté au passage du 2026-12-28 16:00 UTC : la sienne');
  });

  it('pendant la correction r2, le run r1 fini que la machine montre encore ne conseille rien d\'oublier', async () => {
    const p = await runFini();
    const [r1] = lireEtat(home).lances;
    ecrireEtat(home, { ...lireEtat(home), lances: [{ ...r1!, run: 'r1' }, { projet: r1!.projet, lot: 'L12', machine: 'dark', a: plus(10).toISOString(), run: 'r2', corrige: 1, depot: r1!.depot! }] });
    const fini = { id: 'r1', projet: 'parent/project', lot: 'L12', fini: true };
    machine(p, [fini, { id: 'r2', projet: 'parent/project', lot: 'L12' }]);
    expect((await cad(p, plus(60), 'suivant')).out).not.toContain('moteur oublier');
    rmSync(join(p, 'etat-dark.json')); // la sonde tombe : ce qu'on ne sait plus est dit, toujours sans conseil
    const illisible = (await cad(p, plus(61), 'suivant')).out;
    expect(illisible).toContain('le moteur ne tirera pas parent/project:L12 : ');
    expect(illisible).toContain('machine illisible');
    expect(illisible).not.toContain('moteur oublier');
    machine(p, [fini, { id: 'r2', projet: 'parent/project', lot: 'L12', fini: true }]);
    expect((await cad(p, plus(62), 'suivant')).out).toContain('cadence moteur oublier parent/project:L12');
  });

  it('moteur lu suit la règle d\'oublier : une clé que désigne aussi une machine est ambiguë, rien n\'est marqué', async () => {
    const p = await lead({ 'a/app': { lots: [{ title: 'A' }] } });
    ecrireEtat(home, { ...lireEtat(home), lances: [lance('a/app')] });
    machine(p, [{ id: 'r2', projet: 'b/app', lot: 'L12', fini: true }]);
    const r = await cad(p, plus(6), 'moteur', 'lu', 'app:L12');
    expect(r.code).toBe(2);
    expect(r.err).toContain('désigne 2 lots');
    expect(lireEtat(home).lances[0]!.lu).toBeUndefined();
    expect((await cad(p, plus(6), 'moteur', 'lu', 'b/app:L12')).out).toBe('b/app:L12 : aucun FINI non lu');
    expect((await cad(p, plus(6), 'moteur', 'lu', 'a/app:L12')).out).toBe('1 FINI marqué lu');
  });

  it('moteur passe sur un sous-dossier : les noms partent de là, raf todo donne la clé qu\'oublier connaît', async () => {
    const p = await lead({ 'sous/project': { lots: [{ title: 'Lot douze' }] } });
    writeFileSync(join(p, 'refus.txt'), 'project:L12\n');
    for (const m of [0, 1]) await cad(p, plus(m), 'moteur', 'passe', 'sous');
    expect(lireEtat(home).refus).toEqual({ 'project:L12': 2 });
    expect(conseil(await remettre(p, 'sous/project'))).toBe('cadence moteur oublier project:L12');
  });

  it('le dossier du lead est lui-même le projet : la clé est son nom', async () => {
    const p = await lead({});
    ecrireEtat(home, { ...lireEtat(home), refus: { [`${basename(p)}:L12`]: 2 } });
    expect(retenuParLeMoteur(home, p, 'L12')).toContain(`cadence moteur oublier ${basename(p)}:L12`);
  });

  /** Ce que `suivant` dit à parent/app, de la racine (texte, --tous, JSON) et de parent/, où il se nomme app. */
  const ditAParentApp = async (p: string): Promise<string> => {
    const json = JSON.parse((await cad(p, plus(6), 'suivant', '--json')).out) as { horsMoteur?: { project: string; reason: string }[] };
    return [
      (await cad(p, plus(6), 'suivant', '--tous', '--project', 'parent/app')).out,
      (await cad(join(p, 'parent'), plus(6), 'suivant', '--tous', '--project', 'app')).out,
      ...(json.horsMoteur ?? []).filter((x) => x.project === 'parent/app').map((x) => `le moteur ne tirera pas parent/app : ${x.reason}`),
    ].join('\n');
  };

  it.each([
    ['intégré', { integration: { a: T0.toISOString(), sha: 'aabbccdde' } }, 'run fini et intégré (aabbccdde)'],
    ['à intégrer', {}, 'run fini, à intégrer'],
  ])('moteur passe parent après le lancement d\'app (%s) : rien de lui n\'est prêté à parent/app, et app le retrouve', async (_, fin, sien) => {
    const p = await lead(DEUX);
    machine(p, [{ id: 'r1', projet: 'app', lot: 'L12', fini: true }]);
    ecrireEtat(home, { ...lireEtat(home), dossier: p, lances: [lance('app', { depot: join(p, 'app'), run: 'r1', ...fin })] });
    expect(await ditAParentApp(p)).not.toContain('le moteur ne tirera pas');
    await cad(p, plus(6), 'moteur', 'passe', 'parent');
    expect(await ditAParentApp(p)).not.toContain('le moteur ne tirera pas');
    machine(p, []); // la machine ne montre plus le run : l'état seul le retient
    expect(await ditAParentApp(p)).not.toContain('le moteur ne tirera pas');
    expect(await remettre(p, 'parent/app')).toBe('L12 → todo');
    await cad(p, plus(7), 'moteur', 'passe');
    expect((await cad(p, plus(8), 'suivant')).out).toContain(`le moteur ne tirera pas app:L12 : lancé sur dark le 2026-12-28 16:00 UTC, ${sien} — cadence moteur oublier app:L12`);
  });

  it('moteur passe parent : le refus d\'app reste le sien, sous son chemin depuis parent/, et reprend son nom au passage suivant', async () => {
    const p = await lead(DEUX);
    writeFileSync(join(p, 'refus.txt'), 'app:L12\n'); // de parent/, parent/app se nomme app : son lancement est refusé une fois
    ecrireEtat(home, { ...lireEtat(home), dossier: p, refus: { 'app:L12': 2 }, questions: ['refus:app:L12'] });
    await cad(p, plus(1), 'moteur', 'passe', 'parent');
    expect(lireEtat(home).refus).toEqual({ '../app:L12': 2, 'app:L12': 1 });
    expect(await ditAParentApp(p)).not.toContain('refusé');
    expect(await remettre(p, 'parent/app')).toBe('L12 → todo');
    expect(conseil(await remettre(p, 'app'))).toBe('cadence moteur oublier ../app:L12');
    const retour = (await cad(p, plus(10), 'moteur', 'passe')).out;
    expect(lireEtat(home).refus).toEqual({ 'app:L12': 2, 'parent/app:L12': 1 });
    expect(retour).not.toContain('app:L12 : lancement refusé 2 fois : lot sauté'); // déjà signalé avant le changement de dossier
    expect(conseil(await remettre(p, 'app'))).toBe('cadence moteur oublier app:L12');
  });

  it('un lot écarté par un passage n\'est pas prêté à son homonyme par le suivant, parti d\'un autre dossier', async () => {
    const p = await lead(DEUX);
    machine(p, [{ id: 'x', projet: 'zzz', lot: 'L1' }]); // machine pleine : le passage ne juge aucun lot
    ecrireEtat(home, { ...lireEtat(home), dossier: p, ecartes: { 'app:L12': { a: T0.toISOString(), cause: 'celle d\'app' } } });
    await cad(p, plus(1), 'moteur', 'passe', 'parent');
    expect(await ditAParentApp(p)).not.toContain('celle d\'app');
  });

  it('d\'un dossier à l\'autre et retour : les mêmes clés, même quand le dossier est le projet ; sans dossier noté, rien n\'est renommé', async () => {
    const p = await lead(DEUX);
    const refus = { 'app:L12': 2, 'parent/app:L12': 2 };
    ecrireEtat(home, { ...lireEtat(home), refus }); // état d'avant : aucun dossier noté
    await cad(p, plus(1), 'moteur', 'passe');
    expect(lireEtat(home).refus).toEqual(refus);
    await cad(p, plus(2), 'moteur', 'passe', 'app');
    expect(lireEtat(home).refus).toEqual({ 'app:L12': 2, '../parent/app:L12': 2 });
    await cad(p, plus(3), 'moteur', 'passe');
    expect(lireEtat(home).refus).toEqual(refus);
  });
});

// Relecture de la correction (31-12) : « tant qu'un run du lot tourne, suivant ne conseille rien » vaut pour tout run, pas pour la seule correction.
describe('revue L1303 — un run du lot tourne, lancé à la main : suivant ne conseille rien à oublier', () => {
  const FINI = { id: 'r1', projet: 'parent/project', lot: 'L12', fini: true };
  const A_LA_MAIN = { id: 'r2', projet: 'parent/project', lot: 'L12' };
  /** `suivant`, `suivant --tous` et la forme JSON : ce que chacun dit des lots que le moteur ne tirera pas. */
  const dits = async (p: string, min: number): Promise<string[]> => [
    (await cad(p, plus(min), 'suivant')).out, (await cad(p, plus(min), 'suivant', '--tous')).out,
    ((JSON.parse((await cad(p, plus(min), 'suivant', '--json')).out).horsMoteur ?? []) as { reason: string }[]).map((x) => x.reason).join('\n'),
  ];

  it('r1 lancé par le moteur est fini, r2 tourne sur dark : le lot n\'est pas nommé ; r2 fini, il l\'est de nouveau', async () => {
    const p = await runFini();
    machine(p, [FINI, A_LA_MAIN]);
    for (const d of await dits(p, 6)) expect(d).not.toMatch(/moteur oublier|ne tirera pas/);
    machine(p, [FINI, { ...A_LA_MAIN, fini: true }]);
    for (const d of await dits(p, 7)) expect(d).toContain('cadence moteur oublier parent/project:L12');
  });

  it('dark devient illisible pendant r2 : dit incertain, toujours sans conseil', async () => {
    const p = await runFini();
    machine(p, [FINI, A_LA_MAIN]);
    await cad(p, plus(6), 'suivant');
    rmSync(join(p, 'etat-dark.json'));
    for (const d of await dits(p, 7)) {
      expect(d).toContain('machine illisible');
      expect(d).not.toContain('moteur oublier');
    }
  });

  it('le lot intégré, ou refusé deux fois : même silence tant que r2 tourne', async () => {
    const p = await runFini();
    const [r1] = lireEtat(home).lances;
    machine(p, [FINI, A_LA_MAIN]);
    ecrireEtat(home, { ...lireEtat(home), lances: [{ ...r1!, integration: { a: T0.toISOString(), sha: 'aabbccdde' } }] });
    for (const d of await dits(p, 6)) expect(d).not.toMatch(/moteur oublier|ne tirera pas/);
    ecrireEtat(home, { ...lireEtat(home), lances: [], refus: { 'parent/project:L12': 2 } });
    for (const d of await dits(p, 7)) expect(d).not.toMatch(/moteur oublier|ne tirera pas/);
  });

  it('r2 lancé à la main sur cette machine (registre local), en session ou en attente du quota : même silence ; mort, le conseil revient', async () => {
    const p = await runFini();
    machine(p, [FINI]);
    const depot = join(p, 'parent/project');
    for (const etat of [{}, { etat: 'quota', quota: { reprise: plus(120).toISOString() } }]) {
      writeRun(home, p, 'r2', { lot: 'L12', repo: depot });
      writeFileSync(join(p, 'proj-r2.json'), JSON.stringify({ id: 'r2', repo: depot, lot: 'L12', etat: 'en-cours', ...etat }));
      for (const d of await dits(p, 6)) expect(d).not.toMatch(/moteur oublier|ne tirera pas/);
    }
    // lancé d'un worktree ou d'un clone : son état nomme le dépôt principal
    writeRun(home, p, 'r2', { lot: 'L12', repo: join(p, '.bb-project-L12'), depot });
    for (const d of await dits(p, 6)) expect(d).not.toMatch(/moteur oublier|ne tirera pas/);
    // un run d'un autre lot du dépôt, ou du même n° dans un autre dépôt, ne dit rien de L12
    for (const autre of [{ lot: 'L99', repo: depot }, { lot: 'L12', repo: join(p, 'ailleurs') }]) {
      writeRun(home, p, 'r2', autre);
      for (const d of await dits(p, 7)) expect(d).toContain('cadence moteur oublier parent/project:L12');
    }
    writeRun(home, p, 'r2', { lot: 'L12', repo: depot, pid: dead() });
    for (const d of await dits(p, 8)) expect(d).toContain('cadence moteur oublier parent/project:L12');
  });
});

/** Le même dossier, lancement accepté cette fois, run fini. */
async function runFini2(p: string): Promise<string> {
  writeFileSync(join(p, 'refus.txt'), '');
  await cad(p, plus(10), 'moteur', 'passe');
  machine(p, [{ id: 'r9', projet: 'parent/project', lot: 'L12', fini: true }]);
  await cad(p, plus(15), 'moteur', 'passe');
  return p;
}

const conseil = (texte: string): string => /cadence moteur oublier \S+/.exec(texte)![0];

describe('L1303 critère 3 — raf todo sur un lot que le moteur a lancé', () => {
  it('le lot du ticket : la commande est imprimée ; tapée depuis le projet, elle rend le lot au moteur', async () => {
    const p = await runFini();
    const dir = join(p, 'parent/project');
    await cad(dir, plus(6), 'start', 'L12');
    const r = await cad(dir, plus(6), 'todo', 'L12');
    expect(r.out).toContain('L12 → todo');
    expect(r.out).toContain('L12 : le moteur l\'a lancé sur dark le 2026-12-28 16:00 UTC et ne le tirera plus — à taper pour qu\'il le reprenne : cadence moteur oublier parent/project:L12');
    await cad(p, plus(7), 'moteur', 'passe');
    expect(lances(p)).toHaveLength(1); // sans le geste, le lot reste dehors
    expect((await taper(dir, plus(8), conseil(r.out))).code).toBe(0);
    await cad(p, plus(9), 'moteur', 'passe');
    expect(lances(p)).toEqual(['parent/project:L12', 'parent/project:L12']);
    // relancé, son run tourne : la commande est dite, mais pour après
    machine(p, [{ id: 'r1', projet: 'parent/project', lot: 'L12', fini: true }, { id: 'r2', projet: 'parent/project', lot: 'L12' }]);
    await cad(p, plus(10), 'moteur', 'passe');
    const enCours = await cad(dir, plus(10), 'todo', 'L12');
    expect(enCours.out).toContain('son run n\'est pas vu fini — une fois ce run arrêté, à taper : cadence moteur oublier parent/project:L12');
  });

  it('déjà todo au plan : le refus reste, la commande est dite ; refusé deux fois : dite aussi ; jamais lancé, ou lancé dans un autre dépôt : rien', async () => {
    const p = await runFini({ 'parent/project': { lots: [{ title: 'Lot douze' }, { title: 'Lot treize' }] }, 'zoo/project': { lots: [{ title: 'Autre' }] } });
    const dir = join(p, 'parent/project');
    const r = await cad(dir, plus(6), 'todo', 'L12');
    expect(r.code).toBe(2);
    expect(r.err).toContain('L12 est déjà todo');
    expect(conseil(r.out)).toBe('cadence moteur oublier parent/project:L12');
    for (const [d, lot] of [['parent/project', 'L13'], ['zoo/project', 'L12']] as const) {
      ecrireEtat(home, { ...lireEtat(home), lances: lireEtat(home).lances.filter((l) => l.projet === 'parent/project' && l.lot === 'L12') });
      await cad(join(p, d), plus(6), 'start', lot);
      expect((await cad(join(p, d), plus(6), 'todo', lot)).out).toBe(`${lot} → todo`);
    }
    ecrireEtat(home, { ...lireEtat(home), lances: [], refus: { 'parent/project:L12': 2 } });
    await cad(dir, plus(6), 'start', 'L12');
    expect((await cad(dir, plus(6), 'todo', 'L12')).out).toContain('lancement refusé 2 fois, le moteur ne le tirera plus — à taper pour qu\'il le reprenne : cadence moteur oublier parent/project:L12');
  });
});

describe('L1303 critère 4 — cadence suivant nomme les lots prêts que le moteur ne tirera pas', () => {
  it('le lot du ticket est nommé avec sa raison, en texte, en JSON et avec --tous ; oublié, il ne l\'est plus', async () => {
    const p = await runFini();
    const ligne = '  le moteur ne tirera pas parent/project:L12 : lancé sur dark le 2026-12-28 16:00 UTC, run fini, à intégrer — cadence moteur oublier parent/project:L12 pour le reprendre';
    const r = await cad(p, plus(6), 'suivant');
    expect(r.out).toContain(ligne);
    expect((await cad(p, plus(6), 'suivant', '--tous')).out).toContain(ligne);
    const j = JSON.parse((await cad(p, plus(6), 'suivant', '--json')).out);
    expect(j.horsMoteur).toMatchObject([{ project: 'parent/project', lot: 'L12' }]);
    await taper(p, plus(7), conseil(r.out));
    await cad(p, plus(7), 'moteur', 'passe');
    expect((await cad(p, plus(8), 'suivant')).out).not.toContain('le moteur ne tirera pas');
  });

  it('chaque raison : refusé deux fois, banc, autre dépôt, exclu par le projet, affinité, intégré ; un lot tirable, en cours ou d\'un dossier sans clé moteur: n\'y est pas', async () => {
    const p = await lead({
      'g/un': { lots: [{ title: 'Refusé' }, { title: 'Banc : bras Fable' }, { title: 'Ailleurs', repos: ['../x'] }, { title: 'Exclu', note: 'non tirable (28-12) : lancé par le lead' }, { title: 'Tirable' }, { title: 'Intégré' }, { title: 'Tourne' }] },
      'g/deux': { lots: [{ title: 'Sans machine' }] },
    });
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace('  machines:', '  affinite: { g/deux: [mini] }\n  machines:') + "    - id: mini\n      lancer: 'true'\n      etat: 'echo []'\n");
    ecrireEtat(home, { ...lireEtat(home), refus: { 'g/un:L12': 2 }, lances: [
      { projet: 'g/un', lot: 'L17', machine: 'dark', a: T0.toISOString(), fini: T0.toISOString(), integration: { a: T0.toISOString(), sha: '68edc39e7aa' } },
      { projet: 'g/un', lot: 'L18', machine: 'dark', a: T0.toISOString() },
    ] });
    const dit = async (): Promise<Record<string, string>> => Object.fromEntries(((JSON.parse((await cad(p, plus(1), 'suivant', '--json')).out).horsMoteur ?? []) as { project: string; lot: string; reason: string }[])
      .map((x) => [`${x.project}:${x.lot}`, x.reason]));
    expect(await dit()).toEqual({
      'g/un:L12': 'lancement refusé 2 fois — cadence moteur oublier g/un:L12 pour le reprendre',
      'g/un:L13': 'lot de banc : lancé par le lead sur la machine du banc',
      'g/un:L14': 'travail dans un autre dépôt (repos:) : se lance depuis ce dépôt-là',
      'g/un:L15': 'écarté par le tirage du projet : marqué « non tirable »',
      'g/un:L17': 'lancé sur dark le 2026-12-28 16:00 UTC, run fini et intégré (68edc39e7) — cadence moteur oublier g/un:L17 pour le reprendre',
    });
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace(/ {4}- id: mini[^]*$/, '').replace('[mini]', '[dark]'));
    expect(Object.keys(await dit())).not.toContain('g/deux:L12');
    writeFileSync(join(p, 'cadence.yaml'), 'depth: 2\npriority: [un]\n');
    expect(await dit()).toEqual({});
  });

  it('un run fini lancé par d\'autres : nommé ; avec un id, le geste est dit et marche ; sans id, le message ne promet rien', async () => {
    const p = await lead({ 'parent/project': { lots: [{ title: 'Lot douze' }] } });
    machine(p, [{ projet: 'parent/project', lot: 'L12', fini: true }]);
    const sans = (await cad(p, T0, 'suivant')).out;
    expect(sans).toContain('le moteur ne tirera pas parent/project:L12 : run L12 fini sur dark, à récupérer et intégrer (run sans id : il retient le lot tant que sa machine le montre)');
    machine(p, [{ id: 'main-1', projet: 'parent/project', lot: 'L12', fini: true }]);
    const avec = (await cad(p, plus(1), 'suivant')).out;
    expect(conseil(avec)).toBe('cadence moteur oublier parent/project:L12');
    await taper(p, plus(1), conseil(avec));
    await cad(p, plus(2), 'moteur', 'passe');
    expect(lances(p)).toEqual(['parent/project:L12']);
  });
});
