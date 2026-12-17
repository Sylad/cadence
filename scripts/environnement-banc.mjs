// L1087 (veille #79) : l'environnement Claude Code fixé pour chaque bras du banc, et sa fiche. JavaScript sans dépendance, comme
// scripts/connaissances-run.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src garde la colle seule) ; déclaration : environnement-banc.d.mts.
// Détail : docs/v2/banc.md, « Environnement Claude Code fixé (L1087) ».
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

// Les réglages suivis d'une session (L742), venus de v2/src/bench/environnement.ts, qui les réexporte.
const NOMS_SUIVIS = ['CLAUDE_CODE_EFFORT_LEVEL', 'CLAUDE_EFFORT', 'CLAUDE_CODE_DISABLE_\\w+', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', 'CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CODE_EXPERIMENTAL_\\w+', 'CLAUDE_CODE_SIMPLE', 'CLAUDE_CONFIG_DIR', 'MAX_THINKING_TOKENS',
  'DISABLE_\\w+', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_\\w+_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'ANTHROPIC_BASE_URL'];
/** Variables d'environnement qui changent le coût ou le comportement d'une session (liste fermée : les autres CLAUDE_* sont des identifiants
 * de session, de compte ou de socket, qui changeraient à chaque passage). Les clés et jetons n'y sont jamais. */
export const SUIVIES = new RegExp(`^(${NOMS_SUIVIS.join('|')})$`);
/** Clés des fichiers de réglages qui changent le coût ou le comportement (plus leur bloc `env`, filtré par SUIVIES). */
export const CLES = ['effortLevel', 'model', 'fastMode', 'alwaysThinkingEnabled'];
/** Toujours écrits, même absents, pour que l'absence se lise (demande du propriétaire). */
const ATTENDUES = ['CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES'];

const lireJson = (f) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch { return undefined; } };
const dossierUtilisateur = (env) => env.CLAUDE_CONFIG_DIR ?? join(env.HOME || homedir(), '.claude');
const SOURCE_ADMIN = 'réglages administrés';
/** La variable qui déplace le dossier des réglages administrés (la suite : jamais ceux de la machine). */
export const VARIABLE_ADMIN = 'CADENCE_BANC_REGLAGES_ADMINISTRES';
const DOSSIER_ADMIN = { darwin: '/Library/Application Support/ClaudeCode', win32: 'C:\\Program Files\\ClaudeCode' };
/** Les fichiers de réglages administrés de la machine (managed-settings.json, puis managed-settings.d/*.json triés) : Claude Code les charge dans toute
 * session, même isolée par --setting-sources, et ils priment sur le --settings du banc. Ceux qu'un serveur ou un MDM pousse ne sont pas lus ici. */
function fichiersAdministres(env) {
  const d = env[VARIABLE_ADMIN] || DOSSIER_ADMIN[process.platform] || '/etc/claude-code', sous = join(d, 'managed-settings.d');
  let l = [];
  try { l = readdirSync(sous).filter((f) => f.endsWith('.json')).sort(); } catch { /* pas de dossier .d */ }
  return [[SOURCE_ADMIN, join(d, 'managed-settings.json')], ...l.map((f) => [`${SOURCE_ADMIN} ${f}`, join(sous, f)])];
}
function variablesSuivies(r, source, e) {
  for (const [k, v] of Object.entries(e)) if (SUIVIES.test(k) && v !== undefined) r[`${source}${k}`] = String(v) || '(vide)';
}
/** Ajoute à `r` les clés suivies d'un fichier de réglages et son bloc `env` filtré ; un fichier illisible est dit, un fichier absent n'ajoute rien. */
function reglagesDuFichier(r, source, f) {
  const j = lireJson(f);
  if (j === undefined) { r[source] = `illisible (${f})`; return; }
  for (const k of CLES) if (j?.[k] !== undefined) r[`${source} ${k}`] = typeof j[k] === 'string' ? j[k] : JSON.stringify(j[k]);
  if (j?.env && typeof j.env === 'object') variablesSuivies(r, `${source} env `, j.env);
}
/** Les réglages suivis d'une session : son environnement, les réglages utilisateur (CLAUDE_CONFIG_DIR ou ~/.claude), le fichier de réglages du bras et les
 * réglages administrés de la machine (qui priment sur tous les autres). */
export function reglagesClaude(env, reglagesBras) {
  const r = {};
  variablesSuivies(r, 'env ', env);
  const fichiers = [['réglages utilisateur', join(dossierUtilisateur(env), 'settings.json')], ...(reglagesBras ? [[`réglages du bras ${basename(reglagesBras)}`, reglagesBras]] : []),
    ...fichiersAdministres(env)];
  for (const [source, f] of fichiers) reglagesDuFichier(r, source, f);
  if (!Object.keys(r).some((k) => /EFFORT|effortLevel/.test(k))) r.effort = 'non réglé (défaut de Claude Code)';
  for (const v of ATTENDUES) if (!Object.keys(r).some((k) => k.endsWith(v))) r[`env ${v}`] = 'non posée';
  return r;
}

