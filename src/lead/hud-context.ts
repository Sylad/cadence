import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { cadenceHome } from '../registre/registry.js';

/** Au-delà, le chiffre écrit par la bande est trop vieux pour guider un arrêt (la bande le rafraîchit toutes les 5 s). */
const HUD_CONTEXT_MAX_AGE_MS = 120_000;
/** Un fichier de session plus vieux que cela est ignoré et supprimé à la lecture (une session fermée ne le rafraîchit plus). */
const HUD_CONTEXT_PURGE_MS = 24 * 3600_000;

export interface HudContext {
  cwd: string;
  percent: number;
  tokens: number;
  window: number;
  at: number;
}

/** Un chiffre périmé : son âge (ms), le dernier chiffre publié, et si la session lue est celle de l'appelant (L1223). */
export interface HudStale {
  ageMs: number;
  ctx: HudContext;
  own: boolean;
}

/** Dossier où la bande cadence-hud publie le contexte de chaque session : un fichier `<id de session>.json` par session. */
function hudContextDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(cadenceHome(env), 'hud-context');
}

/** Le nom de fichier d'une session : le même nettoyage que le script d'écriture de la bande (lettres, chiffres, `-`, `_`). */
function hudContextFile(session: string): string {
  return `${session.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
}

function sameFolder(a: string, b: string): boolean {
  const real = (p: string): string => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  return real(a) === real(b);
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Retire les fichiers de plus de 24 h (selon `at`, ou la date du fichier quand `at` manque) ; rend les autres. */
function livingFiles(dir: string, nowMs: number): string[] {
  const kept: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const file = join(dir, name);
    let at: number | undefined;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { at?: unknown };
      if (isNum(raw?.at)) at = raw.at;
    } catch {
      /* illisible : l'âge du fichier décide */
    }
    try {
      at ??= statSync(file).mtimeMs;
      if (nowMs - at > HUD_CONTEXT_PURGE_MS) {
        unlinkSync(file);
        // L1223 : le verrou que le script d'écriture de la bande pose à côté (`<id>.lock`) part avec le fichier
        rmSync(join(dir, `${name.slice(0, -'.json'.length)}.lock`), { force: true });
        continue;
      }
    } catch {
      continue;
    }
    kept.push(file);
  }
  return kept;
}

/** La variable que Claude Code pose dans l'environnement de ses commandes Bash : l'id de la session, nom du fichier que la bande écrit. */
const SESSION_ID_ENV = 'CLAUDE_CODE_SESSION_ID';

/**
 * Le contexte publié par la bande pour la session de l'appelant, dans l'ordre : `session` quand on la désigne, sinon la session de la
 * variable `CLAUDE_CODE_SESSION_ID` ; seulement si elle est absente ET qu'un seul fichier publie pour `cwd`, celui-là (deux sessions
 * d'un même dossier alternent : « la plus récente » donnerait le chiffre de l'autre, d'où le refus). Sinon une raison de ne pas le croire
 * (aucune session, plusieurs, illisible, incomplet, périmé).
 *
 * L1223 (issue #86) : un chiffre PÉRIMÉ porte aussi `stale` — son âge, le dernier chiffre lu, et `own` quand la session lue est celle de
 * l'appelant (`CLAUDE_CODE_SESSION_ID`, ou `--session` qui la nomme) : une session vivante dont le fichier vieillit a un module cadence-hud
 * muet (`/reload-plugins`), pas un contexte au seuil ; une autre session (désignée par --session, ou retenue par le dossier) peut être close.
 */
export function readHudContext(
  env: NodeJS.ProcessEnv,
  nowMs: number,
  target: { cwd: string; session?: string },
): { ok: true; ctx: HudContext } | { ok: false; reason: string; stale?: HudStale } {
  const dir = hudContextDir(env);
  if (!existsSync(dir)) return { ok: false, reason: `${dir} absent (le mod cadence-hud est-il chargé ?)` };
  const files = livingFiles(dir, nowMs);
  let file: string | undefined;
  let unreadable = 0;
  const fromEnv = target.session === undefined && !!env[SESSION_ID_ENV];
  const session = target.session ?? (env[SESSION_ID_ENV] || undefined);
  if (session !== undefined) {
    file = join(dir, hudContextFile(session));
    if (!files.includes(file)) return { ok: false, reason: `aucun contexte publié pour la session ${session}${fromEnv ? ` (variable ${SESSION_ID_ENV})` : ''} (${file} absent ; le mod cadence-hud est-il chargé dans cette session ?)` };
  } else {
    const found: { file: string; at: number }[] = [];
    for (const f of files) {
      try {
        const raw = JSON.parse(readFileSync(f, 'utf8')) as Partial<HudContext>;
        if (typeof raw?.cwd === 'string' && sameFolder(raw.cwd, target.cwd)) found.push({ file: f, at: isNum(raw.at) ? raw.at : -Infinity });
      } catch {
        unreadable++;
      }
    }
    // Un fichier périmé est une session close ou muette, pas une rivale : elle ne compte parmi les candidates que si aucune n'est fraîche.
    const fresh = found.filter((c) => nowMs - c.at <= HUD_CONTEXT_MAX_AGE_MS);
    const candidates = (fresh.length ? fresh : found).map((c) => c.file);
    if (candidates.length > 1) return { ok: false, reason: `plusieurs sessions dans ce dossier (${candidates.map((f) => basename(f, '.json')).join(', ')}) et ${SESSION_ID_ENV} absente : passer --session <id>` };
    file = candidates[0];
    if (!file) {
      const more = unreadable ? ` ; ${unreadable} fichier(s) illisible(s)` : '';
      return { ok: false, reason: `aucune session de la bande ne publie pour ${target.cwd} dans ${dir} (le mod cadence-hud est-il chargé dans cette session ?)${more}` };
    }
  }
  return readContextFile(file, nowMs, session !== undefined && session === (env[SESSION_ID_ENV] || undefined));
}

/** Le fichier retenu, lu : illisible, incomplet, périmé (avec son dernier chiffre, L1223) ou frais. `own` : la session de l'appelant. */
function readContextFile(file: string, nowMs: number, own: boolean): { ok: true; ctx: HudContext } | { ok: false; reason: string; stale?: HudStale } {
  let raw: Partial<HudContext>;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<HudContext>;
  } catch {
    return { ok: false, reason: `${file} illisible` };
  }
  const { cwd, percent, tokens, window, at } = raw;
  if (typeof cwd !== 'string' || ![percent, tokens, window, at].every(isNum)) return { ok: false, reason: `${file} incomplet` };
  const ctx = { cwd, percent: percent as number, tokens: tokens as number, window: window as number, at: at as number };
  const age = nowMs - ctx.at;
  if (age > HUD_CONTEXT_MAX_AGE_MS) return { ok: false, reason: `${file} périmé (${Math.round(age / 1000)} s)`, stale: { ageMs: age, ctx, own } };
  return { ok: true, ctx };
}
