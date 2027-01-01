import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { citeLot, lotsDuRun, phraseLots } from '../scripts/fournee-run.mjs';
import { construirePaquet } from '../scripts/golden-master.mjs';
import { CONSIGNES, lireSession } from '../scripts/respect-consignes.mjs';
import { run } from '../src/cli.js';
import { lireRuns } from '../src/lead/moteur-machines.js';
import { lastRunByLot } from '../src/perf/perf-runs.js';
import { holdRepo } from '../src/repo/repo-held.js';
import { noterPublication } from '../src/repo/tenue.js';
import { processStart } from '../src/proc.js';
import { executerRun } from '../v2/src/run/run.js';
import { commiteMessage, depotFournee, LOTS } from '../v2/test/fournee-l1346-outils.js';
import { etats, fauxClaude } from '../v2/test/run-outils.js';
import { tempDir } from './helpers.js';

// L1346 : tant qu'un run vit, chaque lot de sa fournée est tenu comme son porteur (critère 3), et les listes le disent (critère 6). Le premier test est le run
// à blanc de la fiche : un vrai `cadence run` (session simulée) dans un dépôt d'essai, les vrais binaires joués pendant qu'il vit. Le plan est la copie de
// la chaîne L1346 → L1351 (v2/test/fournee-l1346-outils.ts) ; l'état d'une machine distante a la forme de `cadence salle --etat` et de la commande `etat`.
const { COLLECTOR } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as { COLLECTOR: string };
const { parsePublications, tenues } = (await import(new URL('../plugins/cadence-hud/hooks/tenue.ts', import.meta.url).href)) as {
  parsePublications: (raw: unknown) => object[]; tenues: (p: object[], banc: null) => { detail: string }[];
};
// Les binaires d'un paquet compilé depuis les sources : le dist/ et le v2/dist/ du dépôt (ignorés par git) peuvent dater d'un code antérieur (rouge de L1377).
let paquet: string, BIN: string;
beforeAll(() => { paquet = tempDir({ partage: true }); BIN = join(construirePaquet(paquet), 'bin'); });
afterAll(() => rmSync(paquet, { recursive: true, force: true }));
const FOURNEE = ['L1346', 'L1347', 'L1351'], DITE = 'L1346 + 2 (L1347, L1351)';

let home: string;
beforeEach(() => { home = process.env.CADENCE_HOME = tempDir(); });

const bin = (cwd: string, outil: 'cadence' | 'raf', ...a: string[]): string => {
  const r = spawnSync(process.execPath, [join(BIN, `${outil}.js`), ...a], { cwd, encoding: 'utf8', env: { ...process.env, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '4', CLAUDECODE: '' } });
  return `${r.stdout}${r.stderr}`;
};
const NOW = new Date('2026-12-31T14:00:00Z');
async function cad(dir: string, ...argv: string[]): Promise<string> {
  const out: string[] = [];
  await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-31', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '4' }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => NOW });
  return out.join('\n');
}

