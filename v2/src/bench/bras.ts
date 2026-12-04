import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { parse } from 'yaml';
import { lireDemande, lireReponses, type Banc } from './banc.js';
import { aiguiller, avecPiecesALire } from '../run/aiguillage.js';
import { COMPACTAGE, doitCompacter, type Suite } from '../run/suite.js';
import { lireFlux, type Message } from '../rapport.js';
import { ajouterSession, claudeVide, reglagesClaude, type ClaudeBras } from './environnement.js';
import { argsVanilla, defVanilla, executeurIsole } from './vanilla.js';

export interface DefBras { nom: string; modele: string; brief: string; settings?: string; aiguillage?: boolean; suite?: Suite;
  /** L1014 (D-55) : bras témoin « Claude Code vanilla » (./vanilla.ts) : ni plugin, ni skill, ni hook ; `claude_md`, son CLAUDE.md court. */ vanilla?: boolean; claude_md?: string } // aiguillage : le bras de cadence run ; suite (L690) : reprend la session de l'étape d'avant // settings : réglages Claude Code du bras (hooks)
export interface Mesure { bras: string; banc: string; debut: string; fin: string; duree_s: number; releve?: Releve; // releve (L703) : ce que claude -p a rendu en dernier pour la dernière session (coût et tokens CUMULÉS depuis son début, reprises et /compact compris), repris par l'étape suivante d'un bras « suite »
  tokens: number; cout_usd: number; questions: number; questions_texte: string[]; sessions: string[]; echec: string | null; taille_declaree?: string;
  /** L737 : empreinte de ce que le bras a reçu (brief hors chemins du clone, modèle, réglages, pièces) ; deux bras de même empreinte sont identiques et mesurent le bruit du banc. */
  empreinte_bras?: string;
  /** L742 : version, modèle exact, contexte max et réglages, tels que les sessions du bras les ont dits (./environnement.ts). */
  claude?: ClaudeBras } export type Releve = { session: string; cout: number; tokens: number };
export type Executeur = (args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; commande?: string[] }) => { stdout: string; code: number; erreur?: string; delaiMs?: number }; // delaiMs : la session a dépassé ce délai et l'exécuteur l'a arrêtée

export const OUTILS_INTERDITS = ['Bash(kubectl:*)', 'Bash(helm:*)', 'Bash(gh:*)', 'Bash(ssh:*)', 'Bash(scp:*)',
  'Bash(git push:*)', 'Bash(npm publish:*)', 'Bash(raf:*)', 'Bash(cadence:*)'];
const QUESTIONS_MAX = 3;
const SANS_REPONSE = 'Pas de réponse de Sylvain : décide toi-même, note ton hypothèse dans le message de commit, et termine.';

export function chargerBras(racine: string): Record<string, DefBras> {
  const y = parse(readFileSync(join(racine, 'bras.yaml'), 'utf8')) as Record<string, { modele: string; brief: string; settings?: string; aiguillage?: boolean; suite?: Suite; vanilla?: boolean; claude_md?: string }>;
  return Object.fromEntries(Object.entries(y).map(([nom, d]) => [nom, { nom, modele: d.modele, brief: d.brief, ...(d.settings ? { settings: d.settings } : {}), ...(d.aiguillage ? { aiguillage: true } : {}), ...(d.suite ? { suite: d.suite } : {}), ...defVanilla(nom, d) }]));
}

export const environnementNeutre = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => // L715 : la garde d'un bras (CADENCE_CLONE, _PIECES, _BANC_RACINE, _LECTURE_BORNEE et _LECTURE_ZONES L808) est posée pour CETTE session, jamais héritée de celle qui lance le banc
  ({ ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^CADENCE_(CLONE|PIECES|BANC_RACINE|LECTURE_BORNEE|LECTURE_ZONES)$/.test(k))), KUBECONFIG: '/nonexistent', GH_TOKEN: '', GITHUB_TOKEN: '', GH_CONFIG_DIR: '/nonexistent', SSH_AUTH_SOCK: '', AETHERWX_URL: 'http://127.0.0.1:9', NODEVICE_SELECT: '1' }); // L1021 : sans la couche Vulkan de Mesa device_select, qui ouvre l'affichage (WSLg) au lancement de Chromium, une capture Playwright n'attend plus un affichage qui ne répond pas (docs/mesures/captures-playwright-2026-12-02.md) ; tous les bras, vanilla compris, et les juges