// ——— La fenêtre de compactage ———
export const VARIABLE_FENETRE = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW';
/** Le défaut de Claude Code est passé vers 400K le 01-12, en -p aussi : le banc pose cette valeur, explicite, dans chaque bras. */
export const FENETRE_BANC = '400000';
/** La clé des réglages suivis qui dit la fenêtre que la session a reçue par le --settings du banc (lu dans le fichier écrit, ou en ligne). */
export const CLE_FENETRE = `fenêtre appliquée (--settings du banc)`;
/** `reglages` (un --settings) avec la fenêtre du banc dans son bloc `env`, posée en dernier : le bloc `env` du --settings l'emporte sur l'environnement
 * du processus et sur les réglages utilisateur et du projet (ordre de Claude Code : utilisateur < projet < local < --settings < administrés) ; une valeur
 * recopiée des réglages utilisateur (reglagesSuivisUtilisateur du vanilla et du témoin) est remplacée. Seuls des réglages administrés la remplaceraient. */
export const avecFenetre = (reglages) => ({ ...reglages, env: { ...(reglages.env ?? {}), [VARIABLE_FENETRE]: FENETRE_BANC } });
/** La fenêtre que porte le dernier --settings des arguments d'une session (chemin d'un fichier ou JSON en ligne), ou null. */
export function fenetreDesArgs(args) {
  const i = args.lastIndexOf('--settings');
  if (i < 0 || i + 1 >= args.length) return null;
  const v = args[i + 1], j = v.trimStart().startsWith('{') ? (() => { try { return JSON.parse(v); } catch { return null; } })() : lireJson(v);
  const f = j?.env?.[VARIABLE_FENETRE];
  return f === undefined || f === null ? null : String(f);
}
const NON_POSEE = 'non posée';
/** Le réglage suivi de la fenêtre d'une session (CLE_FENETRE), lu dans ses arguments : « non posée » quand son --settings n'en porte pas. */
export const reglageFenetre = (args) => ({ [CLE_FENETRE]: fenetreDesArgs(args) ?? NON_POSEE });
/** `args` avec `option` à la fin si elle n'y est pas déjà (--include-hook-events : déjà dans l'isolation du vanilla et du témoin). */
export const avecOption = (args, option) => (args.includes(option) ? args : [...args, option]);
/** La fenêtre d'un bras, lue dans ses réglages suivis : celle des réglages administrés s'ils en posent une (ils priment sur le --settings), sinon celle
 * du --settings du banc, sinon (rapport d'avant L1087) celle des réglages utilisateur, sinon celle de l'environnement, sinon le défaut de Claude Code. */
export function fenetreDe(reglages) {
  const admin = Object.entries(reglages).filter(([k]) => k.startsWith(SOURCE_ADMIN) && k.endsWith(` env ${VARIABLE_FENETRE}`)).at(-1);
  if (admin) return { valeur: admin[1], source: 'réglages administrés, qui priment sur le --settings du banc' };
  const posee = reglages[CLE_FENETRE], utilisateur = reglages[`réglages utilisateur env ${VARIABLE_FENETRE}`], env = reglages[`env ${VARIABLE_FENETRE}`];
  if (posee && posee !== NON_POSEE) return { valeur: posee, source: '--settings du banc' };
  if (utilisateur) return { valeur: utilisateur, source: 'réglages utilisateur, pas le banc' };
  return env ? { valeur: env, source: 'environnement, pas le banc' } : { valeur: 'défaut de Claude Code', source: NON_POSEE };
}

// ——— La version ———
/** Hooks de greffon sautés ou perdus avant 2.1.336 ; is_error posé sur une action non contrôlée en 2.1.337. */
export const VERSION_MIN_BANC = '2.1.337';
const morceaux = (v) => (/^\d+(\.\d+)*$/.test(String(v ?? '')) ? String(v).split('.').map(Number) : null);
/** `v` (« 2.1.337 ») est au moins `min`, composante par composante ; une version illisible (« inconnue », « 2.1.337-beta ») ne l'est jamais. */
export function versionAuMoins(v, min = VERSION_MIN_BANC) {
  const a = morceaux(v), b = morceaux(min);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d > 0; }
  return true;
}
/** Le refus d'un banc lancé sur cette version de Claude Code (`claude --version`, « inconnue » s'il n'a pas répondu), null si elle suffit. */
export function refusVersion(v) {
  if (versionAuMoins(v)) return null;
  if (!morceaux(v)) return `Claude Code sans version lisible (claude --version a rendu « ${v} » : absent du PATH, en échec, ou sans réponse en 30 s) ; le banc exige Claude Code ≥ ${VERSION_MIN_BANC}`;
  return `Claude Code ${v} sur cette machine : le banc exige ≥ ${VERSION_MIN_BANC} (avant 2.1.336, des hooks de greffon sont sautés ou perdus) — mettre Claude Code à jour, puis relancer`;
}

