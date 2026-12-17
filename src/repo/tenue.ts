// L956 (D-49) : ce qui tient un dépôt sans être un cadence run — une publication en cours ou un banc —, dit au tour, à cadence suivant, à la bande et au
// panneau : « cadence tenu par la publication 2.0.21 (depuis 15:19, porte a1b2c3d) » ou « cadence tenu par le banc <id> (depuis 14:02, phase) ».
// Vécu 29-11 : 35 min sans run cadence pendant la publication 2.0.20 (banc, puis cadence release refusé deux fois), invisible pour Sylvain.
//
// Une publication n'est pas un processus : ses étapes sont jouées par le lead, l'une après l'autre (docs/releasing.md). Elle laisse donc une marque
// dans le registre commun, `<CADENCE_HOME>/publications/<dépôt>-<empreinte>.json` = { repo, version, since, etape, maj }, que `cadence release`
// pose (et sa porte, `cadence verify --gate`, met à jour) ; la bande la lit là (COLLECTOR de plugins/cadence-hud/hooks/collect.ts, même règle).
// Elle cesse de tenir le dépôt quand le tag v<version> est dans une branche distante (le push de l'étape 4 est fait), ou PUBLICATION_TTL_MS après sa
// dernière étape (une publication abandonnée ne tient pas le dépôt pour toujours).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { bancEnCours, racineBanc } from '../../scripts/verrou-banc.mjs';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

const PUBLICATIONS_DIR = 'publications';
/** Sans étape nouvelle pendant 6 h, une publication ne tient plus le dépôt. */
const PUBLICATION_TTL_MS = 6 * 3600_000;

interface Publication { repo: string; version: string; since: string; etape: string; maj: string }

type Tenue =
  | { par: 'publication'; version: string; since: string; etape: string }
  | { par: 'banc'; id: string; since: string; phase?: string };

const fichierPublication = (home: string, repo: string): string => {
  const abs = resolve(repo);
  return join(home, PUBLICATIONS_DIR, `${basename(abs)}-${createHash('sha1').update(abs).digest('hex').slice(0, 8)}.json`);
};

function lire(f: string): Publication | null {
  try {
    const p = JSON.parse(readFileSync(f, 'utf8')) as Publication;
    return [p.repo, p.version, p.since, p.etape, p.maj].every((x) => typeof x === 'string') ? p : null;
  } catch {
    return null;
  }
}

/** Le tag v<version> est-il dans une branche distante (le push de la publication est fait) ? Tag absent ou git illisible : non. */
export function tagPousse(repo: string, version: string): boolean {
  const r = gitSpawnSync(['branch', '-r', '--contains', `refs/tags/v${version}`], { cwd: repo, encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() !== '';
}

/** La publication ouverte sur `repo`, ou null (aucune, échue, ou poussée). Lecture seule : une marque finie reste, la suivante l'écrase. */
export function publicationEnCours(home: string, repo: string, now: Date): Publication | null {
  const p = lire(fichierPublication(home, repo));
  if (!p || !existsSync(p.repo)) return null;
  const maj = Date.parse(p.maj);
  if (!Number.isFinite(maj) || now.getTime() - maj > PUBLICATION_TTL_MS) return null;
  return tagPousse(p.repo, p.version) ? null : p;
}

/** Pose ou avance la marque de la publication de `version` sur `repo` ; `since` est gardé tant que la même version reste ouverte. */
export function noterPublication(home: string, repo: string, version: string, etape: string, now: Date): void {
  const f = fichierPublication(home, repo);
  const avant = publicationEnCours(home, repo, now);
  const since = avant && avant.version === version ? avant.since : now.toISOString();
  mkdirSync(join(home, PUBLICATIONS_DIR), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ repo: resolve(repo), version, since, etape, maj: now.toISOString() } satisfies Publication));
  renameSync(tmp, f);
}

/** Avance l'étape de la publication ouverte sur `repo` ; rien sans publication ouverte (une porte hors publication ne pose rien). */
export function etapePublication(home: string, repo: string, etape: string, now: Date): void {
  const p = publicationEnCours(home, repo, now);
  if (p) noterPublication(home, repo, p.version, etape, now);
}

/** Le banc de cadence tient le dépôt qui porte un v2 construit (le dépôt mesuré, comme `tourBancLines`), le temps d'un passage. */
function bancSurDepot(root: string, env: NodeJS.ProcessEnv): Tenue | null {
  if (!existsSync(join(root, 'v2', 'bin', 'cadence2.js'))) return null;
  const b = bancEnCours(racineBanc(env));
  return b ? { par: 'banc', id: b.id, since: b.depuis, ...(b.phase ? { phase: b.phase } : {}) } : null;
}

/** Ce qui tient `root` hors des cadence run : la publication ouverte, sinon le banc en cours ; null quand rien. */
export function tenueDuDepot(root: string, home: string, env: NodeJS.ProcessEnv, now: Date): Tenue | null {
  const p = publicationEnCours(home, root, now);
  if (p) return { par: 'publication', version: p.version, since: p.since, etape: p.etape };
  return bancSurDepot(root, env);
}

const PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** « 15:19 », l'heure de Paris d'une date ISO ; « ? » quand elle est illisible. */
export const heureParis = (iso: string): string => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? PARIS.format(t) : '?';
};

/** « tenu par la publication 2.0.21 (depuis 15:19, porte a1b2c3d) », « tenu par le banc <id> (depuis 14:02, juges) » : la même forme partout (L956). */
export function tenueTexte(t: Tenue): string {
  if (t.par === 'publication') return `tenu par la publication ${t.version} (depuis ${heureParis(t.since)}, ${t.etape})`;
  return `tenu par le banc${t.id ? ` ${t.id}` : ''} (depuis ${heureParis(t.since)}, ${t.phase ?? 'en préparation'})`;
}
