// L1368 (D-160, D-161) — après le tag, la suite n'est pas rejouée si le job de la MÊME version de Node l'a jouée verte sur main, sur le même contenu de code.
// scripts/suite-verte.mjs est joué dans un clone de ce dépôt, sur ses vrais commits. Les réponses de l'API sont celles de Sylad/cadence relevées le
// 01-01-2027, réduites aux champs lus (test/fixtures/ci-l1368 : `gh api …/workflows/tests.yml/runs?branch=main` et `gh api …/runs/<id>/jobs`) :
// - 53012140500 : la release 3.5.0 poussée sur main, job Node 24 vert, suite sautée ; 53001367875 : son commit de code, job Node 24 vert, suite jouée ;
// - 52703023406 : Node 22 vert, Node 24 rouge ; 50303120027 : l'inverse ; 50484571859 : les deux rouges ; 52754249040 : relancé, Node 22 vert, Node 24 annulé ;
// - 53012140706 : publish.yml de 3.5.0, où le job s'appelle « node-minimal / tests (22) ».
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { cleanupTempDirs, tempDir } from './helpers.js';

const RACINE = join(import.meta.dirname, '..');
interface Run { id: number; head_sha: string; head_branch: string; status: string; conclusion: string | null; run_attempt: number; created_at: string; run_started_at: string }
interface Etape { name: string; status: string; conclusion: string | null }
interface Job { name: string; status: string; conclusion: string | null; run_attempt: number; started_at: string; steps: Etape[] }
type Jobs = Record<string, { jobs: Job[] } | undefined>;
const lire = (f: string): unknown => JSON.parse(readFileSync(join(RACINE, 'test/fixtures/ci-l1368', f), 'utf8'));
const RUNS = (lire('runs.json') as { workflow_runs: Run[] }).workflow_runs;
const JOBS = lire('jobs.json') as Jobs;
const [VERSION, CODE] = ['356e223df1261baebe91135e324f5e6c63970010', '33c96e9228ea6a786bf4731011936a85c0a5584b'];
const [R_VERSION, R_CODE] = [53012140500, 53001367875];

let clone = '';
beforeAll(() => {
  clone = join(tempDir({ partage: true }), 'depot');
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', RACINE, clone]);
});
afterAll(cleanupTempDirs);
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: clone, encoding: 'utf8' }).trim();

/** HEAD du clone sur ce commit, v3.5.0 posé sur `tag`. */
function sur(sha: string, tag = VERSION): void {
  git('update-ref', '--no-deref', 'HEAD', sha);
  git('tag', '-f', 'v3.5.0', tag);
  git('read-tree', sha);
  writeFileSync(join(clone, 'package.json'), git('show', `${sha}:package.json`));
}
/** Un commit posé sur HEAD qui ne change que ce fichier ; HEAD le suit, le tag aussi sauf si `tag` dit où il reste. */
function changer(fichier: string, texte: string, tag?: string): string {
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: clone, encoding: 'utf8', input: texte }).trim();
  git('update-index', '--add', '--cacheinfo', `100644,${blob},${fichier}`);
  const sha = git('commit-tree', git('write-tree'), '-p', 'HEAD', '-m', 'un octet');
  sur(sha, tag ?? sha);
  return sha;
}

/** Joue le script comme l'étape du workflow ; `jobs[id]` absent : l'API répond en erreur pour ce run. */
function preuve(node: string | null, runs: Run[] | null = RUNS, jobs: Jobs = JOBS) {
  const bin = tempDir();
  if (runs) writeFileSync(join(bin, 'runs'), JSON.stringify({ workflow_runs: runs }));
  for (const [id, j] of Object.entries(jobs)) if (j) writeFileSync(join(bin, id), JSON.stringify(j));
  const gh = `#!/bin/sh\ncase "$2" in\n  */workflows/tests.yml/runs*) f=runs ;;\n  */jobs*) f=$(basename "\${2%/jobs*}") ;;\nesac\n`;
  writeFileSync(join(bin, 'gh'), `${gh}cat "${bin}/$f" 2>/dev/null || { echo 'HTTP 503' >&2; exit 1; }\n`, { mode: 0o755 });
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'Sylad/cadence', DEFAUT: 'main', GITHUB_OUTPUT: join(bin, 'sortie') };
  delete env.VERSION_NODE;
  const r = spawnSync(process.execPath, [join(RACINE, 'scripts/suite-verte.mjs')], { cwd: clone, encoding: 'utf8', env: node === null ? env : { ...env, VERSION_NODE: node } });
  expect(r.status, r.stderr).toBe(0);
  expect(existsSync(join(bin, 'sortie'))).toBe(true);
  return { verte: readFileSync(join(bin, 'sortie'), 'utf8'), texte: r.stdout };
}
const OUI = 'verte=true\n';
const NON = 'verte=false\n';