// ——— Le résultat d'une session : jamais le code de sortie ———
/** Un result que Claude Code écrit lui-même quand l'amont tombe (API, réseau, quota) : en tête du texte. */
const AMONT_EN_TETE = /^\s*(?:API Error|Connection (?:error|lost)|Request timed out|No response from API|Claude AI usage limit|You['’]ve hit your [\w-]+(?: [\w-]+)? limit)/i;
/** Les mots d'une panne réseau ou d'une surcharge, n'importe où dans un result que rien ne prouve écrit par le modèle. */
const AMONT_DANS_LE_TEXTE = /\b(?:overloaded\w*|socket hang up|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|rate.?limit\w*|usage limit|529|503)\b/i;
const premiereLigne = (t) => String(t ?? '').trim().split('\n')[0];
const objet = (l) => { try { const j = JSON.parse(l); return j && typeof j === 'object' && !Array.isArray(j) ? [j] : []; } catch { return []; } };
const evenements = (stdout) => String(stdout ?? '').split('\n').flatMap(objet);
/** Le result `texte` est un message que le modèle a écrit : le texte d'un message de l'assistant du fil principal (blocs du même id joints) dont le modèle
 * n'est pas « <synthetic> » (Claude Code écrit ses erreurs d'API et de quota en messages synthétiques), et d'aucun message synthétique. Un message de
 * sous-agent (parent_tool_use_id) ne prouve rien. */
export function ecritParLeModele(stdout, texte) {
  const cible = String(texte ?? '').trim();
  if (!cible) return false;
  const parId = new Map();
  for (const [i, e] of evenements(stdout).entries()) {
    if (e.type !== 'assistant' || e.parent_tool_use_id) continue;
    const id = e.message?.id ?? `#${i}`, m = parId.get(id) ?? { synthetique: e.message?.model === '<synthetic>', blocs: [] };
    const c = e.message?.content;
    m.blocs.push(...(typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && b.text).map((b) => b.text) : []));
    parId.set(id, m);
  }
  const dit = (m) => m.blocs.some((t) => t.trim() === cible) || m.blocs.join('\n').trim() === cible;
  const messages = [...parId.values()];
  return messages.some((m) => !m.synthetique && dit(m)) && !messages.some((m) => m.synthetique && dit(m));
}
/**
 * L'échec d'une session, décidé par le result du tour du rapport (`travail`, lireFlux de v2/src/rapport.ts), jamais par le code de sortie de claude -p :
 * 2.1.337 finit en is_error et code non nul une session qui a rendu son travail après une action non contrôlée (refus d'un hook, outil interdit). Sans
 * result, null est rendu : l'appelant garde son diagnostic (arrêt, signal, délai). La provenance décide, jamais les mots :
 * 1. un subtype d'erreur ou un statut d'API : échec ;
 * 2. un result que le flux prouve écrit par le modèle (ecritParLeModele) : pas d'échec, même en is_error, même s'il commence par « HTTP 503 » ou cite
 *    ECONNRESET (une revue qui parle d'une panne n'est pas une panne) ;
 * 3. sinon (message synthétique de Claude Code, ou flux absent), un is_error est un échec, classé amont quand le texte nomme une panne, où que ce soit ;
 *    sans is_error, seul un texte d'erreur de l'amont en tête en est un.
 */
export function echecDuTravail(travail, stdout) {
  const session = travail.session_id ?? '?', ligne = premiereLigne(travail.result), cite = ligne ? ` (« ${ligne.slice(0, 200)} »)` : '';
  const sous = travail.subtype ?? 'success';
  if (sous !== 'success') return `session ${session} : ${sous}${cite}`;
  const statut = travail.api_error_status;
  if (typeof statut === 'number') return `session ${session} : erreur d'API ${statut}${statut >= 500 || statut === 429 ? ' (réseau ou amont)' : ''}${cite}`;
  if (ecritParLeModele(stdout, travail.result)) return null;
  const amont = AMONT_EN_TETE.test(ligne) || (!!travail.is_error && AMONT_DANS_LE_TEXTE.test(String(travail.result ?? '')));
  if (amont) return `session ${session} : erreur de l'amont (réseau, API ou quota)${cite}`;
  return travail.is_error ? `session ${session} : is_error, result qui n'est pas un message du modèle${cite}` : null;
}
/**
 * La sortie d'une session `claude -p` des bancs de revue (scripts/banc-revue-exhaustivite.mjs, scripts/precision-relecteurs.mjs), lancée en
 * `--output-format stream-json --verbose` pour que la provenance du result se prouve : `json` est le dernier événement result du flux (ou l'objet unique
 * d'un `--output-format json`), `echec` la règle d'echecDuTravail ; `status` n'est cité que quand la sortie n'a pas de result. Sans flux, rien ne prouve
 * qu'un result en is_error vient du modèle : c'est un échec.
 */
export function lireSortie(stdout, status) {
  const texte = String(stdout ?? ''), evs = evenements(texte);
  const json = evs.filter((e) => e.type === 'result').at(-1) ?? (evs.length > 1 ? null : evs[0] ?? objet(texte)[0] ?? null);
  if (!json || typeof json.result !== 'string' || !json.result.trim()) return { json: null, echec: `sortie sans result (code ${status})` };
  return { json, echec: echecDuTravail(json, texte) };
}

// ——— Les hooks de cadence appelés ———
const SOURCE_BRAS = 'réglages du bras', GREFFON_CADENCE = 'greffon cadence';
/** Les hooks de cadence : ceux des réglages que le banc donne au bras (v2/hooks) et ceux du greffon cadence. Les autres ne servent qu'à compter. */
const deCadence = (h) => h.source === SOURCE_BRAS || h.source === GREFFON_CADENCE;
const commandeDe = (h) => String(h?.command ?? h?.url ?? h?.prompt ?? h?.type ?? '?');
/** Les hooks déclarés par un fichier de réglages ou le hooks.json d'un greffon ; un fichier absent ou illisible n'en déclare aucun. */
export function hooksDeclares(fichier, source) {
  const j = lireJson(fichier), parEvenement = j && typeof j.hooks === 'object' && j.hooks ? Object.entries(j.hooks) : [];
  return parEvenement.flatMap(([evenement, groupes]) => (Array.isArray(groupes) ? groupes : []).flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : [])
    .map((h) => ({ source, evenement, matcher: typeof g.matcher === 'string' ? g.matcher : '', commande: commandeDe(h) }))));
}
/** Les hooks que chargent les sessions d'un bras hors greffons, lus dans leurs arguments : le fichier --settings et les réglages administrés (chargés même
 * sous --setting-sources) ; sans --setting-sources (bras non isolé), les réglages de l'utilisateur et du projet (le clone) en plus. À lire AVANT de lancer
 * la session : Claude Code fige ses hooks au démarrage, un fichier changé pendant la session ne dit plus ce qu'elle a chargé. Les greffons viennent du
 * system/init de chaque session (compterHooks). */