describe('L1346 : le run à blanc, vu pendant qu\'il vit', () => {
  it('suivant, raf now, lead tour, --liste, salle --etat et la bande : les trois lots tenus et nommés ; après, L1351 laissé sans commit revient', () => {
    const repo = depotFournee(), parent = dirname(repo), vu: Record<string, string> = {};
    writeFileSync(join(parent, 'cadence.yaml'), 'priority:\n  - projet\n');
    const e = executerRun({ repo, demande: 'La salle v3', lot: 'L1346', lots: FOURNEE, out: () => {}, exec: fauxClaude([(cwd) => {
      vu.suivant = bin(parent, 'cadence', 'suivant', '--json');
      vu.now = bin(repo, 'raf', 'now');
      vu.tour = bin(parent, 'cadence', 'lead', 'tour');
      vu.liste = bin(repo, 'cadence', 'run', '--liste');
      vu.salle = bin(repo, 'cadence', 'salle', '--etat');
      vu.bande = spawnSync('python3', ['-I', '-c', COLLECTOR], { encoding: 'utf8', cwd: repo, env: { ...process.env, CADENCE_HOME: home } }).stdout;
      commiteMessage(cwd, 'fait.txt', 'feat(L1346): a'); commiteMessage(cwd, 'b.txt', 'feat(L1347): b');
    }]) });
    const s = JSON.parse(vu.suivant!) as { next: { lot: string } | null };
    expect(FOURNEE).not.toContain(s.next?.lot);
    for (const id of FOURNEE) expect(vu.now, vu.now).toMatch(new RegExp(`${id}\\b.*cadence run ${e.id}`));
    expect(vu.tour).toContain("prochain dans l'ordre : rien");
    expect(vu.liste).toContain(`${e.id}  en-cours  La salle v3  · ${DITE}`);
    expect((JSON.parse(vu.salle!) as { runs: { id: string; lots?: string[] }[] }).runs.find((r) => r.id === e.id)?.lots).toEqual(FOURNEE);
    const bande = JSON.parse(vu.bande!) as Record<'runs' | 'shownRuns', { lots?: string[] }[]>;
    expect([bande.runs[0]?.lots, bande.shownRuns[0]?.lots]).toEqual([FOURNEE, FOURNEE]);
    // le run fini : L1351, resté sans commit, est de nouveau tirable ; il ne compte pas pour un lot joué
    expect(etats(repo)[0]).toMatchObject({ etat: 'integre', lots: FOURNEE, lots_sans_commit: ['L1351'] });
    expect([...lastRunByLot(repo).keys()].sort()).toEqual(['L1346', 'L1347']);
    expect((JSON.parse(bin(parent, 'cadence', 'suivant', '--json')) as { next: { lot: string } }).next.lot).toBe('L1351');
    expect(bin(parent, 'cadence', 'lead', 'tour')).toMatch(/prochain dans l'ordre : .*L1351/);
  });
});

describe('L1346 : après le run, ce que « sans commit » change', () => {
  it('un passager sans commit redevient tirable ; le porteur sans commit reste à relire', () => {
    const repo = depotFournee(), parent = dirname(repo);
    writeFileSync(join(parent, 'cadence.yaml'), 'priority:\n  - projet\n');
    executerRun({ repo, demande: 'La salle v3', lot: 'L1346', lots: ['L1346', 'L1351'], out: () => {}, exec: fauxClaude([(cwd) => commiteMessage(cwd, 'fait.txt', 'chore: rien de cité')]) });
    expect(etats(repo)[0]).toMatchObject({ etat: 'integre', lots_sans_commit: ['L1346', 'L1351'] });
    const s = JSON.parse(bin(parent, 'cadence', 'suivant', '--json')) as { next: { lot: string }; waiting: { lot: string; reason: string }[] };
    expect(s.next.lot).toBe('L1351');
    expect(s.waiting.map((w) => w.lot)).toEqual(['L1346']);
  });
});

/** Un dossier parent : le projet d'essai et une machine distante qui rend `runs` ; le moteur y écrit ses lancements dans lances.log. */
function parentDistant(runs: unknown[], lots: object[] = LOTS): string {
  const repo = depotFournee(undefined, lots), p = dirname(repo);
  writeFileSync(join(p, 'etat.json'), JSON.stringify(runs));
  writeFileSync(join(p, 'cadence.yaml'), ['priority:', '  - projet', 'moteur:', '  parDepot: 3', '  machines:', '    - id: dark', '      places: 3',
    `      lancer: 'echo "{projet}:{lot}" >> ${p}/lances.log'`, "      etat: 'cat etat.json'", "      recuperer: 'true'"].join('\n') + '\n');
  return p;
}
const lances = (p: string) => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);
type Suivant = { next: { lot: string; beside?: string[] } | null; waiting: { lot: string; reason: string }[] };
const suivant = async (p: string) => JSON.parse(await cad(p, 'suivant', '--json')) as Suivant;
const DISTANT = { id: '20261231130000-1', projet: 'projet', lot: 'L1346', lots: FOURNEE };
const enCours = LOTS.map((l) => (FOURNEE.includes(l.id) ? { ...l, status: 'doing' } : l));