/** Le run du commit de code de 3.5.0 avec, à côté de son vrai job Node 24, ce job Node 22 (celui, vrai, d'un autre run). */
const job22 = (id: number, plus: Partial<Job> = {}): Job => ({ ...structuredClone(JOBS[id]!.jobs.find((j) => j.name === 'tests (22)')!), run_attempt: 1, ...plus });
const avec = (job: Job, ...plus: Job[]): Jobs => ({ ...JOBS, [R_CODE]: { jobs: [...JOBS[R_CODE]!.jobs, job, ...plus] } });
const VERT = 52703023406;

describe('L1368 — les vrais runs de main', () => {
  it('la release 3.5.0 : prouvée sous Node 24 par le run qui a joué la suite, pas sous Node 22, que main n’avait pas joué', () => {
    sur(VERSION);
    const r24 = preuve('24');
    expect(r24.verte).toBe(OUI);
    expect(r24.texte).toContain(`job tests (24) vert dans le run ${R_CODE} de tests.yml, sur ${CODE}, même contenu de code que v3.5.0`);
    const r22 = preuve('22');
    expect(r22.verte).toBe(NON);
    expect(r22.texte).toContain(`aucun job tests (22) de tests.yml sur main n'a joué la suite, verte, sur le contenu de code de v3.5.0`);
    expect(r22.texte).toContain(`job tests (22) absent dans le run ${R_VERSION}`);
  });

  it.each([
    [52703023406, '22', OUI, 'vert'], [52703023406, '24', NON, 'rouge (Run npm test : failure)'],
    [50303120027, '22', NON, 'rouge (Run npm test : failure)'], [50303120027, '24', OUI, 'vert'],
    [50484571859, '22', NON, 'rouge (Run npm test : failure)'], [50484571859, '24', NON, 'rouge (Run npm test : failure)'],
    [52754249040, '22', OUI, 'vert'], [52754249040, '24', NON, 'sans conclusion (cancelled) dans un run relancé'],
  ])('run %i, Node %s : %s (%s), quel que soit l’autre job', (id, node, attendu, etat) => {
    sur(RUNS.find((r) => r.id === id)!.head_sha);
    const r = preuve(node);
    expect(r.texte).toContain(`job tests (${node}) ${etat} dans le run ${id}`);
    expect(r.verte).toBe(attendu);
  });
});