export function hooksDuBras(args, clone, env = process.env) {
  const i = args.lastIndexOf('--settings'), f = i < 0 ? '' : String(args[i + 1] ?? '');
  const duBras = !f || f.trimStart().startsWith('{') ? [] : hooksDeclares(f, SOURCE_BRAS);
  const reglages = [...duBras, ...fichiersAdministres(env).flatMap(([, x]) => hooksDeclares(x, SOURCE_ADMIN))];
  if (args.includes('--setting-sources')) return reglages;
  const autres = [[join(dossierUtilisateur(env), 'settings.json'), 'réglages utilisateur'], [join(clone, '.claude', 'settings.json'), 'réglages du projet'],
    [join(clone, '.claude', 'settings.local.json'), 'réglages locaux du projet']];
  return [...reglages, ...autres.flatMap(([x, s]) => hooksDeclares(x, s))];
}
const empreinte = (c) => createHash('sha1').update(c).digest('hex').slice(0, 6);
/** Le script d'une commande et ses arguments jusqu'au premier opérateur du shell (`||`, `&&`, `;`, `|`, redirection) : deux hooks du même script
 * qui ne diffèrent que par un argument gardent deux noms. */
function scriptDe(c) {
  const mots = c.split(/\s+/).map((m) => m.replaceAll('"', '').replaceAll("'", ''));
  const i = mots.findIndex((m) => /\.(?:mjs|cjs|js|sh|py)$/.test(m));
  if (i < 0) return null;
  const suite = mots.slice(i + 1), fin = suite.findIndex((m) => /^(?:\|\|?|&&?|;|\d*[<>].*)$/.test(m) || m.endsWith(';'));
  return [mots[i].split('/').at(-1), ...suite.slice(0, fin < 0 ? suite.length : fin)].join(' ');
}
/** Le nom d'un hook dans la fiche : événement, matcher, et la commande réduite à ce qui la nomme (script ou sous-commande de cadence), puis sa source.
 * Une commande tronquée porte son empreinte : deux commandes longues de même début gardent deux noms. */
export function nomHook(h) {
  const c = h.commande, court = /\bcadence2?\s+(?:claude-hook\s+[\w-]+|bench\s+\w+)/.exec(c)?.[0] ?? scriptDe(c) ?? (c.length > 60 ? `${c.slice(0, 50)}… #${empreinte(c)}` : c);
  return `${h.evenement}${h.matcher && h.matcher !== '*' ? `[${h.matcher}]` : ''} ${court} (${h.source})`;
}
/** Le nom de chaque hook de cadence d'une session : nomHook, suivi de l'empreinte de la commande quand deux commandes différentes donnent le même nom
 * (même script dans deux dossiers), pour que l'une ne passe pas pour l'autre dans la fiche. */
function nomsDeSession(hooks) {
  const commandes = new Map();
  for (const h of hooks) commandes.set(nomHook(h), (commandes.get(nomHook(h)) ?? new Set()).add(h.commande));
  return (h) => (commandes.get(nomHook(h)).size > 1 ? `${nomHook(h)} #${empreinte(h.commande)}` : nomHook(h));
}
/** Le hook est lancé par ce déclenchement du flux : même événement, et un matcher qui accepte la cible (« PreToolUse:Read » : Read). */
export function accepte(h, evenement, nom) {
  if (h.evenement !== evenement) return false;
  const i = nom.indexOf(':');
  if (!h.matcher || h.matcher === '*' || i < 0) return true;
  try { return new RegExp(`^(?:${h.matcher})$`).test(nom.slice(i + 1)); } catch { return h.matcher === nom.slice(i + 1); }
}
/** Les rafales de hook_started : les hooks d'un même déclenchement partent ensemble, sans autre événement entre eux que leurs hook_response. */
function rafales(evs) {
  const r = []; let cour = null;
  for (const e of evs) {
    const started = e.type === 'system' && e.subtype === 'hook_started', response = e.type === 'system' && e.subtype === 'hook_response';
    const nom = String(e.hook_name ?? ''), evenement = String(e.hook_event ?? nom.split(':')[0]);
    if (started && cour && cour.evenement === evenement && cour.nom === nom) cour.n++;
    else if (started) { cour = { evenement, nom, n: 1 }; r.push(cour); } else if (!response) cour = null;
  }
  return r;
}
const estInit = (e) => e.type === 'system' && e.subtype === 'init';
const greffons = (evs) => evs.filter(estInit).flatMap((e) => (Array.isArray(e.plugins) ? e.plugins : []))
  .filter((p) => typeof p?.path === 'string' && p.path !== 'builtin');
