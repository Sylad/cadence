// L922/t9 (S6) : vérifier que les gardes posées par `cadence init` sont toujours branchées. Vécu : un settings.json de Claude Code réécrit à 141 octets
// sans que personne le voie, le greffon et ses hooks perdus avec lui. La vérification est faite par la CLI, hors du greffon : un réglage vidé a pu
// perdre le greffon lui-même. `cadence init --verifier` la joue ; `lead tour` en reprend les ⚠ pour un dossier dont le cadence.yaml porte `gardes:`.
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { claudeConfigDir, enabledPlugins } from '../session-claude/launch.js';
import { GARDES, gardesFrom } from './gardes-config.js';

/** Une ligne de la vérification : `ok` pour ce qui tient, sinon un ⚠ à corriger ; `info` ne compte pas comme un défaut. */
export interface Constat { niveau: 'ok' | 'warn' | 'info'; texte: string }

/** Les variables d'environnement que `cadence init` propose pour la session du lead (H10, H11) et leur raison. */
export const ENV_PROPOSE: Readonly<Record<string, string>> = Object.freeze({
  CLAUDE_CODE_AUTO_COMPACT_WINDOW: '300000',
  CADENCE_MAX_SESSIONS: '5',
});

/** Les fichiers de réglages du projet et de ses dossiers parents (`.claude/settings.json` et `.local`). */
function reglagesDuDossier(dir: string): string[] {
  const out: string[] = [];
  for (let d = dir; ; d = dirname(d)) {
    out.push(join(d, '.claude', 'settings.json'), join(d, '.claude', 'settings.local.json'));
    if (dirname(d) === d) return out;
  }
}

/** Le fichier de réglages de l'utilisateur : absent, illisible (tronqué), ou son contenu. */
function reglagesUtilisateur(file: string): { etat: 'absent' } | { etat: 'illisible'; octets: number } | { etat: 'ok'; json: { env?: Record<string, unknown> } } {
  if (!existsSync(file)) return { etat: 'absent' };
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { etat: 'illisible', octets: statSync(file).size };
    return { etat: 'ok', json: json as { env?: Record<string, unknown> } };
  } catch {
    return { etat: 'illisible', octets: existsSync(file) ? statSync(file).size : 0 };
  }
}

/** Vrai quand `cadence` est un exécutable d'un dossier du PATH : les hooks du greffon commencent par `command -v cadence`. */
function cadenceSurLePath(env: NodeJS.ProcessEnv): boolean {
  return (env.PATH ?? '').split(delimiter).filter(Boolean).some((d) => {
    try {
      accessSync(join(d, 'cadence'), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/** Les constats de la vérification pour une session lancée dans `dir`. */
export function verifierGardes(dir: string, env: NodeJS.ProcessEnv): Constat[] {
  const user = join(claudeConfigDir(env), 'settings.json');
  const lu = reglagesUtilisateur(user);
  const out: Constat[] = [];
  if (lu.etat === 'illisible') out.push({ niveau: 'warn', texte: `réglages de Claude Code illisibles : ${user} (${lu.octets} octets, tronqué ?) ; le restaurer depuis une copie saine` });
  const actifs = enabledPlugins([user, ...reglagesDuDossier(dir)]).filter((id) => /^cadence@/.test(id));
  out.push(actifs.length
    ? { niveau: 'ok', texte: `greffon cadence activé (${actifs.join(', ')})` }
    : { niveau: 'warn', texte: `greffon cadence activé dans aucun réglage (enabledPlugins de ${user} ou du .claude/ du projet) : les gardes ne tournent pas ; le réactiver : claude plugin install cadence@cadence` });
  out.push(cadenceSurLePath(env)
    ? { niveau: 'ok', texte: 'cadence sur le PATH (les hooks du greffon le lancent)' }
    : { niveau: 'warn', texte: 'cadence absent du PATH : chaque hook du greffon se tait (npm i -g @sylad/cadence)' });
  const { on, faute } = gardesFrom(dir);
  if (faute) out.push({ niveau: 'warn', texte: `réglage gardes: illisible, les gardes non éteintes restent actives : ${faute.split('\n')[0]} ; corriger ce cadence.yaml` });
  out.push({ niveau: 'info', texte: on.size
    ? `gardes : ${GARDES.map((g) => `${g} ${on.has(g) ? 'on' : 'off'}`).join(' · ')}`
    : 'gardes : aucune active (aucune clé gardes: avec « on » dans cadence.yaml)' });
  const envUser = lu.etat === 'ok' && lu.json.env && typeof lu.json.env === 'object' ? lu.json.env : {};
  for (const [k, v] of Object.entries(ENV_PROPOSE)) {
    if (envUser[k] === undefined && env[k] === undefined) out.push({ niveau: 'info', texte: `proposé : « "${k}": "${v}" » dans l'env de ${user}` });
  }
  return out;
}

/** Les ⚠ de la vérification, préfixés pour `lead tour`. */
export const lignesVerification = (dir: string, env: NodeJS.ProcessEnv): string[] =>
  verifierGardes(dir, env).filter((c) => c.niveau === 'warn').map((c) => `⚠ gardes : ${c.texte} (cadence init --verifier)`);