describe('L1368 — sur le tag v3.5.0, Node 22 joué sur main', () => {
  it('job Node 22 vert sur le commit de code : la suite est sautée, le run du commit de version (suite sautée) ne l’empêche pas', () => {
    sur(VERSION);
    const sautee = job22(VERT);
    sautee.steps.find((s) => s.name === 'Run npm test')!.conclusion = 'skipped';
    const r = preuve('22', RUNS, { ...avec(job22(VERT)), [R_VERSION]: { jobs: [...JOBS[R_VERSION]!.jobs, sautee] } });
    expect(r.verte).toBe(OUI);
    expect(r.texte).toContain(`job tests (22) vert dans le run ${R_CODE}`);
  });

  const enCours: Partial<Job> = { status: 'in_progress', conclusion: null, steps: [{ name: 'Run npm test', status: 'in_progress', conclusion: null }] };
  const etape = (conclusion: string): Etape[] => [{ name: 'Run npm test', status: 'completed', conclusion }];
  it.each<[string, Job, string]>([
    ['rouge', job22(50484571859), 'rouge (Run npm test : failure)'],
    ['rouge avant la suite', job22(50484571859, { steps: etape('skipped') }), 'rouge (failure)'],
    ['hors délai', job22(VERT, { conclusion: 'timed_out' }), 'rouge (timed_out)'],
    ['en cours', job22(VERT, enCours), 'aucun job'],
    ['annulé', job22(VERT, { conclusion: 'cancelled', steps: etape('cancelled') }), 'aucun job'],
    ['annulé après une suite rouge', job22(VERT, { conclusion: 'cancelled', steps: etape('failure') }), 'rouge (Run npm test : failure)'],
    ['vert, suite sautée', job22(VERT, { steps: etape('skipped') }), 'aucun job'],
    ['vert, sans étape de suite', job22(VERT, { steps: [] }), 'aucun job'],
    ['de publish.yml', JOBS['53012140706']!.jobs[0]!, 'aucun job'],
    ['d’une version voisine', job22(VERT, { name: 'tests (22.18)' }), 'aucun job'],
  ])('job Node 22 %s, seul Node 24 vert : suite jouée', (_n, job, dit) => {
    sur(VERSION);
    const r = preuve('22', RUNS, avec(job));
    expect(r.verte).toBe(NON);
    expect(r.texte).toContain(dit);
    expect(r.texte).not.toContain('::warning');
  });

  it('un job plus récent sans conclusion laisse parler un vert plus ancien ; rouge, ou relancé sans conclusion, il le couvre', () => {
    sur(VERSION);
    const recent = (job: Job): Jobs => ({ ...avec(job22(VERT)), [R_VERSION]: { jobs: [job] } });
    expect(preuve('22', RUNS, recent(job22(VERT, enCours))).verte).toBe(OUI);
    expect(preuve('22', RUNS, recent(job22(50484571859))).verte).toBe(NON);
    // la relance part entre la lecture des runs (tentative 1, conclue) et celle des jobs (tentative 2)
    const relance = preuve('22', RUNS, recent(job22(VERT, { ...enCours, run_attempt: 2 })));
    expect(relance.verte).toBe(NON);
    expect(relance.texte).toContain('sans conclusion (in_progress) dans un run relancé');
  });

  // Revue de L1368 : 52754249040 est un vrai run relancé (tentative 2) dont le job Node 22, vert, n'a pas été rejoué : l'API garde son heure de départ
  // (12:55), 41 min avant celle de la relance. Le rouge de Node 22 (50484571859) est placé entre les deux, sur le même commit.
  it('vert puis rouge sur le même commit : relancer le seul job voisin du premier run ne rend pas son ancien vert', () => {
    const relance = RUNS.find((r) => r.id === 52754249040)!, avant = { ...relance, run_attempt: 1, run_started_at: relance.created_at };
    const entre = (quand: string): [Run, Jobs] => [
      { ...relance, id: 2, run_attempt: 1, conclusion: 'failure', created_at: quand, run_started_at: quand },
      { ...JOBS, 2: { jobs: [job22(50484571859, { started_at: quand })] } }];
    sur(relance.head_sha);
    const [rouge, jobs] = entre('2026-12-30T13:25:00Z');
    for (const premier of [avant, relance]) {
      const r = preuve('22', [premier, rouge], jobs);
      expect(r.verte).toBe(NON);
      expect(r.texte).toContain('job tests (22) rouge (Run npm test : failure) dans le run 2 de tests.yml');
    }
    // l'heure de départ manque à la réponse : le vert d'un run relancé se date au plus tôt (la création du run), il ne couvre pas le rouge
    const sansHeure = JOBS[relance.id]!.jobs.map((j) => ({ ...j, started_at: undefined as unknown as string }));
    expect(preuve('22', [relance, rouge], { ...jobs, [relance.id]: { jobs: sansHeure } }).verte).toBe(NON);
    // l'autre sens : le rouge d'avant le départ du job vert ne le couvre pas
    const [ancien, jobsAnciens] = entre('2026-12-30T12:50:00Z');
    expect(preuve('22', [relance, ancien], jobsAnciens).verte).toBe(OUI);
    // le job rejoué, lui, se date de sa relance : annulée après un vert, elle le couvre
    const vert24 = { ...JOBS, 2: { jobs: [job22(VERT, { name: 'tests (24)', started_at: rouge.created_at })] } };
    expect(preuve('24', [relance, rouge], vert24).texte).toContain('sans conclusion (cancelled) dans un run relancé');
  });

  // `updated_at` : champ de l'API absent des relevés réduits, posé ici après la fin des jobs du run.
  it('un run fini avant le départ du job retenu n’est pas lu : sa panne ne fait pas rejouer la suite ; encore actif après, il l’est', () => {
    const vert = RUNS.find((r) => r.id === VERT)!;
    const ancien = { ...vert, id: 3, created_at: '2026-12-29T07:00:00Z', run_started_at: '2026-12-29T07:00:00Z' };
    sur(vert.head_sha);
    expect(preuve('22', [vert, { ...ancien, updated_at: '2026-12-29T07:40:00Z' } as Run]).verte).toBe(OUI);
    for (const actif of [{ ...ancien, updated_at: '2026-12-30T07:30:00Z' } as Run, ancien]) {
      const r = preuve('22', [vert, actif]);
      expect(r.verte).toBe(NON);
      expect(r.texte).toContain('HTTP 503');
    }
  });

  it('un octet de code changé depuis le vert : suite jouée, le fichier est nommé ; le plan seul : sautée', () => {
    sur(VERSION);
    changer('.cadence/raf.yaml', 'lots: []\n');
    expect(preuve('22', RUNS, avec(job22(VERT))).verte).toBe(OUI);
    changer('bin/cadence.js', `${git('show', `${VERSION}:bin/cadence.js`)}\n `);
    const r = preuve('22', RUNS, avec(job22(VERT)));
    expect(r.verte).toBe(NON);
    expect(r.texte).toContain('diffère par bin/cadence.js');
  });

  it('après la version, le premier envoi de plan seul joue la suite (personne ne l’a jouée sur les fichiers de version), le suivant non ; la doc le dit', () => {
    sur(VERSION);
    const premier = changer('.cadence/raf.yaml', 'lots: []\n', VERSION);
    const jobs = avec(job22(VERT));
    for (const node of ['22', '24']) expect(preuve(node, RUNS, jobs).verte).toBe(NON);
    changer('.cadence/raf.yaml', 'lots: [1]\n', VERSION);
    const run = { ...RUNS.find((x) => x.id === R_CODE)!, id: 1, head_sha: premier, run_started_at: '2027-01-01T08:00:00Z' };
    for (const node of ['22', '24']) expect(preuve(node, [run, ...RUNS], { ...jobs, 1: jobs[R_CODE] }).verte).toBe(OUI);
    const doc = readFileSync(join(RACINE, 'docs/releasing.md'), 'utf8');
    expect(doc).not.toMatch(/no suite has read yet|typecheck, the ratchet and `npm publish --dry-run` are/);
    expect(doc).toMatch(/^\| `tests\.yml`, Node 22 and Node 24 \| the first push to `main` after the version commit, even of the plan alone \|.*\| once per version of Node, npm does not wait for it \|$/m);
    expect(doc).not.toContain('They now see it at the next push of code to `main`');
  });

  it('API muette, pour les runs ou pour les jobs, ou version de Node non dite : suite jouée, la cause en avertissement', () => {
    sur(VERSION);
    const panne = '::warning title=CI verte non vérifiée::HTTP 503 ; la suite entière est jouée.';
    for (const r of [preuve('22', null), preuve('22', RUNS, { ...avec(job22(VERT)), [R_VERSION]: undefined })]) {
      expect(r.verte).toBe(NON);
      expect(r.texte).toContain(panne);
    }
    const sans = preuve(null, RUNS, avec(job22(VERT)));
    expect(sans.verte).toBe(NON);
    expect(sans.texte).toContain('VERSION_NODE absent');
  });
});