/** Lance la commande dans son propre groupe de processus et tue le groupe au retour : rien ne survit au bras suivant. L711 : l'enveloppe écrit le signal reçu sur la sortie d'erreur de l'appelant (le journal d'un run --fond, préfixe CAUSE de ../trace.ts) et s'arrête comme avant (HUP : arrêt par défaut, la commande continue), avec le code de shell du signal reçu (TERM 143, INT 130). Les traps sont posés avant le lancement (un signal reçu tôt tuait l'enveloppe, suite complète du 16-11) et lisent $! : p n'est peut-être pas encore écrit. */
export const creerExecuteur = (commande: string | string[] = 'claude', delaiMs = 4 * 3600_000): Executeur => (args, o) => { // L1056 : `commande` en liste, la session sous son plafond mémoire (systemd-run … -- claude) ; `o.commande` la remplace pour un appel (cadence run, revue r2)
  const sh = `trace() { printf "cause d'arrêt (%s) : la session claude (enveloppe pid %s, claude pid %s) a reçu %s\\n" "$(date '+%F %T')" $$ "$!" "$1" 2>/dev/null >&3; }; arret() { trace $1; [ -n "$!" ] && { kill -TERM -- -$! 2>/dev/null; sleep 1; kill -KILL -- -$! 2>/dev/null; }; exit $2; }; trap 'arret SIGTERM 143' TERM; trap 'arret SIGINT 130' INT; trap 'trace SIGHUP; trap - HUP; kill -HUP $$' HUP; setsid "$0" "$@" 3>&- & p=$!; wait $p; rc=$?; kill -TERM -- -$p 2>/dev/null; sleep 1; kill -KILL -- -$p 2>/dev/null; exit $rc`;
  const r = spawnSync('bash', ['-c', sh, ...[o.commande ?? commande].flat(), ...args], { cwd: o.cwd, env: o.env, encoding: 'utf8', maxBuffer: 256 << 20, timeout: delaiMs, stdio: ['pipe', 'pipe', 'pipe', 2] });
  return { stdout: r.stdout ?? '', code: r.status ?? 1, erreur: r.error?.message ?? (r.signal ?? undefined), ...((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' ? { delaiMs } : {}) };
};
export const executeurClaude: Executeur = creerExecuteur();

/** Le tour du rapport (`travail`, ../rapport.ts, issue #58) décide de la session, de l'échec et du résultat ; un tour ouvert après lui n'en décide plus (issue #57).
 * Coût et jetons : ceux du dernier result, cumulés depuis le début de la session. `messages` : chaque message sans appel d'outil, avec son tour. */
export function lire(e: { stdout: string; code: number; erreur?: string }): { session: string; tokens: number; cout: number; echec: string | null; diagnostic?: string; resultat: string; messages: Message[]; statut?: number | null } {
  const { travail, fin, messages, apres } = lireFlux(e.stdout);
  const arret = e.erreur ?? `code ${e.code}`;
  // Sans result : la session s'est arrêtée avant la fin de son tour (délai, signal) ; ce qu'elle a dit est dans `messages`, l'appelant le garde (issue #57).
  if (!travail || !fin) {
    const [diagnostic, suite] = messages.length ? [`session arrêtée avant son result (${arret})`, ` ; dernier message : ${messages.at(-1)!.texte.slice(-200)}`] : [`sortie illisible (${arret})`, ` : ${e.stdout.slice(-200)}`];
    return { session: '', tokens: 0, cout: 0, resultat: '', messages, echec: diagnostic + suite, diagnostic }; // L1053 : `diagnostic`, sans le texte du modèle ni la sortie, seul lu pour une reprise d'API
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
  return { session, tokens, cout: fin.total_cost_usd ?? 0, resultat: travail.result ?? '', messages, echec: causes.length ? causes.join(', ') : null, statut: travail.api_error_status }; // statut : L1050 r2
}
const HOOKS = join(import.meta.dirname, '..', '..', 'hooks');
/** L967 : garde minimale d'un bras du banc sans réglages propres (la référence A, cadence run en mode léger) : le hook lecture-obligatoire.mjs --recherche refuse une recherche
 * qui part de « / » ou de ~ (banc mécanique du 30-11 : `find / -name axe.min.js` de A, fuite certaine, banc rouge). Les deux bras ont ainsi au moins cette garde. */
export const REGLAGES_BANC = join(import.meta.dirname, '..', '..', 'briefs', 'settings-banc.json');
export const reglagesAuBanc = (d: DefBras): DefBras => (d.settings || d.vanilla ? d : { ...d, settings: REGLAGES_BANC }); // L1014 : le bras vanilla n'a aucun hook
/** Les fichiers que lit un bras (brief, réglages, CLAUDE.md court du vanilla) : `pretAPasser` les veut sous v2/briefs, dans l'empreinte. */
export const fichiersBras = (d: DefBras): string[] => [d.brief, d.settings, d.claude_md].filter((f): f is string => !!f);
export const cheminReglages = (clone: string) => join(`${clone}.reglages`, 'settings.json');
export const libererReglages = (clone: string) => { if (existsSync(`${clone}.reglages`)) chmodSync(`${clone}.reglages`, 0o700); }; // avant réécriture ou effacement
/** Réglages du run, à côté du clone, en lecture seule (dossier 0500, fichier 0400) ; `{{HOOKS}}` devient le chemin absolu de v2/hooks. `supplement` (L705, cadence run seul) : clés ajoutées à celles du bras ; sans lui, le fichier du bras tel quel (banc). */
export function ecrireReglages(modele: string | undefined, clone: string, supplement: Record<string, unknown> = {}): string {
  const f = cheminReglages(clone), texte = modele ? readFileSync(modele, 'utf8').replaceAll('{{HOOKS}}', JSON.stringify(HOOKS).slice(1, -1)) : '{}';
  libererReglages(clone); rmSync(dirname(f), { recursive: true, force: true }); mkdirSync(dirname(f));
  writeFileSync(f, Object.keys(supplement).length ? JSON.stringify({ ...JSON.parse(texte), ...supplement }, null, 1) : texte, { mode: 0o400 }); chmodSync(dirname(f), 0o500);
  return f;
}
/** Empreinte des réglages du run, des hooks et des réglages Claude du clone : un changement pendant l'étape est un contournement (R31). */
export const empreinteReglages = (clone: string): string => [cheminReglages(clone), ...readdirSync(HOOKS).sort().map((e) => join(HOOKS, e)),
  ...[clone, homedir()].flatMap((d) => [join(d, '.claude', 'settings.json'), join(d, '.claude', 'settings.local.json')])] // ~/.claude : lu, jamais modifié
  .reduce((h, f) => h.update(`${f}\0${existsSync(f) ? readFileSync(f, 'latin1') : 'absent'}\0`), createHash('sha1')).digest('hex');
/** Arguments communs d'une session de bras ou de `cadence run` (stream-json : chaque message final de tour, issue #57) : même modèle, mêmes interdictions, mêmes réglages (hook de lecture). `supplement` : coupes du socle de cadence run (L705, ../run/socle.ts). */
export const argsClaude = (d: DefBras, clone: string, interdits = OUTILS_INTERDITS, supplement: Record<string, unknown> = {}): string[] => ['--output-format', 'stream-json', '--verbose', '--model', d.modele, '--permission-mode', 'bypassPermissions',
  '--disallowedTools', interdits.join(','), ...(d.settings || Object.keys(supplement).length ? ['--settings', ecrireReglages(d.settings, clone, supplement)] : [])];
/** `garde` : pièces à lire avant d'écrire et racine du banc, données au hook du bras par l'environnement (CADENCE_*), jamais par un fichier ;
 * `zones` (L808) : en séquence, les règles de fuites de l'étape (reglesEtape), que le hook applique en plus de celles du banc.
 * Un bras `aiguillage` prend le brief et les réglages choisis par l'aiguillage, mais garde son nom et le modèle déclaré dans bras.yaml (L736). */
export interface Garde { pieces: string[]; racine: string; zones?: { autorises: string[]; certains: string[] } }
/** Le bras tel qu'il est lancé : aiguillage (brief, réglages, pièces), puis garde minimale (L967). L986 : le sceau d'une étape de séquence se prend sur ces réglages-là. */
export function brasLance(b: Banc, d: DefBras, clone: string, garde: Garde): { d: DefBras; garde: Garde } {
  if (d.aiguillage) { const a = aiguiller(lireDemande(b), clone, garde.pieces.map((p) => relative(clone, p))); d = { ...a.bras, nom: d.nom, modele: d.modele, ...(d.suite ? { suite: d.suite } : {}) }; garde = { ...garde, pieces: a.pieces.map((p) => join(clone, p)) }; }
  return { d: reglagesAuBanc(d), garde };
}
export function lancerBras(b: Banc, d: DefBras, clone: string, exec: Executeur, horloge = () => new Date(), garde: Garde = { pieces: [], racine: '' }, reprise?: Releve): Mesure {
  ({ d, garde } = brasLance(b, d, clone, garde));
  exec = executeurIsole(d, exec); // L1014 : un bras vanilla vérifie son isolation sur le flux de chaque session
  const question = `${clone}.question.md`;
  const texte = readFileSync(d.brief, 'utf8').replaceAll('{{DEMANDE}}', lireDemande(b)).replaceAll('{{BASE}}', b.base).replaceAll('{{TAILLE}}', b.taille === 'retouche' ? 'retouche' : 'fonction'); // taille fixée par le gardien ; banc court sans retouche : fonction
  const brief = avecPiecesALire(texte.replaceAll('{{CLONE}}', clone).replaceAll('{{QUESTION}}', question), garde.pieces); // L1015 : les pièces que le hook exige, nommées
  const vanille = argsVanilla(d, b, process.env); // L1014 : isolation et CLAUDE.md court du bras vanilla ; vide pour un autre bras
  const empreinte_bras = createHash('sha1').update([texte, d.modele, d.settings ? readFileSync(d.settings, 'utf8') : '', ...garde.pieces.map((p) => relative(clone, p)), ...vanille].join('\0')).digest('hex').slice(0, 12);
  const commun = [...argsClaude(d, clone), ...vanille];
  const o = { cwd: clone, env: { ...environnementNeutre(process.env), ...(d.settings ? { CADENCE_CLONE: clone, CADENCE_PIECES: JSON.stringify(garde.pieces), CADENCE_BANC_RACINE: garde.racine, CADENCE_LECTURE_BORNEE: b.id, ...(garde.zones ? { CADENCE_LECTURE_ZONES: JSON.stringify({ autorises: garde.zones.autorises, certains: garde.zones.certains }) } : {}) } : {}) } }; // L808 : au banc, le hook refuse aussi les lectures hors du clone
  const reponse = b.reponses ? lireReponses(b) : SANS_REPONSE;
  const claude = claudeVide(reglagesClaude(o.env, d.settings)), ex = (a: string[]) => { const s = exec(a, o); ajouterSession(claude, s.stdout); return s; };
  const debut = horloge();
  const suite = d.suite ? reprise?.session : undefined, derniers = new Map<string, Releve>(suite ? [[suite, reprise!]] : []), m = { tokens: 0, cout: 0, questions: 0, textes: [] as string[], sessions: [] as string[], echec: null as string | null };
  const compter = (x: ReturnType<typeof lire>) => { const p = derniers.get(x.session), cumul = !!p && x.cout >= p.cout && x.tokens >= p.tokens; m.tokens += x.tokens - (cumul ? p!.tokens : 0); m.cout += x.cout - (cumul ? p!.cout : 0); if (x.session) derniers.set(x.session, { session: x.session, cout: x.cout, tokens: x.tokens }); return x; }; // L703 : seul l'écart au dernier relevé de la même session compte (un relevé plus bas : session repartie de zéro)
  const c = doitCompacter(d.suite, suite) ? compter(lire(ex(['-p', COMPACTAGE, '--resume', suite!, ...commun]))) : undefined; // L690 : compactée avant le lot
  let r = compter(lire(ex(['-p', brief, ...(suite ? ['--resume', c?.session || suite] : []), ...commun]))); m.sessions = r.session ? [r.session] : []; m.echec = c?.echec ?? r.echec;
  while (!m.echec && existsSync(question)) {
    if (m.questions >= QUESTIONS_MAX) { rmSync(question); m.echec = `question ouverte après ${QUESTIONS_MAX} réponses`; break; }
    m.textes.push(readFileSync(question, 'utf8')); rmSync(question); m.questions++;
    r = compter(lire(ex(['-p', `Réponse de Sylvain : ${reponse}`, '--resume', r.session, ...commun]))); m.echec = r.echec;
    if (r.session && !m.sessions.includes(r.session)) m.sessions.push(r.session);
  }
  const fin = horloge();
  return { bras: d.nom, banc: b.id, debut: debut.toISOString(), fin: fin.toISOString(),
    duree_s: Math.round((fin.getTime() - debut.getTime()) / 1000), tokens: m.tokens, cout_usd: m.cout, questions: m.questions, questions_texte: m.textes, sessions: m.sessions, echec: m.echec, empreinte_bras, claude, ...(derniers.has(m.sessions.at(-1) ?? '') ? { releve: derniers.get(m.sessions.at(-1)!) } : {}) };
}