const hooksDesGreffons = (evs) => greffons(evs)
  .flatMap((p) => hooksDeclares(join(p.path, 'hooks', 'hooks.json'), p.name === 'cadence' ? GREFFON_CADENCE : `greffon ${p.name ?? '?'}`));
const blocs = (evs, type, bloc) => evs.filter((e) => e.type === type && !e.parent_tool_use_id)
  .flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : [])).filter((b) => b?.type === bloc);
/** Le texte d'un tool_result : sa chaîne, ou ses blocs de texte joints ; '' si un bloc n'est pas du texte (image) ou sans contenu. */
const texteResultat = (b) => (typeof b.content === 'string' ? b.content
  : Array.isArray(b.content) && b.content.every((x) => x?.type === 'text' && typeof x.text === 'string') ? b.content.map((x) => x.text).join('\n') : '');
/** Le résultat d'un appel que la validation d'entrée de Claude Code a refusé (outil inconnu, schéma, « String to replace not found », « File has not been
 * read yet ») : un is_error dont tout le texte est un seul <tool_use_error>…</tool_use_error>. Claude Code le rend AVANT de lancer les hooks PreToolUse
 * (lu dans 2.1.337, revue du 12-12) : cet appel n'attend aucun hook. Sans is_error, ou avec autre chose autour de la balise (sortie d'un Bash en échec,
 * fichier lu), l'appel est un appel ordinaire. */
const refusDeValidation = (b) => b.is_error === true && /^<tool_use_error>(?:(?!<\/?tool_use_error>)[\s\S])*<\/tool_use_error>$/.test(texteResultat(b).trim());
/** Les outils que le fil principal de la session a appelés (un par tool_use, dédoublonné par id ; ceux d'un sous-agent ne comptent pas), avec `rendu` :
 * l'outil a rendu un tool_result sans is_error (PostToolUse ne suit ni un refus ni un échec), et `refuse` : la validation d'entrée l'a refusé avant les
 * hooks (refusDeValidation). */
function outilsAppeles(evs) {
  const resultats = blocs(evs, 'user', 'tool_result'), vus = new Set();
  const ids = (l) => new Set(l.map((b) => b.tool_use_id));
  const rendus = ids(resultats.filter((b) => !b.is_error)), refuses = ids(resultats.filter(refusDeValidation));
  return blocs(evs, 'assistant', 'tool_use').filter((b) => b.name && !(b.id && vus.has(b.id)) && (b.id ? vus.add(b.id) : true))
    .map((b) => ({ nom: String(b.name), rendu: !!b.id && rendus.has(b.id), refuse: !!b.id && refuses.has(b.id) }));
}
/**
 * La session devait appeler ce hook, à coup sûr : PreToolUse si son fil principal a appelé un outil que le matcher accepte et que la validation d'entrée
 * n'a pas refusé (`refuse` : Claude Code rend ce refus avant les hooks) ; PostToolUse si un tel outil a rendu son résultat ; SessionStart sans matcher si
 * elle a démarré (system/init). Tout autre événement (PreCompact, PostToolUseFailure, Notification, Stop, UserPromptSubmit…) n'est jamais attendu : le flux
 * ne dit pas si son déclencheur a eu lieu ; il est compté quand il est appelé.
 */
function attendu(h, outils, demarree) {
  if (h.evenement === 'SessionStart') return demarree && (!h.matcher || h.matcher === '*');
  if (h.evenement !== 'PreToolUse' && h.evenement !== 'PostToolUse') return false;
  return outils.some((o) => (h.evenement === 'PreToolUse' ? !o.refuse : o.rendu) && accepte(h, h.evenement, `${h.evenement}:${o.nom}`));
}
/** Un relevé vide : `sessions` lancées, `sans_init` (sessions sans system/init : ni version ni greffons relevés), `hooks` par nom ; revue L1183 : pour un
 * bras aiguillé, `aiguillees` (sessions aiguillées qui ont reçu des hooks de leurs réglages, compterHooks), présent dès 0 : c'est lui qui dit le bras aiguillé. `commandes` (cleHook) paraît avec le premier hook compté. */
export const releveVide = (aiguille = false) => ({ sessions: 0, sans_init: 0, ...(aiguille ? { aiguillees: 0 } : {}), hooks: {} });
/**
 * Ajoute au relevé d'un bras ce que le flux d'UNE session dit des hooks de cadence ; `declares` : hooksDuBras, lu avant la session. Le flux ne nomme pas la
 * commande d'un hook lancé, seulement son événement et sa cible : une rafale de n hook_started vaut n / k déclenchements complets, k étant le nombre de
 * commandes distinctes, toutes sources comprises (réglages administrés, de l'utilisateur, du projet, greffons), que ce déclenchement lance ; un reste est
 * un déclenchement incomplet. Un hook de l'utilisateur sur le même événement ne masque donc pas un hook de cadence sauté. Contrôle croisé, pour
 * PreToolUse : moins de k hook_started par appel d'outil du fil principal est aussi un incomplet (deux appels en parallèle qui perdent chacun un hook
 * donnent une rafale de k, qui passerait pour un déclenchement complet). Un appel que la validation d'entrée a refusé (<tool_use_error>) n'attend aucun hook. Par hook : `chargees` (sessions qui l'ont chargé), `sessions` (celles qui
 * devaient l'appeler, `attendu`, ou l'ont appelé) et `sessions_appel` (appelé au moins une fois).
 */