describe('L1346 critère 3 : une fournée d\'une machine distante tient tous ses lots', () => {
  it('suivant ne propose aucun lot porté et le dit ; témoin : le même run sans lots ne tient que son porteur', async () => {
    const p = parentDistant([DISTANT], enCours), s = await suivant(p);
    expect(FOURNEE).not.toContain(s.next?.lot);
    expect(s.waiting.filter((w) => w.reason.includes('tourne')).map((w) => w.lot).sort()).toEqual(FOURNEE);
    expect(s.waiting[0]!.reason).toContain(`run ${DITE} en cours sur dark`);
    const temoin = await suivant(parentDistant([{ ...DISTANT, lots: undefined }], enCours));
    // L1129 : L1347 (`after: [L1346]`) n'est pas repris pendant que L1346 tourne
    expect(temoin.next?.lot).toBe('L1351');
    expect(temoin.waiting.find((w) => w.lot === 'L1347')?.reason).toBe('L1347 attend L1346 (after:), pas encore clos au plan');
  });

  it('le moteur ne lance aucun lot porté ; témoin : sans lots, il lance L1351', async () => {
    const p = parentDistant([DISTANT]);
    await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    const t = parentDistant([{ ...DISTANT, lots: undefined }]);
    await cad(t, 'moteur', 'passe');
    expect(lances(t)).toContain('projet:L1351');
  });

  it('les fichiers et les uses: de chaque lot porté sont tenus, pas ceux du seul porteur', async () => {
    const note = (f: string) => [{ date: '2026-12-31', text: `fichiers : ${f}` }];
    const neuf = (plus: object) => [...LOTS.map((l) => (l.id === 'L1346' ? { ...l, notes: note('a.ts') } : l)), { id: 'L1400', title: 'Un voisin', status: 'todo', ...plus }];
    const lots = ['L1346', 'L1347'], run2 = { ...DISTANT, lots };
    const choix = async (plus: object, r: object) => (await suivant(parentDistant([r], neuf(plus).filter((l) => l.id !== 'L1351')))).next?.lot;
    expect(await choix({ notes: note('src/salle/serveur.ts') }, run2)).toBeUndefined();
    expect(await choix({ notes: note('b.ts'), uses: ['navigateur'] }, run2)).toBeUndefined();
    expect(await choix({ notes: note('b.ts') }, run2)).toBe('L1400');
    expect(await choix({ notes: note('src/salle/serveur.ts') }, { ...run2, lots: undefined })).toBe('L1400');
  });

  it('un run distant fini : tous ses lots attendent d\'être récupérés', async () => {
    const s = await suivant(parentDistant([{ ...DISTANT, fini: true }], enCours));
    expect(s.waiting.filter((w) => w.reason.includes('à récupérer')).map((w) => w.lot).sort()).toEqual(FOURNEE);
  });

  it('la sortie d\'une machine : lots repris, porteur déduit s\'il manque, forme fausse ou absente lue comme un run d\'un seul lot', () => {
    const lu = (x: object) => lireRuns(JSON.stringify([{ id: 'r', projet: 'p', ...x }]));
    expect(lu({ lot: 'L1346', lots: FOURNEE })[0]).toMatchObject({ lot: 'L1346', lots: FOURNEE });
    expect(lu({ lots: FOURNEE })[0]).toMatchObject({ lot: 'L1346', lots: FOURNEE });
    for (const lots of [undefined, null, 'L1347', ['L1346'], [3]]) expect(lu({ lot: 'L1346', lots })[0]).toEqual({ id: 'r', projet: 'p', lot: 'L1346' });
  });
});

