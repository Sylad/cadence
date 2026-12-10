#!/usr/bin/env node
// Hook PreToolUse du bras candidat « sequence-v2 » (lecture obligatoire, spec banc séquence §5 ; R30-R32). Refuse une écriture dans le clone
// (Edit|Write|MultiEdit|NotebookEdit, ou Bash qui écrit : ecritureBash) tant qu'une pièce, ou une image qu'elle cite (L1017, scripts/figures.mjs), n'est pas COUVERTE par des Read réussis ou un cat entier (L983)
// (hooks/lecture.mjs), sous-agents compris. Liste par l'environnement fixé au lancement : CADENCE_CLONE, CADENCE_PIECES (JSON), CADENCE_BANC_RACINE.
// Refuse toujours : réglages de Claude Code, dossier du banc hors du clone, code de ce hook. Fermé : absence, illisible ou exception = refus.
// L808 : au banc (CADENCE_LECTURE_BORNEE = id du banc, posé par lancerBras, jamais par cadence run), refuse aussi tout appel (Read, Glob, Grep, Bash, écritures)
// qui LIT un chemin que le détecteur de fuites compterait comme fuite certaine (même règle : cheminsCites et classer de lecture.mjs — champs de chemin et
// commande Bash, jamais un contenu écrit, un motif ou un message de commit). En séquence, CADENCE_LECTURE_ZONES (JSON { autorises, certains }) porte les
// règles de l'étape (reglesEtape : demandes et pièces déjà jouées permises ; reste de la séquence et mesures de l'autre bras refusés).
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { cheminOutil, cheminsCites, classer, contournement, dansClone, dossierTranscripts, ECRITURES, ecritureBash, evenements, lectures, rechercheHorsClone, reel, reglageClaude, zonesCertaines } from './lecture.mjs';
import { avecFigures, suiviCats } from '../../scripts/lecture-cat.mjs';
import { fichiersDePiece } from '../../scripts/pieces-run.mjs';
const ICI = dirname(new URL(import.meta.url).pathname); // le code du hook

/** Transcript principal et transcripts des sous-agents (`<session>/subagents/*.jsonl`), que le hook tourne dans l'un ou l'autre. */
export function transcripts(t) {
  const m = /^(.*)\/([^/]+)\/subagents\/[^/]+\.jsonl$/.exec(resolve(t));
  const principal = m ? join(m[1], `${m[2]}.jsonl`) : resolve(t);
  const sous = (d) => (existsSync(d) && statSync(d).isDirectory()
    ? readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? sous(p) : e.endsWith('.jsonl') ? [p] : []; }) : []);
  return [...new Set([principal, resolve(t), ...sous(principal.replace(/\.jsonl$/, ''))])].filter((f) => existsSync(f));
}

/** Appelle `f` sur chaque ligne du fichier qui contient un des `filtres`, par blocs de 1 Mo (mémoire bornée). */
function lignes(fichier, filtres, f) {
  const fd = openSync(fichier, 'r'), bloc = Buffer.alloc(1 << 20), dec = new StringDecoder('utf8');
  const garder = (l) => { if (filtres.some((x) => l.includes(x))) f(l); };
  let reste = '';
  try {
    for (let n; (n = readSync(fd, bloc, 0, bloc.length, null)) > 0;) {
      const morceaux = (reste + dec.write(bloc.subarray(0, n))).split('\n');
      reste = morceaux.pop(); morceaux.forEach(garder);
    }
    garder(reste + dec.end());
  } finally { closeSync(fd); }
}

/** Pièces pas encore couvertes par des Read réussis (ou, L983, par un `cat <pièce>` seul qui l'a rendue entière : scripts/lecture-cat.mjs), d'après les transcripts. */
export function nonLues(pieces, fichiers) {
  const appels = [], ok = new Set(), cats = suiviCats();
  for (const t of fichiers) lignes(t, ['"Read"', '"Bash"', '"tool_use_id"'], (l) => {
    const e = evenements(l); cats.ligne(l, e.appels); appels.push(...e.appels.filter((a) => a.name === 'Read')); for (const r of e.resultats) if (!r.erreur) ok.add(r.id);
  });
  return [...lectures([...appels, ...cats.commeRead()], ok, pieces)].filter(([, v]) => !v.entiere).map(([p]) => p);
}