describe('L1368 — les workflows portent les noms que le script lit', () => {
  type Pas = { uses?: string; name?: string; run?: string; id?: string; if?: string; env?: Record<string, unknown>; with?: Record<string, unknown> };
  type Tache = { name?: string; needs?: string; strategy?: { 'fail-fast': boolean; matrix: Record<string, string> }; steps: Pas[] };
  const jobs = (f: string) => (parse(readFileSync(join(RACINE, '.github/workflows', f), 'utf8')) as { jobs: Record<string, Tache> }).jobs;
  const node = (t: Tache) => t.steps.find((s) => s.uses?.startsWith('actions/setup-node'))!.with!['node-version'];
  const controle = (t: Tache) => t.steps.find((s) => s.id === 'suite')!;

  it('tests.yml : job « tests (<node>) », étape « Run npm test », deux jobs parallèles dont aucun n’annule l’autre', () => {
    const t = jobs('tests.yml').tests!;
    expect(t.name).toBeUndefined();
    expect(Object.keys(t.strategy!.matrix)).toEqual(['node']);
    expect(Object.keys(t.strategy!).sort()).toEqual(['fail-fast', 'matrix']); // pas de max-parallel
    expect(t.strategy!['fail-fast']).toBe(false);
    expect(t.steps.filter((s) => s.run === 'npm test').map((s) => s.name)).toEqual([undefined]);
    expect(controle(t).env!.VERSION_NODE).toBe(node(t));
  });

  it('publish.yml : la preuve porte sur la version de Node du job qui publie', () => {
    const t = jobs('publish.yml').publish!;
    expect(controle(t).env!.VERSION_NODE).toBe(24);
    expect(node(t)).toBe(24);
  });

  it('tests.yml : seuls npm test et son remplaçant sur le tag dépendent de la preuve ; typecheck, cliquet et contrôle du paquet sont toujours joués', () => {
    const t = jobs('tests.yml').tests!;
    expect(t.steps.filter((s) => s.if !== undefined).map((s) => s.run?.split(' test/')[0])).toEqual(['node scripts/suite-verte.mjs', 'npm test', 'npx vitest run']);
    expect(t.steps.find((s) => s.name === 'Paquet sous npm publish --dry-run')!.run).toContain('npm publish --dry-run --ignore-scripts');
  });

  // Revue de L1368 : le vrai CHANGELOG de 3.5.0, avec une entrée qui cite un lot sans commit. La suite du tag est sautée (Node 22 vert sur le commit de
  // code) ; l'étape du tag est jouée telle que le workflow l'écrit, dans un clone au tag : elle rougit, et publish.yml attend ce job.
  it('sur un tag dont la suite est sautée, les tests des fichiers de version sont joués : une entrée fautive du CHANGELOG arrête npm', () => {
    const t = jobs('tests.yml').tests!, pas = t.steps.find((s) => s.run?.startsWith('npx vitest run'))!;
    expect(pas.if).toBe("github.ref_type == 'tag' && steps.suite.outputs.verte == 'true'");
    expect(t.steps.find((s) => s.run === 'npm test')!.if).toBe("steps.suite.outputs.verte != 'true'");
    expect(jobs('publish.yml').publish).toMatchObject({ needs: 'node-minimal' });
    const jouer = () => {
      git('checkout', '-q', '-f', '--detach', 'v3.5.0');
      if (!existsSync(join(clone, 'node_modules'))) symlinkSync(join(RACINE, 'node_modules'), join(clone, 'node_modules'));
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && !k.startsWith('GIT_')));
      const r = spawnSync('bash', ['-e', '-c', pas.run!], { cwd: clone, encoding: 'utf8', env: { ...env, NO_COLOR: '1' }, maxBuffer: 64 * 1024 * 1024 }); // l'échec de v3.5.0 cite tout le CHANGELOG, deux fois sous GitHub Actions
      if (r.error) throw r.error;
      return { code: r.status, texte: r.stdout + r.stderr };
    };
    sur(VERSION);
    const sain = jouer();
    expect(sain.code, sain.texte).toBe(0);
    changer('CHANGELOG.md', git('show', `${VERSION}:CHANGELOG.md`).replace(/^## \[3\.5\.0\].*\n/m, (m) => `${m}\n### Added\n\n- chose ([doc](../docs/lead.md), L1).\n- chose (L99999).\n`));
    expect(preuve('22', RUNS, avec(job22(VERT))).verte).toBe(OUI);
    const fautif = jouer();
    expect(fautif.code).toBe(1);
    expect(fautif.texte).toContain('le CHANGELOG du dépôt n’a plus de lien `](../docs/`');
    expect(fautif.texte).toContain("L99999 cité sous [3.5.0] mais aucun de ses commits n'est dans le tag");
  }, 120_000);
});