describe('L1346 : les autres lecteurs d\'un run local vivant', () => {
  /** Un run vivant inscrit au registre, porté par ce processus. */
  const vivant = (repo: string, e: object): void => {
    const f = join(dirname(repo), 'projet-r1.json');
    mkdirSync(join(home, 'runs'), { recursive: true });
    writeFileSync(f, JSON.stringify({ id: 'r1', repo, etat: 'en-cours', debut: '2026-12-31T13:00:00.000Z', ...e }));
    writeFileSync(f.replace('.json', '.verrou'), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined, kind: 'run', label: 'cadence run r1', ...e }));
    writeFileSync(join(home, 'runs', 'r1.json'), JSON.stringify({ id: 'r1', repo, fichier: f }));
  };

  it('lead hold refuse l\'étiquette d\'un passager comme celle du porteur ; un lot voisin (L134) passe ; témoin sans lots', async () => {
    const repo = depotFournee(), p = dirname(repo);
    vivant(repo, { lot: 'L1346', lots: FOURNEE });
    for (const l of FOURNEE) expect(await cad(p, 'lead', 'hold', `projet:${l}`), l).toContain(`nomme le cadence run vivant r1 (lot ${DITE})`);
    expect(await cad(p, 'lead', 'hold', 'projet:L134')).not.toContain('vivant');
    vivant(repo, { lot: 'L1346' });
    expect(await cad(p, 'lead', 'hold', 'projet:L1347')).not.toContain('vivant');
  });

  it('raf done d\'un passager, sous-tâche ouverte : mis en attente comme celui du porteur ; d\'un lot hors de la fournée : refusé', async () => {
    const tache = [{ id: 't1', title: 'Compteurs', status: 'todo' }];
    const repo = depotFournee(undefined, LOTS.map((l) => (['L1347', 'L1348'].includes(l.id) ? { ...l, status: 'doing', tasks: tache } : l)));
    const lache = holdRepo(repo, 'run', 'cadence run r1');
    try {
      const tenu = join(repo, '.git/cadence/tenu'), f = join(tenu, readdirSync(tenu).find((x) => x.startsWith('run-'))!);
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), lot: 'L1346', lots: FOURNEE }));
      const dit = await cad(repo, 'done', 'L1347'), hors = await cad(repo, 'done', 'L1348');
      expect(dit).toMatch(/mis en attente : raf done L1347/);
      expect(dit).toContain('cadence run r1 porte L1347');
      expect(hors).not.toContain('mis en attente');
    } finally { lache(); }
  });

  it('raf now dit chaque lot de la fournée joué par le run ; témoin sans lots : le porteur seul', async () => {
    const repo = depotFournee();
    vivant(repo, { lot: 'L1346', lots: FOURNEE });
    const now = await cad(repo, 'now');
    for (const l of FOURNEE) expect(now, now).toMatch(new RegExp(`${l}\\b.*cadence run r1`));
    vivant(repo, { lot: 'L1346' });
    const seul = await cad(repo, 'now');
    expect([/L1346\b.*cadence run r1/, /L1347\b.*cadence run r1/].map((x) => x.test(seul))).toEqual([true, false]);
  });

  it('la bande : le collecteur donne la fournée du run d\'un dépôt tenu par une publication, la ligne dit « L1346 + 2 »', () => {
    const repo = depotFournee();
    vivant(repo, { lot: 'L1346', lots: FOURNEE });
    noterPublication(home, repo, '3.4.0', 'banc', new Date()); // le collecteur lit l'heure réelle et tait une publication de plus de 6 h : pas NOW
    const lu = JSON.parse(spawnSync('python3', ['-I', '-c', COLLECTOR], { encoding: 'utf8', cwd: repo, env: { ...process.env, CADENCE_HOME: home } }).stdout) as { publications: unknown };
    expect(tenues(parsePublications(lu.publications), null)[0]!.detail).toContain('en cours : run r1 (L1346 + 2)');
  });

  it('la ligne ⏸ du tour (dépôt tenu par une publication) écrit la fournée du run en cours', async () => {
    const repo = depotFournee(), p = dirname(repo);
    writeFileSync(join(p, 'cadence.yaml'), 'priority:\n  - projet\n');
    vivant(repo, { lot: 'L1346', lots: FOURNEE });
    noterPublication(home, repo, '3.4.0', 'banc', NOW);
    expect(await cad(p, 'lead', 'tour')).toContain(`en cours : run r1 (${DITE})`);
  });

  it('l\'audit des consignes (lot-dans-le-commit) accepte chaque lot de la fournée, et eux seuls', () => {
    const audit = (e: object, ...messages: string[]) => {
      const brief = `# La demande\n\n${phraseLots(e, 'feat')}`;
      const l: object[] = [{ type: 'user', cwd: '/c', message: { role: 'user', content: brief } }];
      messages.forEach((m, i) => l.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: `git commit -m "${m}"` } }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'ok' }] } }));
      return CONSIGNES.find((c) => c.id === 'lot-dans-le-commit')!.mesure(lireSession(l.map((x) => JSON.stringify(x)).join('\n'), 'f.jsonl'))?.ok;
    };
    const f = { lot: 'L1346', lots: FOURNEE };
    expect(audit(f, 'feat(L1346): a', 'fix(L1347): b', 'docs(L1351): c')).toBe(true);
    for (const m of ['feat(L1348): d', 'feat(L134): d', 'chore: d', 'feat(L1346, L1348): d']) expect(audit(f, 'feat(L1346): a', m), m).toBe(false);
    expect(audit({ lot: 'L1346' }, 'feat(L1346): a')).toBe(true);
    expect(audit({ lot: 'L1346' }, 'feat(L1347): a')).toBe(false);
  });
});

describe('L1346 : l\'id cité, entier', () => {
  it('un lot voisin de même début, d\'un autre projet ou dans un mot ne compte pas', () => {
    expect(['feat(L11): x', 'x (L11)', 'L11/t2 fait', 'corrige L11.', 'L11, L12', '`L11` relu'].map((m) => citeLot(m, 'L11'))).toEqual(Array(6).fill(true));
    expect(['feat(L118): x', 'feat(L1): x', 'beta:L11', 'XL11', 'docs/L11.md', 'L11-bis'].map((m) => citeLot(m, 'L11'))).toEqual(Array(6).fill(false));
  });
  it('lotsDuRun : porteur en premier, sans doublon, jamais plus que le lot sans lots', () => {
    expect(lotsDuRun({ lot: 'L2', lots: ['L1', 'L2', 'L1'] })).toEqual(['L2', 'L1']);
    expect([lotsDuRun({ lot: 'L2' }), lotsDuRun({}), lotsDuRun(null)]).toEqual([['L2'], [], []]);
  });
});
