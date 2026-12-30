// Les outils communs aux tests de L1290 : le lot récurrent réel L746 de cadence, dans un plan réduit à lui (et à ce qu'un cas lui ajoute).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';

/**
 * Source : `.cadence/raf.yaml` de ce dépôt, lot L746, au commit 5aabba668, mot pour mot : posé le 16-11 par `raf add --every 30`, jamais refait,
 * dû depuis le 16-12 et proposé nulle part. (Les plans des autres dépôts, dont ol-companion, sont hors du dossier de ce lot.)
 */
export const L746 = `  - id: L746
    title: "Mise à jour mensuelle des technos et dépendances (D-1 du registre parent) : versions mineures et correctifs, majeures proposées à part ; noter chaque régression trouvée et sa correction"
    status: todo
    estimate: 0.5
    every: 30
    created: 2026-11-16
`;
/** Le même, tel que `raf done` le laissait avant L1290 (les 7 lots fermés le 17-11) : clos, donc plus jamais dû. */
export const L746_MORT = L746.replace('status: todo', 'status: done').concat('    started: 2026-11-17\n    finished: 2026-11-17\n');

export const plan = (lots: string, tete = ''): string => `version: 1\nproject: "cadence"\nprefix: L\nsince: 2026-10-02\n${tete}lots:\n${lots}`;
/** Un lot ordinaire à faire ; `cles` : ses autres lignes (`after: [L746]`). */
export const lot = (id: string, titre: string, ...cles: string[]): string =>
  `  - id: ${id}\n    title: "${titre}"\n    status: todo\n    estimate: 1\n${cles.map((c) => `    ${c}\n`).join('')}    created: 2026-11-16\n`;

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
export const git = (cwd: string, ...a: string[]): string =>
  execFileSync('git', [...ID, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Un dépôt git `dir` au plan `texte`, commité le 16-11 ; `yaml` : son cadence.yaml. */
export function depot(dir: string, texte: string, yaml = 'porte:\n  test: "true"\n'): string {
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  writeFileSync(join(dir, '.cadence/raf.yaml'), texte);
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, 'chore: plan', '2026-11-16T09:00:00Z');
  return dir;
}

/** Un commit de tout ce qui a changé (`fichier` écrit d'abord), à la date d'auteur donnée ; rend son sha. */
export function commit(dir: string, message: string, date: string, fichier?: string): string {
  if (fichier) writeFileSync(join(dir, fichier), `${message}\n${date}\n`);
  git(dir, 'add', '-A');
  execFileSync('git', [...ID, 'commit', '-qm', message], { cwd: dir, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  return git(dir, 'rev-parse', 'HEAD');
}

export const lePlan = (dir: string): Plan => Plan.load(join(dir, '.cadence/raf.yaml'));
export const texteDuPlan = (dir: string): string => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');

/** raf ou cadence joué dans `dir` à l'instant `a` (ISO) ; le jour du plan est celui de `a`. */
export async function cad(dir: string, a: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const home = process.env.CADENCE_HOME!;
  const message = process.env.CADENCE_COMMIT_MESSAGE;
  const env = { ...(message ? { CADENCE_COMMIT_MESSAGE: message } : {}), RAF_TODAY: a.slice(0, 10), HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3', PATH: process.env.PATH };
  const code = await run(argv, { cwd: dir, env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(a), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

type Attente = { project: string; lot: string; reason: string };
export const suivant = async (parent: string, a: string) =>
  JSON.parse((await cad(parent, a, 'suivant', '--json')).out) as { next: { project: string; lot: string; kind: string } | null; waiting: Attente[] };
