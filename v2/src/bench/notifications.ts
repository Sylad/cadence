import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// L1074 : les sessions des bras et des juges héritent des hooks de l'utilisateur (réglages, mods). Le 05-12, un hook de notification a envoyé
// « === FINI === » sur Discord pendant un banc. Aucun réglage de Claude Code ne coupe les seuls hooks de l'utilisateur (disableAllHooks coupe aussi
// ceux du banc ; --setting-sources sans « user » retire aussi CLAUDE.md, skills et greffons de l'utilisateur, ce que le bras A doit garder) :
// le banc pose donc VARIABLE_BANC dans l'environnement de chaque session, que le hook de l'utilisateur teste pour se taire (docs/v2/banc.md).

/** Posée à « 1 » dans l'environnement de toute session lancée par le banc (bras et juges), jamais dans celle d'un `cadence run`. */
export const VARIABLE_BANC = 'CADENCE_BANC';
/** Les évènements où un hook prévient l'humain : fin de session ou de tour, notification. */
export const EVENEMENTS_NOTIFICATION = ['Notification', 'Stop', 'SubagentStop', 'SessionEnd'];

type Hook = { type?: string; command?: string };
const reglagesUtilisateur = (env: NodeJS.ProcessEnv) => join(env.CLAUDE_CONFIG_DIR ?? join(env.HOME || homedir(), '.claude'), 'settings.json');

/** Le hook teste la variable : dans sa commande, ou dans un fichier qu'elle nomme (`bash ~/.claude/hooks/notif.sh`, `node "$HOME/x.mjs"`, `"$HOME"/x.sh` : $HOME, ${HOME}, ~ développés, guillemets retirés). */
function testeLaVariable(commande: string, env: NodeJS.ProcessEnv): boolean {
  if (commande.includes(VARIABLE_BANC)) return true;
  const home = env.HOME || homedir();
  const fichiers = commande.replace(/\$\{HOME\}|\$HOME(?!\w)/g, () => home).replace(/(^|[\s;|&()<>=])~(?=\/)/g, (_, avant: string) => avant + home).replace(/["'`]/g, '').split(/[\s;|&()<>]+/);
  return fichiers.filter((m) => m.startsWith('/')).some((f) => {
    try { return existsSync(f) && statSync(f).isFile() && statSync(f).size < 1 << 20 && readFileSync(f, 'utf8').includes(VARIABLE_BANC); } catch { return false; }
  });
}

/** Les hooks de notification des réglages utilisateur qui ne testent pas VARIABLE_BANC : `Stop : <commande>`. Réglages illisibles ou absents : aucun. */
export function hooksNonNeutralises(env: NodeJS.ProcessEnv): string[] {
  let j: { hooks?: Record<string, { hooks?: Hook[] }[]> };
  try { j = JSON.parse(readFileSync(reglagesUtilisateur(env), 'utf8')) as typeof j; } catch { return []; }
  const commandes = (ev: string) => (Array.isArray(j.hooks?.[ev]) ? j.hooks[ev] : []).flatMap((m) => (Array.isArray(m?.hooks) ? m.hooks : []))
    .map((h) => h?.command).filter((c): c is string => typeof c === 'string');
  return EVENEMENTS_NOTIFICATION.flatMap((ev) => commandes(ev).filter((c) => !testeLaVariable(c, env))
    .map((c) => `${ev} : ${c.length > 80 ? `${c.slice(0, 79)}…` : c}`));
}

/** La ligne ⚠ écrite au lancement d'un passage (banc ou séquence) quand un hook de notification de l'utilisateur partirait pendant le banc ; null sinon. */
export function ligneHooksNotification(env: NodeJS.ProcessEnv): string | null {
  const h = hooksNonNeutralises(env);
  if (!h.length) return null;
  const ou = reglagesUtilisateur(env);
  return `⚠ hook de notification de l'utilisateur qui ne teste pas ${VARIABLE_BANC} (${ou}) : il partira pendant le banc — ${h.join(' ; ')} ; `
    + `ajouter en tête : [ -n "$${VARIABLE_BANC}" ] && exit 0 (docs/v2/banc.md, « Hooks de l'utilisateur pendant un banc »)`;
}
/** Écrit la ligne de ligneHooksNotification, s'il y en a une. */
export const signalerHooksNotification = (env: NodeJS.ProcessEnv, out: (l: string) => void): void => { const l = ligneHooksNotification(env); if (l) out(l); };
