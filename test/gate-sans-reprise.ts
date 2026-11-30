// L854 (retrait des vagues R5) : montage commun des fichiers verify-gate-recorded et verify-gate-reads-plan* — `cadence verify --gate` joue
// toujours la porte au sha demandé, même quand une vague a enregistré un verdict vert au même sha, sous des commits de plan seuls, avec
// gate.readsPlan ou testReplay déclarés. Le montage pose une vague verte dans le dépôt, dans son parent et deux niveaux au-dessus (les dossiers
// que L397, L652 lisaient), puis lance la vraie commande depuis le dépôt.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { type LotState } from './etat-de-vague.js';
import { VagueSurDisque } from './vague-sur-disque.js';
import { gitRepo, tempDir } from './helpers.js';
import { etatDeLot } from './montage-sans-vague.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
export const PLAN = '.cadence/raf.yaml';

interface Montage {
  /** Fichiers ajoutés au premier commit (chemin → contenu). */
  files?: Record<string, string>;
  /** Lignes ajoutées sous orchestrate: (indentées de deux espaces). */
  gateYaml?: string;
  /** Déclare un testReplay qui écrit « replay » dans le journal. */
  replay?: boolean;
  /** Code de sortie de la commande de tests (défaut 0) : une vague verte au même sha ne cache pas une suite rouge. */
  testsCode?: number;
  /** Nombre de commits de plan seul au-dessus du sha enregistré (défaut 0). */
  planCommits?: number;
}

interface Resultat { code: number; text: string; log: string; sha: string; recorded: string }

/** Une vague verte dont le lot L9 du dépôt a enregistré build et tests au sha `head`, dans le dossier `launch`. */
function vagueVerte(launch: string, repo: string, head: string, mark: string, id: string): void {
  const store = VagueSurDisque.reserve(launch, id);
  if (!store) return;
  store.writeWave({ created: '2026-11-03T08:30:00.000Z', lots: ['p:L9'] } as never);
  const l = etatDeLot({ project: 'p', repo, lot: 'L9', title: 't', visible: false, small: false, model: 'sonnet' as never, readOnlyPlan: false });
  const checks: LotState['checks'] = {
    head, tree: git(repo, 'rev-parse', `${head}^{tree}`),
    runs: [{ label: 'build', command: `echo build >> ${mark}`, code: 0 }, { label: 'tests', command: `echo tests >> ${mark}`, code: 0 }],
  };
  store.writeLot({ ...l, status: 'ready', checks });
}

export async function porte(o: Montage = {}): Promise<Resultat> {
  const haut = tempDir();
  const mid = join(haut, 'projets');
  mkdirSync(mid);
  const repo = gitRepo(mid);
  const mark = join(tempDir(), 'ran.log');
  const replay = o.replay ? `  testReplay: printf '%s\\n' replay {files} >> ${mark}\n` : '';
  const tests = `echo tests >> ${mark}${o.testsCode ? `; exit ${o.testsCode}` : ''}`;
  writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  build: echo build >> ${mark}\n  test: ${tests}\n${replay}${o.gateYaml ?? ''}verify:\n  inPlace: false\n`);
  for (const [p, c] of Object.entries(o.files ?? {})) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), c);
  }
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const recorded = git(repo, 'rev-parse', 'HEAD');
  for (const [i, launch] of [repo, mid, haut].entries()) vagueVerte(launch, repo, recorded, mark, `2026-11-03-083${i}`);
  for (let i = 0; i < (o.planCommits ?? 0); i++) {
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    appendFileSync(join(repo, PLAN), `raf done ${i}\n`);
    git(repo, 'add', PLAN);
    git(repo, 'commit', '-qm', `raf done ${i}`);
  }
  const sha = git(repo, 'rev-parse', 'HEAD');
  const lines: string[] = [];
  const code = await run(['verify', '--gate', '--sha', sha], { cwd: repo, env: {}, out: (l: string) => lines.push(l), err: (l: string) => lines.push(l), now: () => new Date('2026-11-03T12:00:00') });
  return { code, text: lines.join('\n'), log: existsSync(mark) ? readFileSync(mark, 'utf8') : '', sha, recorded };
}

/** La porte entière a été jouée (build puis la commande de tests), sans rejeu restreint ni verdict repris. */
export function porteJouee(r: Resultat): void {
  if (r.log !== 'build\ntests\n') throw new Error(`porte non jouée en entier, journal : ${JSON.stringify(r.log)}\n${r.text}`);
  if (/repris|rejoué|readsPlan/.test(r.text)) throw new Error(`sortie qui parle encore de reprise :\n${r.text}`);
}