export function compterHooks(releve, declares, stdout) {
  const evs = evenements(stdout), vus = new Map(), demarree = evs.some(estInit);
  for (const h of [...declares, ...hooksDesGreffons(evs)]) vus.set([h.source, h.evenement, h.matcher, h.commande].join('\0'), h);
  const tous = [...vus.values()], nom = nomsDeSession(tous.filter(deCadence)), ici = {}, outils = outilsAppeles(evs);
  for (const h of tous.filter(deCadence)) {
    const x = ici[nom(h)] ??= { appels: 0, incomplets: 0, attendu: false, base: nomHook(h), empreinte: empreinte(h.commande) };
    x.attendu ||= attendu(h, outils, demarree);
  }
  const lancesPar = (evenement, cible) => {
    const l = tous.filter((h) => accepte(h, evenement, cible));
    return { k: new Set(l.map((h) => h.commande)).size, noms: [...new Set(l.filter(deCadence).map(nom))] };
  };
  controlePre(ici, outils, lancesPar, compterRafales(ici, evs, lancesPar));
  releve.sessions++; releve.sans_init += demarree ? 0 : 1;
  compterAiguillee(releve, declares);
  for (const x of Object.values(ici)) {
    const c = releve.hooks[cleHook(releve, x.base, x.empreinte)] ??= { ...COMPTE_VIDE };
    c.appels += x.appels; c.incomplets += x.incomplets; c.sessions += x.attendu || x.appels ? 1 : 0; c.sessions_appel += x.appels ? 1 : 0; c.chargees++;
  }
  return releve;
}
const COMPTE_VIDE = { appels: 0, incomplets: 0, sessions: 0, sessions_appel: 0, chargees: 0 };
/**
 * Revue L1183 (second avis) : le nom sous lequel un relevé compte la commande d'empreinte `e` dont nomHook est `base`. Tant qu'une seule commande porte ce
 * nom dans tout le relevé, `base`, et `releve.commandes[base]` garde son empreinte ; dès qu'une seconde paraît, dans la même session ou dans une autre (même
 * script dans deux dossiers), chacune a son nom « base #empreinte » et le compte déjà tenu sous `base` est renommé. Sans cela, deux commandes différentes
 * données chacune à une session passaient pour un seul hook chargé partout. Un compte d'avant (sans empreinte dans `commandes`) ne dit pas sa commande :
 * il reste sous son nom, et reçoit ce qui porte ce nom.
 */
function cleHook(releve, base, e) {
  const { hooks } = releve, propre = `${base} #${e}`, connue = releve.commandes?.[base];
  if (hooks[propre]) return propre;
  if (!hooks[base]) {
    if (Object.keys(hooks).some((n) => n.startsWith(`${base} #`))) return propre;
    releve.commandes = { ...releve.commandes, [base]: e };
    return base;
  }
  if (connue === undefined || connue === e) return base;
  hooks[`${base} #${connue}`] = hooks[base]; delete hooks[base]; delete releve.commandes[base];
  return propre;
}
/** La commande d'un compte de relevé, lue pour une somme : `commandes` la donne pour un nom seul, le nom lui-même quand il finit par « #empreinte ». */
function commandeDuCompte(releve, n) {
  const e = releve.commandes?.[n], m = / #([0-9a-f]{6})$/.exec(n);
  return typeof e === 'string' ? { base: n, e } : m ? { base: n.slice(0, m.index), e: m[1] } : { base: n, e: undefined };
}
/** Revue L1183 : `aiguillees` (présent dès releveVide(true), bras aiguillé) compte les sessions qui ont reçu des hooks de leurs réglages (un --settings
 * illisible n'en déclare aucun). */
function compterAiguillee(releve, declares) {
  if (releve.aiguillees !== undefined && declares.some((h) => h.source === SOURCE_BRAS)) releve.aiguillees++;
}
/** Les rafales de hook_started d'une session, portées au compte de chaque hook de cadence ; rend les hook_started partis par cible et les incomplets déjà comptés. */
function compterRafales(ici, evs, lancesPar) {
  const partis = new Map(), restes = new Set();
  for (const r of rafales(evs)) {
    const { k, noms } = lancesPar(r.evenement, r.nom);
    partis.set(r.nom, (partis.get(r.nom) ?? 0) + r.n);
    for (const n of k ? noms : []) {
      ici[n].appels += Math.floor(r.n / k);
      if (r.n % k) { ici[n].incomplets++; restes.add(`${n}\0${r.nom}`); }
    }
  }
  return { partis, restes };
}
/** Contrôle croisé de PreToolUse : moins de k hook_started par appel d'outil du fil principal est un incomplet, compté une fois par nom et par cible.
 * Un appel refusé par la validation d'entrée (`refuse`) n'en attend aucun : il sort du compte, les hook_started partis restent comptés. */