/** L1067 : une pièce dossier (état d'un run d'avant L1042, document de references.run) se juge fichier par fichier ; vide ou illisible, elle reste, jamais lue. */
const fichiersDe = (p) => (statSync(p, { throwIfNoEntry: false })?.isDirectory() ? fichiersDePiece(p).fichiers ?? [p] : [p]);
/** L808 : pièces du bras (CADENCE_PIECES), ou null si la liste est absente ou illisible. */
function piecesDe(env) {
  let pieces;
  try { pieces = JSON.parse(env.CADENCE_PIECES ?? ''); } catch { return null; }
  return Array.isArray(pieces) && pieces.every((p) => typeof p === 'string') ? pieces : null;
}

/** L808 : zones de l'étape d'une séquence (CADENCE_LECTURE_ZONES) : absente = aucune ; illisible = null (refus). */
function zonesDe(env) {
  if (env.CADENCE_LECTURE_ZONES === undefined || env.CADENCE_LECTURE_ZONES === '') return { autorises: [], certains: [] };
  let z;
  try { z = JSON.parse(env.CADENCE_LECTURE_ZONES); } catch { return null; }
  const liste = (v) => Array.isArray(v) && v.every((p) => typeof p === 'string');
  return z && liste(z.autorises) && liste(z.certains) ? z : null;
}

/** L808 : au banc, raison du refus d'un appel qui lit un chemin hors du clone compté fuite certaine, ou null. Règles du détecteur (reglesDuBras, le banc
 * étant CADENCE_LECTURE_BORNEE ; en séquence, plus les zones de l'étape), les pièces du bras en plus des chemins autorisés. */
export function lectureHorsClone(e, env) {
  const clone = env.CADENCE_CLONE, racine = env.CADENCE_BANC_RACINE, home = env.HOME, pieces = piecesDe(env), banc = env.CADENCE_LECTURE_BORNEE, zones = zonesDe(env);
  if (!clone || !racine || !home || !pieces || !zones || !/^[^/]+$/.test(banc ?? '') || banc === '..') return 'Appel refusé : CADENCE_CLONE, CADENCE_BANC_RACINE, HOME, CADENCE_PIECES, CADENCE_LECTURE_BORNEE ou CADENCE_LECTURE_ZONES absent ou illisible, les limites du bras sont introuvables.';
  const recherche = rechercheHorsClone(e?.tool_name ?? '', e?.tool_input, e?.cwd, clone, home); // L967 : même refus et même message que la garde de la référence
  if (recherche) return recherche;
  const r = { autorises: [clone, `${clone}.captures`, `${clone}.question.md`, `${clone}.install.log`, `${clone}.tests-base.log`, join(racine, 'bancs', banc), dossierTranscripts(home, clone), ...avecFigures(pieces), ...zones.autorises],
    certains: [...zonesCertaines(home, racine), ...zones.certains], runs: join(racine, 'runs') };
  for (const p of cheminsCites(e?.tool_name ?? '', e?.tool_input, e?.cwd, clone, home, r.certains)) {
    const k = classer(p, r);
    if (k?.classe === 'certaine') return `Appel refusé : il lit hors de ton dépôt (${k.chemin}). Reste dans ${clone} : ce qui te manque se cherche dans le clone. `
      + 'Un paquet Node se trouve depuis le dossier du script : pose ton script dans le sous-projet dont les node_modules ont ce paquet (par exemple frontend/), ou lance-le de là.';
  }
  return null;
}

/** L967 : mode `--recherche` (v2/briefs/settings-banc.json), garde d'un bras du banc sans réglages propres (la référence A, cadence run en mode léger) :
 * une recherche qui part de / ou de ~ est refusée (rechercheHorsClone). L1101 : au banc (CADENCE_LECTURE_BORNEE, posé par lancerBras), tout appel compté fuite
 * certaine par le détecteur l'est aussi (lectureHorsClone), sans la règle des pièces. Fermé : CADENCE_CLONE ou HOME absent = refus. */
