import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { processStart } from '../src/proc.js';
import { releaseMarquee } from '../src/release/release.js';
import { holdRepo } from '../src/repo/repo-held.js';
import { heureParis, noterPublication, publicationEnCours, tenueTexte } from '../src/repo/tenue.js';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import type { Day } from '../src/dates.js';
import { bootId } from '../scripts/verrou-banc.mjs';
import { commit, gitRepo, tempDir } from './helpers.js';

// L956 (D-49) : le 29-11, le dépôt cadence est resté 35 min sans run, tenu par la publication 2.0.20 (banc, puis cadence release refusé deux fois),
// sans que le tour, la bande ni le panneau le disent ; Sylvain l'a appris en demandant pourquoi rien ne tournait. Une publication ou un banc en cours
// se voit désormais : « cadence tenu par la publication 2.0.x (depuis hh:mm, étape) » ou « par le banc <id> », avec ce qui reste bloqué.

// Le mod est hors du typecheck de cadence : ses modules sont chargés à l'exécution, par une URL que tsc ne suit pas.
const { COLLECTOR, parseCollected } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as {
  COLLECTOR: string; parseCollected: (s: string) => { publications: { projet: string; version: string; since: string; etape: string; runs: { id: string; lot: string | null }[]; portes: string[] }[] };
};
const { tenues } = (await import(new URL('../plugins/cadence-hud/hooks/tenue.ts', import.meta.url).href)) as {
  tenues: (p: unknown[], banc: unknown) => { projet: string; titre: string; detail: string; text: string }[];
};

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const T0 = new Date('2026-11-29T14:19:00Z'); // 15:19 à Paris

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

async function cad(dir: string, env: Record<string, string>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-29', HOME: home, CADENCE_MAX_SESSIONS: '3', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet git `name` sous `parent`, avec ses lots ; rend son dossier. */
async function project(parent: string, name: string, titles: string[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, {}, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const t of titles) plan.add(t, '2026-11-29', { estimate: 1 });
  plan.save();
  return dir;
}

/** Un run de cadence run vivant (ce processus) sur `repo`, inscrit au registre comme v2/src/run/run.ts le fait. */
function liveRun(repo: string, id: string, lot: string): void {
  const dir = tempDir();
  const fichier = join(dir, `${id}.json`);
  writeFileSync(fichier, JSON.stringify({ id, repo, etat: 'en-cours', lot }));
  writeFileSync(join(dir, `${id}.verrou`), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined, role: 'session', depuis: T0.toISOString() }));
  mkdirSync(join(home, 'runs'), { recursive: true });
  writeFileSync(join(home, 'runs', `${id}.json`), JSON.stringify({ id, repo, fichier }));
}