function controlePre(ici, outils, lancesPar, { partis, restes }) {
  for (const [o, l] of Object.entries(Object.groupBy(outils.filter((x) => !x.refuse), (x) => x.nom))) {
    const cible = `PreToolUse:${o}`, { k, noms } = lancesPar('PreToolUse', cible);
    if ((partis.get(cible) ?? 0) >= k * l.length) continue;
    for (const n of noms) if (!restes.has(`${n}\0${cible}`)) ici[n].incomplets++;
  }
}
/** Somme de deux relevés (bancs, répétitions et étapes d'un même bras) ; sans `autre`, `releve` tel quel (absent s'il l'était). Les deux relevés ne sont pas
 * modifiés. `aiguillees` est gardé dès qu'un des deux le porte, même à 0 (un bras aiguillé dont aucune session n'a reçu ses réglages reste dit aiguillé).
 * Chaque compte est rangé par cleHook : deux commandes de même nom, une par relevé, gardent deux comptes ; la même commande, un seul. */
export function ajouterHooks(releve, autre) {
  if (!autre?.hooks) return releve;
  const somme = { sessions: (releve?.sessions ?? 0) + autre.sessions, sans_init: (releve?.sans_init ?? 0) + autre.sans_init, hooks: {} };
  if (releve?.aiguillees !== undefined || autre.aiguillees !== undefined) somme.aiguillees = (releve?.aiguillees ?? 0) + (autre.aiguillees ?? 0);
  for (const r of [releve, autre]) ajouterComptes(somme, r);
  return somme;
}
/** Les comptes du relevé `r` portés à la somme, chacun sous le nom que cleHook lui donne ; un compte d'avant, sans commande connue, sous son nom. */
function ajouterComptes(somme, r) {
  for (const [n, x] of Object.entries(r?.hooks ?? {})) {
    const { base, e } = commandeDuCompte(r, n), s = somme.hooks[e ? cleHook(somme, base, e) : n] ??= { ...COMPTE_VIDE };
    for (const k of Object.keys(COMPTE_VIDE)) s[k] += x[k] ?? 0;
  }
}
/** Le hook vient du --settings du bras (nomHook finit par la source, puis l'empreinte éventuelle de nomsDeSession). Ces réglages-là sont lus dans les
 * arguments de chaque session, pas dans son system/init : un tel hook absent d'une session n'y a pas été donné, ce n'est pas un chargement raté. */
const donneParLeBras = (n) => new RegExp(` \\(${SOURCE_BRAS}\\)(?: #[0-9a-f]{6})?$`).test(n);
/** L1183 : le bras cadence-run est aiguillé banc par banc (v2/src/run/aiguillage.ts) : mode complet, settings-sequence-v2.json (lecture-obligatoire.mjs) ;
 * mode léger, settings-banc.json (lecture-obligatoire.mjs --recherche). Ses deux hooks sont donc chacun dans une partie des sessions, par construction :
 * « donné à c session(s) sur N », sans ⚠. Revue L1183 : seulement quand `aiguille` (chaque session du relevé était aiguillée et a reçu des hooks de ses
 * réglages) ; sinon (bras non aiguillé, --settings illisible dans une session, relevé d'avant le correctif) « ⚠ chargé dans c session(s) sur N », comme
 * pour un greffon absent du system/init d'une session. */
function chargeHook(n, x, total, aiguille) {
  if (x.chargees >= total) return '';
  return aiguille && donneParLeBras(n) ? `donné à ${x.chargees} session(s) sur ${total} (aiguillage), ` : `⚠ chargé dans ${x.chargees} session(s) sur ${total}, `;
}
function ligneHook(n, x, total, aiguille) {
  const charge = chargeHook(n, x, total, aiguille);
  const sessions = x.sessions_appel < x.sessions ? `⚠ appelé dans ${x.sessions_appel} session(s) sur ${x.sessions}` : `${x.sessions} session(s) sur ${x.sessions}`;
  const appels = x.appels ? `${x.appels} appel(s), ${sessions}` : x.sessions || x.incomplets ? '⚠ jamais appelé' : 'aucun appel attendu ni relevé';
  return `${n} : ${charge}${appels}${x.incomplets ? ` (⚠ ${x.incomplets} déclenchement(s) incomplet(s))` : ''}`;
}
/**
 * La ligne de la fiche pour les hooks de cadence d'un bras. Par hook : ses appels et les sessions qui l'ont appelé sur celles qui le devaient ;
 * « ⚠ jamais appelé » seulement quand une session le devait (ou l'a lancé à moitié) ; « aucun appel attendu ni relevé » quand aucune ne le devait à coup
 * sûr (voir `attendu`) ; « ⚠ chargé dans c session(s) sur N » quand une session du bras ne l'a pas chargé (greffon absent d'une session, ou hook des
 * réglages d'un bras qui n'est pas aiguillé dans chacune de ses sessions) ; « donné à c session(s) sur N (aiguillage) », sans ⚠, pour un hook des réglages
 * du bras que l'aiguillage n'a donné qu'à une partie des sessions (L1183), seulement quand `aiguillees` = `sessions` : chaque session du relevé était
 * aiguillée et a reçu des hooks de ses réglages. Un bras aiguillé (`aiguillees` présent) dont des sessions n'en ont reçu aucun le dit à part, avec ⚠,
 * même quand il ne reste aucun hook à nommer (« aucun chargé ») : c'est justement le cas où tous les --settings étaient illisibles.
 */