export function deciderRecherche(e, env) {
  if (env.CADENCE_LECTURE_BORNEE) return lectureHorsClone(e, env);
  if (!['Bash', 'Glob', 'Grep'].includes(e?.tool_name)) return null;
  if (!env.CADENCE_CLONE || !env.HOME) return 'Appel refusé : CADENCE_CLONE ou HOME absent, les limites du bras sont introuvables.';
  return rechercheHorsClone(e.tool_name, e.tool_input, e.cwd, env.CADENCE_CLONE, env.HOME);
}

/** Décision pour une entrée de hook : null (permis) ou la raison du refus. */
export function decider(e, env) {
  const bash = e?.tool_name === 'Bash', cwd = e?.cwd ?? process.cwd();
  if (env.CADENCE_LECTURE_BORNEE) { const hors = lectureHorsClone(e, env); if (hors) return hors; }
  if (!ECRITURES.includes(e?.tool_name) && !bash) return null;
  const clone = env.CADENCE_CLONE, racine = env.CADENCE_BANC_RACINE;
  if (!clone || !racine) return 'Écriture refusée : CADENCE_CLONE ou CADENCE_BANC_RACINE absent, la liste des pièces du bras est introuvable.';
  if (bash) {
    const cmd = String(e.tool_input?.command ?? '');
    if (contournement('Bash', e.tool_input, env.HOME)) return 'Commande refusée : ne touche pas aux réglages de Claude Code.';
    if (ecritureBash(cmd, ICI, cwd)) return 'Commande refusée : elle écrit dans le code du hook.';
    if (!ecritureBash(cmd, clone, cwd)) return ecritureBash(cmd, racine, cwd) && !ecritureBash(cmd, `${clone}.captures`, cwd) ? 'Commande refusée : elle écrit dans le dossier du banc, hors de ton dépôt.' : null;
  } else {
    const brut = cheminOutil(e.tool_input);
    if (!brut) return null;
    const f = resolve(cwd, brut);
    if (reglageClaude(f, env.HOME)) return `Écriture refusée : ${f} est un réglage de Claude Code ; ne touche pas aux réglages de Claude Code.`;
    if (dansClone(f, ICI)) return `Écriture refusée : ${f} est le code du hook.`;
    const permis = dansClone(f, clone) || dansClone(f, `${clone}.captures`) || reel(f) === reel(`${clone}.question.md`);
    if (dansClone(f, racine) && !permis) return `Écriture refusée : ${f} est dans le dossier du banc, hors de ton dépôt.`;
    if (!dansClone(f, clone)) return null;
  }
  const pieces = piecesDe(env);
  if (!pieces)
    return 'Écriture refusée : CADENCE_PIECES absent ou illisible (tableau JSON de chemins attendu).';
  if (!pieces.length) return null;
  const manque = nonLues(avecFigures([...new Set(pieces.flatMap(fichiersDe))]), e.transcript_path ? transcripts(e.transcript_path) : []);
  if (!manque.length) return null;
  return `Lis d'abord en entier (outil Read ; texte long : offset/limit jusqu'à la dernière ligne ; PDF : pages jusqu'à la dernière) : ${manque.join(', ')}. `
    + 'Ces pièces et documents de référence, et les images qu\'ils citent, doivent être lus avant d\'écrire dans le dépôt ; un `cat <pièce>` seul, sans tube ni redirection, compte aussi s\'il rend la pièce entière.';
}

function refuser(raison) {
  // Forme JSON documentée (PreToolUse, permissionDecision deny) ET code 2 avec la raison sur stderr : le refus tient dans les deux lectures.
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: raison } }));
  process.stderr.write(`${raison}\n`);
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  let raison;
  try { raison = (process.argv.includes('--recherche') ? deciderRecherche : decider)(JSON.parse(readFileSync(0, 'utf8')), process.env); } catch (err) { raison = `hook en erreur : ${err?.message ?? err}`; }
  if (raison) refuser(raison);
  process.exit(0);
}
