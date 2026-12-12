import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Suite } from '../run/suite.js';
import { lireFlux, type Message } from '../rapport.js';
import { jetonsDeSession, type Jetons } from '../../../scripts/jetons-session.mjs'; // L820 : les jetons de la session, pour cadence perf
export { noterPasse } from '../../../scripts/jetons-session.mjs';

// Le lancement d'une session claude -p : `cadence run` (../run/run.ts) et le banc (../bench/bras.ts) le partagent ; ce module n'importe rien du banc.

export interface DefBras { nom: string; modele: string; brief: string; settings?: string; aiguillage?: boolean; suite?: Suite;
  /** Bras vanilla (../bench/vanilla.ts) ou témoin (../bench/temoin.ts) ; `claude_md`, leur CLAUDE.md. */ vanilla?: boolean; claude_md?: string; temoin?: boolean; connaissances?: boolean; perimetre?: boolean } // aiguillage : le bras de cadence run ; connaissances (L1016) : les connaissances du clone après la demande, comme cadence run ; perimetre (L1090) : la consigne de périmètre après elles, banc seul ; suite : reprend la session de l'étape d'avant // settings : réglages Claude Code du bras (hooks)
export type Executeur = (args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; commande?: string[] }) => { stdout: string; code: number; erreur?: string; delaiMs?: number }; // delaiMs : la session a dépassé ce délai et l'exécuteur l'a arrêtée

export const OUTILS_INTERDITS = ['Bash(kubectl:*)', 'Bash(helm:*)', 'Bash(gh:*)', 'Bash(ssh:*)', 'Bash(scp:*)',
  'Bash(git push:*)', 'Bash(npm publish:*)', 'Bash(raf:*)', 'Bash(cadence:*)'];