describe('L956 — la marque d’une publication', () => {
  it('R1 — posée, avancée (son début gardé), échue 6 h après sa dernière étape, finie quand le tag est dans une branche distante', () => {
    const repo = gitRepo();
    commit(repo, 'base');
    expect(publicationEnCours(home, repo, T0)).toBeNull();
    noterPublication(home, repo, '2.0.21', 'cadence release', T0);
    const plus = (min: number) => new Date(T0.getTime() + min * 60_000);
    noterPublication(home, repo, '2.0.21', 'porte a1b2c3d', plus(20));
    expect(publicationEnCours(home, repo, plus(21))).toMatchObject({ version: '2.0.21', since: T0.toISOString(), etape: 'porte a1b2c3d' });
    // une autre version repart de son heure
    noterPublication(home, repo, '2.0.22', 'cadence release', plus(30));
    expect(publicationEnCours(home, repo, plus(31))?.since).toBe(plus(30).toISOString());
    // six heures sans étape : une publication abandonnée ne tient plus le dépôt
    expect(publicationEnCours(home, repo, plus(30 + 6 * 60 + 1))).toBeNull();
    // le push de l'étape 4 : le tag dans une branche distante finit la publication
    const remote = tempDir();
    git(remote, 'init', '-q', '--bare');
    git(repo, 'tag', 'v2.0.22');
    git(repo, 'remote', 'add', 'origin', remote);
    expect(publicationEnCours(home, repo, plus(40))).not.toBeNull(); // tag local seul : pas encore poussé
    git(repo, 'push', '-q', 'origin', 'main', 'v2.0.22');
    git(repo, 'fetch', '-q', 'origin');
    expect(publicationEnCours(home, repo, plus(40))).toBeNull();
  });

  it('R2 — le texte, dans les mêmes mots partout : heure de Paris, étape ; le banc avec son id et sa phase', () => {
    expect(heureParis('2026-11-29T14:19:00Z')).toBe('15:19');
    expect(tenueTexte({ par: 'publication', version: '2.0.20', since: T0.toISOString(), etape: 'porte a1b2c3d' }))
      .toBe('tenu par la publication 2.0.20 (depuis 15:19, porte a1b2c3d)');
    expect(tenueTexte({ par: 'banc', id: '2026-11-29-1311', since: '2026-11-29T12:11:00Z', phase: 'juges' })).toBe('tenu par le banc 2026-11-29-1311 (depuis 13:11, juges)');
    expect(tenueTexte({ par: 'banc', id: '', since: '2026-11-29T12:11:00Z' })).toBe('tenu par le banc (depuis 13:11, en préparation)');
  });

  it('R3 — cadence release la pose dès son départ : refusée, l’étape dit le refus ; prête, l’étape suivante ; --dry-run ne pose rien', () => {
    const repo = gitRepo();
    writeFileSync(join(repo, 'package.json'), '{\n  "name": "acme",\n  "version": "1.0.0"\n}\n');
    writeFileSync(join(repo, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n\n- Un changement.\n\n## [1.0.0] - 2026-11-01\n\n- Base.\n');
    mkdirSync(join(repo, 'docs'));
    writeFileSync(join(repo, 'docs', 'whats-new.md'), '# What\'s new\n\nrien de reconnu\n');
    git(repo, 'add', '.');
    commit(repo, 'chore: base');
    git(repo, 'tag', 'v1.0.0');
    const marque = { home, now: () => T0 };
    // docs/whats-new.md non reconnu : refusée après le calcul de la version, la publication reste ouverte et dit pourquoi
    expect(() => releaseMarquee({ rest: ['patch'], dryRun: false, root: repo, today: '2026-11-29' as Day, out: () => {}, marque })).toThrow(/structure non reconnue/);
    expect(publicationEnCours(home, repo, T0)?.etape).toMatch(/^cadence release refusé : docs\/whats-new\.md : structure non reconnue/);
    expect(publicationEnCours(home, repo, T0)?.version).toBe('1.0.1');
    git(repo, 'rm', '-q', 'docs/whats-new.md');
    git(repo, 'commit', '-qm', 'docs: retrait');
    const autre = { home: tempDir(), now: () => T0 };
    releaseMarquee({ rest: ['patch'], dryRun: true, root: repo, today: '2026-11-29' as Day, out: () => {}, marque: autre });
    expect(publicationEnCours(autre.home, repo, T0)).toBeNull();
    releaseMarquee({ rest: ['patch'], dryRun: false, root: repo, today: '2026-11-29' as Day, out: () => {}, marque });
    expect(publicationEnCours(home, repo, T0)).toMatchObject({ version: '1.0.1', etape: 'commit de version, tag, porte, évals puis push' });
  });

  it('R4 — cadence verify --gate avance l’étape d’une publication ouverte : « porte <sha> » pendant, « verte » après ; sans publication, rien n’est posé', async () => {
    const repo = gitRepo(tempDir());
    const vu = join(tempDir(), 'vu.json');
    const marque = join(home, 'publications', '*.json');
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(`cat ${marque} > ${vu}; true`)}\nverify:\n  inPlace: true\n`);
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'init');
    const sha = git(repo, 'rev-parse', 'HEAD');
    const gate = () => verifyGate({ repo, sha, config: readPorteConfig(join(repo, 'cadence.yaml')), verify: readVerifyConfig(join(repo, 'cadence.yaml')), out: () => {}, env: { ...process.env, CADENCE_HOME: home } });
    expect(await gate()).toBe(0);
    expect(spawnSync('sh', ['-c', `ls ${join(home, 'publications')}`]).status).not.toBe(0); // aucune marque posée par une porte seule
    noterPublication(home, repo, '2.0.21', 'commit de version, tag, porte, évals puis push', new Date());
    expect(await gate()).toBe(0);
    expect(JSON.parse(readFileSync(vu, 'utf8')).etape).toBe(`porte ${sha.slice(0, 7)}`);
    expect(publicationEnCours(home, repo, new Date())?.etape).toBe(`porte ${sha.slice(0, 7)} verte, évals puis push`);
  });
});

describe('L956 — le tour, cadence suivant, la bande et le panneau le disent', () => {
  it('R5 — publication ouverte : suivant saute le dépôt avec la raison ; le tour dit la ligne ⏸, les lots bloqués et ce qui tourne (run, porte)', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), 'priority:\n  - cadence\n  - beta\n');
    const cad1 = await project(p, 'cadence', ['Lot un', 'Lot deux', 'Lot trois', 'Lot quatre']);
    await project(p, 'beta', ['Lot beta']);
    noterPublication(home, cad1, '2.0.20', 'cadence release refusé : banc vert exigé', T0);
    const s = JSON.parse((await cad(p, {}, 'suivant', '--json')).out) as { next: { project: string }; skipped: { project: string; reason: string }[] };
    expect(s.next).toMatchObject({ project: 'beta' });
    expect(s.skipped).toEqual([{ project: 'cadence', reason: 'dépôt tenu : tenu par la publication 2.0.20 (depuis 15:19, cadence release refusé : banc vert exigé)' }]);
    liveRun(cad1, 'r1', 'L9');
    const unhold = holdRepo(cad1, 'porte', 'cadence verify --gate a1b2c3d');
    try {
      const tour = (await cad(p, {}, 'lead', 'tour')).out.split('\n');
      expect(tour).toContain('⏸ cadence tenu par la publication 2.0.20 (depuis 15:19, cadence release refusé : banc vert exigé) · bloqué : aucun run neuf, '
        + '4 lots tirables attendent (L1, L2, L3 +1) · en cours : run r1 (L9), cadence verify --gate a1b2c3d');
      // la ligne vient avant « prochain dans l'ordre », qui saute le dépôt
      expect(tour.findIndex((l) => l.startsWith('⏸ cadence'))).toBeLessThan(tour.findIndex((l) => l.startsWith("prochain dans l'ordre")));
    } finally {
      unhold();
    }
    // sans publication ni banc : aucune ligne ⏸
    const libre = tempDir();
    await project(libre, 'gamma', ['Lot gamma']);
    expect((await cad(libre, {}, 'lead', 'tour')).out).not.toContain('⏸');
  });

  it('R6 — un banc en cours tient le dépôt qui porte un v2 construit : « tenu par le banc <id> (depuis hh:mm, phase) » au tour et à suivant', async () => {
    const p = tempDir();
    const c = await project(p, 'cadence', ['Lot un']);
    mkdirSync(join(c, 'v2', 'bin'), { recursive: true });
    writeFileSync(join(c, 'v2', 'bin', 'cadence2.js'), '');
    const bench = tempDir();
    writeFileSync(join(bench, 'passage.lock'), `${process.pid} 2026-11-29T12:11:00.000Z ${bootId()}`.trim());
    writeFileSync(join(bench, 'en-cours.json'), JSON.stringify({ run: '2026-11-29-1311', debut: '2026-11-29T12:11:00.000Z', phase: 'juges' }));
    const r = await cad(p, { BENCH_ROOT: bench }, 'lead', 'tour');
    expect(r.out).toContain('⏸ cadence tenu par le banc 2026-11-29-1311 (depuis 13:11, juges) · bloqué : aucun run neuf, 1 lot tirable attend (L1)');
    expect(r.out).toContain("prochain dans l'ordre : rien");
  });

  it('R7 — la bande : le collecteur rend la publication ouverte avec ses runs et sa porte ; échue ou poussée, rien ; son titre est celui du tour', () => {
    const repo = gitRepo();
    commit(repo, 'base');
    const now = new Date();
    noterPublication(home, repo, '2.0.21', 'porte a1b2c3d', now);
    liveRun(repo, 'r2', 'L12');
    const unhold = holdRepo(repo, 'porte', 'cadence verify --gate a1b2c3d');
    const collect = () => {
      const r = spawnSync('python3', ['-I', '-c', COLLECTOR], { encoding: 'utf8', cwd: tempDir(), env: { ...process.env, CADENCE_HOME: home } });
      expect(r.status).toBe(0);
      return parseCollected(r.stdout).publications;
    };
    try {
      const pubs = collect();
      expect(pubs).toEqual([{ projet: repo.split('/').pop(), version: '2.0.21', since: now.toISOString(), etape: 'porte a1b2c3d', runs: [{ id: 'r2', lot: 'L12' }], portes: ['cadence verify --gate a1b2c3d'] }]);
      const [t] = tenues(pubs, null);
      const projet = repo.split('/').pop()!;
      expect(t!.titre).toBe(`${projet} ${tenueTexte({ par: 'publication', version: '2.0.21', since: now.toISOString(), etape: 'porte a1b2c3d' })}`);
      expect(t!.text).toBe(`${t!.titre} · bloqué : aucun run neuf · en cours : run r2 (L12), cadence verify --gate a1b2c3d`);
    } finally {
      unhold();
    }
    // échue : 6 h sans étape
    noterPublication(home, repo, '2.0.21', 'porte a1b2c3d', new Date(Date.now() - 7 * 3600_000));
    expect(collect()).toEqual([]);
    // poussée : le tag dans une branche distante
    noterPublication(home, repo, '2.0.21', 'porte a1b2c3d', new Date());
    const remote = tempDir();
    git(remote, 'init', '-q', '--bare');
    git(repo, 'tag', 'v2.0.21');
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', 'origin', 'main', 'v2.0.21');
    git(repo, 'fetch', '-q', 'origin');
    expect(collect()).toEqual([]);
  });

  it('R8 — le banc en cours dans la bande et le panneau : « cadence tenu par le banc <id> (depuis hh:mm, phase) · bloqué : aucun run neuf »', () => {
    const [t] = tenues([], { run: '2026-11-29-1311', debut: '2026-11-29T12:11:00.000Z', phase: 'juges' });
    expect(t!.text).toBe('cadence tenu par le banc 2026-11-29-1311 (depuis 13:11, juges) · bloqué : aucun run neuf');
  });
});
