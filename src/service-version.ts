// L984 : la copie de cadence en service (L195, ~/.local/share/cadence/service) ne suit pas seule les publications : `npm run service` refuse
// tout sha qui a des lots non clos dessous. Vécu le 01-12 : le cadence et le raf du PATH de Big-Blue en 2.0.18, la 2.0.22 publiée.
// `lead tour` et `session start` comparent la version en service au dist-tag `latest` du registre et disent ⚠ avec la commande qui la met à jour.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions, distTags } from './release-stable.js';

/** La version de cadence que lance le PATH : la copie en service (L195), sinon une installation npm globale. */
interface ServedCadence {
  kind: 'service' | 'npm';
  name: string;
  version: string;
  /** Le dossier de la copie (lien `service` résolu) ou du paquet installé. */
  dir: string;
  /** Le dépôt de cadence dont la copie en service est un worktree, quand git le dit. */
  repo?: string;
}

/**
 * Racine des copies en service, celle de `npm run service` (scripts/mise-en-service.mjs) ; `CADENCE_SERVICE_ROOT` la déplace (tests :
 * test/setup-env.ts la pose dans le processus, lue aussi quand l'environnement passé est partiel, pour qu'aucun test ne lise la vraie copie ni le registre).
 */
function serviceRoot(env: NodeJS.ProcessEnv): string {
  return env.CADENCE_SERVICE_ROOT || process.env.CADENCE_SERVICE_ROOT || join(env.HOME || homedir(), '.local', 'share', 'cadence');
}

function readPkg(dir: string): { name: string; version: string } | null {
  try {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown; version?: unknown };
    return typeof p.name === 'string' && typeof p.version === 'string' ? { name: p.name, version: p.version } : null;
  } catch {
    return null;
  }
}

/** Le dépôt principal d'un worktree (`git rev-parse --git-common-dir`), ou undefined. */
function mainRepo(dir: string): string | undefined {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000 }).trim();
    return common.endsWith('/.git') ? dirname(common) : undefined;
  } catch {
    return undefined;
  }
}

/** Le dossier du paquet qui exécute ce code (`package.json` est à côté de `src/` comme de `dist/`). */
const ownDir = (): string => dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * La copie en service si `<racine>/service` existe ; sinon le paquet qui tourne s'il vient d'une installation npm (chemin sous `node_modules`) ;
 * null pour un dépôt de travail (rien n'y est « en service »). `{ unreadable }` : la copie existe mais son package.json ne se lit pas.
 */
function servedCadence(env: NodeJS.ProcessEnv, own: string = ownDir()): ServedCadence | { unreadable: string } | null {
  const link = join(serviceRoot(env), 'service');
  if (existsSync(link)) {
    let dir = link;
    try {
      dir = realpathSync(link);
    } catch {
      // lien cassé : existsSync l'aurait dit faux ; on garde le chemin du lien
    }
    const pkg = readPkg(dir);
    if (!pkg) return { unreadable: dir };
    const repo = mainRepo(dir);
    return { kind: 'service', ...pkg, dir, ...(repo ? { repo } : {}) };
  }
  if (!own.split('/').includes('node_modules')) return null;
  const pkg = readPkg(own);
  return pkg ? { kind: 'npm', ...pkg, dir: own } : null;
}

const core = (v: string): string => /^\d+\.\d+\.\d+/.exec(v)?.[0] ?? v;

/** La commande qui met la version lancée à jour sur `latest`. */
function updateCommand(s: ServedCadence, latest: string): string {
  if (s.kind === 'npm') return `npm install -g ${s.name}@${latest}`;
  const service = `git fetch --tags && npm run service -- v${latest}`;
  return s.repo ? `cd ${s.repo} && ${service}` : `${service} (dans le dépôt de cadence)`;
}

/** Les dist-tags du registre ; substituable dans les tests. */
type Tags = (pkg: string, env: NodeJS.ProcessEnv) => Record<string, string> | null;

// une seule question au registre par commande : `session start --all` la pose une fois, pas une par projet
const asked = new Map<string, Record<string, string> | null>();
const registryTags: Tags = (pkg, env) => {
  if (!asked.has(pkg)) asked.set(pkg, distTags(pkg, env));
  return asked.get(pkg) ?? null;
};

/** Oublie les réponses du registre gardées pour la commande (tests : plusieurs commandes dans un même processus). */
export function forgetRegistry(): void {
  asked.clear();
}

/**
 * La ligne de version du tour et de la reprise (L984) : ⚠ et la commande quand la version lancée est en retard sur `latest` ;
 * une ligne sans ⚠ quand elle est à jour, en avance, ou que le registre ne répond pas (dit, jamais tu) ; rien hors service et hors npm.
 */
export function serviceVersionLines(env: NodeJS.ProcessEnv, tags: Tags = registryTags, own?: string): string[] {
  const s = servedCadence(env, own);
  if (!s) return [];
  if ('unreadable' in s) return [`⚠ copie de cadence en service illisible (${s.unreadable}/package.json) : version lancée inconnue`];
  const what = s.kind === 'service' ? 'cadence en service' : 'cadence installé (npm)';
  const latest = tags(s.name, env)?.latest;
  if (!latest) return [`${what} ${s.version} · dernière publiée inconnue (le registre n'a pas répondu à npm view ${s.name} dist-tags)`];
  const cmp = compareVersions(core(s.version), core(latest));
  if (cmp === 0) return [`${what} ${s.version} = dernière publiée`];
  if (cmp > 0) return [`${what} ${s.version}, plus récente que la dernière publiée (${latest})`];
  return [`⚠ ${what} ${s.version}, en retard sur la dernière publiée ${latest} — mettre à jour : ${updateCommand(s, latest)}`];
}