/** Lance la commande dans son propre groupe de processus et tue le groupe au retour : rien ne survit au bras suivant. L'enveloppe écrit le signal reçu sur la sortie d'erreur de l'appelant (le journal d'un run --fond, préfixe CAUSE de ../trace.ts) et s'arrête comme elle le ferait sans trap (HUP : arrêt par défaut, la commande continue), avec le code de shell du signal reçu (TERM 143, INT 130). Les traps sont posés avant le lancement (sinon un signal reçu tôt tue l'enveloppe sans trace) et lisent $! : p n'est peut-être pas encore écrit. */
export const creerExecuteur = (commande: string | string[] = 'claude', delaiMs = 4 * 3600_000): Executeur => (args, o) => { // `commande` en liste : la session sous son plafond mémoire (systemd-run … -- claude) ; `o.commande` la remplace pour un appel (cadence run)
  const sh = `trace() { printf "cause d'arrêt (%s) : la session claude (enveloppe pid %s, claude pid %s) a reçu %s\\n" "$(date '+%F %T')" $$ "$!" "$1" 2>/dev/null >&3; }; arret() { trace $1; [ -n "$!" ] && { kill -TERM -- -$! 2>/dev/null; sleep 1; kill -KILL -- -$! 2>/dev/null; }; exit $2; }; trap 'arret SIGTERM 143' TERM; trap 'arret SIGINT 130' INT; trap 'trace SIGHUP; trap - HUP; kill -HUP $$' HUP; setsid "$0" "$@" 3>&- & p=$!; wait $p; rc=$?; kill -TERM -- -$p 2>/dev/null; sleep 1; kill -KILL -- -$p 2>/dev/null; exit $rc`;
  const r = spawnSync('bash', ['-c', sh, ...[o.commande ?? commande].flat(), ...args], { cwd: o.cwd, env: o.env, encoding: 'utf8', maxBuffer: 256 << 20, timeout: delaiMs, stdio: ['pipe', 'pipe', 'pipe', 2] });
  return { stdout: r.stdout ?? '', code: r.status ?? 1, erreur: r.error?.message ?? (r.signal ?? undefined), ...((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' ? { delaiMs } : {}) };
};

/** Ce que `lire` rend d'une session ; `jetons` (L820) : le détail des jetons et la part des agents de revue, absent sans result. */
interface Lecture { session: string; tokens: number; cout: number; echec: string | null; diagnostic?: string; resultat: string; messages: Message[]; statut?: number | null; jetons?: Jetons }

/** Le tour du rapport (`travail`, ../rapport.ts, issue #58) décide de la session, de l'échec et du résultat ; un tour ouvert après lui n'en décide plus (issue #57).
 * Coût et jetons : ceux du dernier result, cumulés depuis le début de la session. `messages` : chaque message sans appel d'outil, avec son tour. */
export function lire(e: { stdout: string; code: number; erreur?: string }): Lecture {
  const { travail, fin, messages, apres } = lireFlux(e.stdout);
  const arret = e.erreur ?? `code ${e.code}`;
  // Sans result : la session s'est arrêtée avant la fin de son tour (délai, signal) ; ce qu'elle a dit est dans `messages`, l'appelant le garde (issue #57).
  if (!travail || !fin) {
    const [diagnostic, suite] = messages.length ? [`session arrêtée avant son result (${arret})`, ` ; dernier message : ${messages.at(-1)!.texte.slice(-200)}`] : [`sortie illisible (${arret})`, ` : ${e.stdout.slice(-200)}`];
    return { session: '', tokens: 0, cout: 0, resultat: '', messages, echec: diagnostic + suite, diagnostic }; // `diagnostic`, sans le texte du modèle ni la sortie, seul lu pour une reprise d'API
  }
  const tokens = Object.values(fin.modelUsage ?? {}).reduce((n, u) =>
    n + (u.inputTokens ?? 0) + (u.outputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0), 0);
  const session = travail.session_id ?? fin.session_id ?? '';
  const travailFini = !travail.is_error && (travail.subtype === undefined || travail.subtype === 'success');
  const causes: string[] = [];
  if (!session) causes.push('session_id absent');
  // Une erreur d'API dans claude -p a la forme `is_error: true, subtype: 'success'` : le détail dit « erreur » et cite le texte, jamais « success ».
  if (!travailFini) {
    const nature = travail.subtype && travail.subtype !== 'success' ? travail.subtype : 'erreur';
    causes.push(`session ${session || '?'} : ${nature}${travail.result?.trim() ? ` (« ${travail.result.trim().split('\n')[0]} »)` : ''}`);
  }
  // Le code de sortie est celui du dernier tour : il ne compte que si le travail n'a pas fini, ou si aucun tour n'a commencé après lui.
  if (e.code !== 0 && (!travailFini || !apres)) causes.push(`code ${e.code}${e.erreur ? ` (${e.erreur})` : ''}`);
  return { session, tokens, cout: fin.total_cost_usd ?? 0, resultat: travail.result ?? '', messages, echec: causes.join(', ') || null, statut: travail.api_error_status, jetons: jetonsDeSession(fin.modelUsage, e.stdout) }; // statut : le statut HTTP d'une erreur d'API
}
const fusion = (f: Record<string, unknown>, s: Record<string, unknown>) => // le bloc env fusionné, jamais remplacé (revue L946)
  ({ ...f, ...s, ...(f.env && s.env ? { env: { ...f.env as object, ...s.env as object } } : {}) });
export const HOOKS = join(import.meta.dirname, '..', '..', 'hooks');
export const cheminReglages = (clone: string) => join(`${clone}.reglages`, 'settings.json');
export const libererReglages = (clone: string) => { if (existsSync(`${clone}.reglages`)) chmodSync(`${clone}.reglages`, 0o700); }; // avant réécriture ou effacement
/** Réglages du run, à côté du clone, en lecture seule (dossier 0500, fichier 0400) ; `{{HOOKS}}` devient le chemin absolu de v2/hooks. `supplement` (cadence run, témoin) : clés ajoutées, `env` fusionné ; sans lui, le fichier du bras tel quel (banc). */
export function ecrireReglages(modele: string | undefined, clone: string, supplement: Record<string, unknown> = {}): string {
  const f = cheminReglages(clone), texte = modele ? readFileSync(modele, 'utf8').replaceAll('{{HOOKS}}', JSON.stringify(HOOKS).slice(1, -1)) : '{}';
  libererReglages(clone); rmSync(dirname(f), { recursive: true, force: true }); mkdirSync(dirname(f));
  writeFileSync(f, Object.keys(supplement).length ? JSON.stringify(fusion(JSON.parse(texte), supplement), null, 1) : texte, { mode: 0o400 }); chmodSync(dirname(f), 0o500);
  return f;
}
/** Arguments communs d'une session de bras ou de `cadence run` (stream-json : chaque message final de tour, issue #57) : même modèle, mêmes interdictions, mêmes réglages (hook de lecture). `supplement` : coupes du socle de cadence run (../run/socle.ts). */
export const argsClaude = (d: DefBras, clone: string, interdits = OUTILS_INTERDITS, supplement: Record<string, unknown> = {}): string[] => ['--output-format', 'stream-json', '--verbose', '--model', d.modele, '--permission-mode', 'bypassPermissions',
  '--disallowedTools', interdits.join(','), ...(d.settings || Object.keys(supplement).length ? ['--settings', ecrireReglages(d.settings, clone, supplement)] : [])];