export function ligneHooks(bras, releve) {
  if (!releve?.hooks) return `Hooks de cadence (${bras}) : non relevés (sessions sans --include-hook-events, rapport d'avant L1087)`;
  const l = Object.entries(releve.hooks).sort(([a], [b]) => a.localeCompare(b));
  const sansInit = releve.sans_init ? ` ; ⚠ greffons non relevés dans ${releve.sans_init} session(s) sur ${releve.sessions} (sans system/init)` : '';
  const sans = releve.aiguillees === undefined ? 0 : releve.sessions - releve.aiguillees;
  const sansReglages = sans > 0 ? ` ; ⚠ aucun hook des réglages du bras dans ${sans} session(s) sur ${releve.sessions} (bras aiguillé : --settings illisible ou sans hook, ou session relevée avant L1183)` : '';
  const texte = `Hooks de cadence (${bras}) : ${l.map(([n, x]) => ligneHook(n, x, releve.sessions, releve.aiguillees === releve.sessions)).join(' ; ') || 'aucun chargé'}${sansReglages}${sansInit}`;
  return `${texte.includes('⚠') ? '⚠ ' : ''}${texte}`;
}

/**
 * L1184 (revue du 16-12) : ce qui rend le relevé d'un bras invalide comme instrument du banc, même lecture que ligneHooks ; vide quand il est valide.
 * Une session sans system/init ; un hook chargé dans une partie des sessions, sauf un hook des réglages d'un bras aiguillé dont CHAQUE session a reçu des
 * hooks de ses réglages (`aiguillees` = `sessions` : chacune a le hook du mode que l'aiguillage lui a choisi, pas celui des autres) ; un bras aiguillé dont
 * une session n'a reçu aucun hook de ses réglages ; un hook qu'une session devait appeler à coup sûr (`attendu`) et n'a pas appelé.
 */
export function hooksInvalides(releve) {
  const N = releve.sessions, sans = releve.aiguillees === undefined ? 0 : N - releve.aiguillees, aiguille = releve.aiguillees === N;
  return [
    ...(releve.sans_init ? [`${releve.sans_init} session(s) sur ${N} sans system/init, hooks non relevés`] : []),
    ...(sans > 0 ? [`aucun hook des réglages du bras dans ${sans} session(s) sur ${N} (bras aiguillé : --settings illisible ou sans hook)`] : []),
    ...Object.entries(releve.hooks).sort(([x], [y]) => x.localeCompare(y)).flatMap(([n, x]) => [
      ...(x.chargees < N && !(aiguille && donneParLeBras(n)) ? [`hook ${n} chargé dans ${x.chargees} session(s) sur ${N}`] : []),
      ...(x.sessions_appel < x.sessions ? [`hook ${n} appelé dans ${x.sessions_appel} session(s) sur les ${x.sessions} qui le devaient`] : []),
    ]),
  ];
}

// ——— La fiche ———
const sousLeMinimum = (versions) => [...new Set(versions)].filter((v) => !versionAuMoins(v));
/** Les sessions d'un bras dont la version n'a pas été relevée : sans system/init (relevé des hooks), ou aucune version lue ; null quand toutes l'ont dite. */
function versionNonRelevee(n, x) {
  if (x.hooks?.sans_init) return `${x.hooks.sans_init} session(s) sur ${x.hooks.sessions} de ${n}`;
  return x.versions.length ? null : `les sessions de ${n}`;
}
/** Les lignes de la fiche d'environnement d'un passage (L1087) : le minimum de version tenu ou non (lancement et sessions ; une session qui n'a pas dit
 * sa version n'est pas comptée tenue), la fenêtre de compactage appliquée à chaque bras et sa source, celle des réglages utilisateur qu'elle remplace,
 * les hooks de cadence appelés. */
export function lignesEnvironnement(e) {
  const bras = Object.entries(e.bras), sous = sousLeMinimum([e.claude_code, ...bras.flatMap(([, x]) => x.versions)]);
  const muettes = bras.map(([n, x]) => versionNonRelevee(n, x)).filter(Boolean);
  const f = bras.map(([n, x]) => [n, fenetreDe(x.reglages)]), tenue = f.every(([, x]) => x.valeur === FENETRE_BANC && x.source === '--settings du banc');
  const utilisateur = [...new Set(bras.map(([, x]) => x.reglages[`réglages utilisateur env ${VARIABLE_FENETRE}`]).filter(Boolean))];
  const exigee = `Version exigée : Claude Code ≥ ${VERSION_MIN_BANC}`, nonRelevee = muettes.length ? ` ; non relevée dans ${muettes.join(', ')}` : '';
  return [
    sous.length ? `⚠ ${exigee}, NON tenue : ${sous.join(', ')} (lancement ou sessions)${nonRelevee}` : muettes.length ? `⚠ ${exigee}, tenue au lancement${nonRelevee}` : `${exigee}, tenue`,
    tenue ? `Fenêtre de compactage (${VARIABLE_FENETRE}) : ${FENETRE_BANC} dans chaque bras, posée par le --settings du banc`
      : `⚠ Fenêtre de compactage (${VARIABLE_FENETRE}) : ${f.map(([n, x]) => `${n} ${x.valeur} (${x.source})`).join(' ; ')}`,
    ...(utilisateur.length ? [`Fenêtre des réglages utilisateur : ${utilisateur.join(', ')}${tenue ? ', remplacée dans chaque bras par celle du banc' : ''}`] : []),
    ...bras.map(([n, x]) => ligneHooks(n, x.hooks)),
  ];
}
