// L1088 (veille #79, proposition 1) : avant de faire compter au hook de lecture intégrale (v2/hooks/lecture-obligatoire.mjs) les seuls Read
// faits depuis la dernière compaction, mesurer sur des transcripts déjà là (les sessions rapatriées par L1084, eval/<passage>/transcripts/)
// combien d'écritures suivent une compaction sans relecture des documents de référence. Depuis Claude Code 2.1.333, les résultats d'outils
// ne sont plus rattachés après compaction : une pièce lue avant n'est plus dans le contexte de celui qui écrit. Si le compte est 0, le lot tombe.
//
// Un FIL est un transcript (session principale, ou un sous-agent sous `<session>/subagents/`, dont toutes les lignes portent isSidechain) :
// chacun a son contexte et ses compactions (`{"type":"system","subtype":"compact_boundary"}`). Une écriture dans le dossier de départ du fil
// (Edit, Write, MultiEdit, NotebookEdit réussi ; Bash qui écrit, ecritureBash, avec un résultat non refusé par un hook ; sans résultat, rien
// n'a eu lieu), faite après la k-ième compaction, est SANS RELECTURE quand une pièce LUE AVANT cette compaction (au moins un Read réussi ou un
// `cat <pièce>` seul) n'est pas couverte en entier par les Read (ou cat entiers) faits depuis. Une pièce jamais lue avant ne compte pas : ce
// n'est pas la compaction qui l'a retirée du contexte. Une lecture ne compte que si son résultat est écrit avant l'appel jugé (Read et Edit du
// même tour : l'Edit a été décidé sans la pièce) ; une écriture de la pièce depuis la compaction rend caducs les Read d'avant.
//
// Couverture : le nombre de lignes est celui que la session a vu (`toolUseResult.file.totalLines` du dernier Read de la pièce ; un Read qui en a
// vu un autre lisait une autre version), sinon celui du fichier ici. Sans l'un ni l'autre (session d'une autre machine, pièce absente ici), ou
// pour un cat dont la sortie diffère du fichier ici (la pièce a pu changer depuis), la pièce est INCONNUE : l'écriture est comptée
// « incertaine », jamais « relue » ni « sans relecture ».
//
// Pièces : `--pieces` (liste séparée par des virgules, ou tableau JSON), sinon celles que le fil principal nomme : brief du banc et messages
// des reprises (« ; ici : `a`, `b` », avecPiecesALire de v2/src/run/aiguillage.ts ; pas le résumé de compaction) et refus du hook
// (« Lis d'abord en entier (…) : a, b. »). Un fil sans pièce n'est pas mesuré (les juges, par exemple) ; il est compté à part.
//
// Usage : node scripts/relecture-compaction.mjs [--pieces <liste>] [--json] <transcript.jsonl | dossier>...
// Codes : 0 mesuré ; 3 rien de mesurable (aucun fil avec pièces ET compaction suivie d'une écriture : un 0 n'y est pas une conclusion) ou
// seulement des écritures incertaines ;
// 1 un fichier illisible (mesure incomplète, rien n'est conclu) ; 2 usage.
// JavaScript sans dépendance, comme les hooks qu'il réutilise.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cheminOutil, couverture, couvreTexte, dansClone, ECRITURES, ecritureBash, evenements, IMAGE, reel } from '../v2/hooks/lecture.mjs';
import { catSeul, estCat, sortiesCat } from './lecture-cat.mjs';

const json = (l) => { try { return JSON.parse(l); } catch { return null; } };
const textes = (v) => {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(textes);
  return v && typeof v === 'object' ? Object.values(v).flatMap(textes) : [];
};
const code = (err) => err.code ?? err.message;

const REFUS = 'Lis d\'abord en entier (', FIN_REFUS = '. Ces pièces';
/** Pièces d'un refus du hook : « Lis d'abord en entier (…) : a, b. Ces pièces » (la parenthèse peut en contenir d'autres). */
function piecesDuRefus(t) {
  const p = [];
  for (let i = t.indexOf(REFUS); i >= 0; i = t.indexOf(REFUS, i + 1)) {
    let k = i + REFUS.length, prof = 1;
    for (; k < t.length && prof; k++) prof += (t[k] === '(') - (t[k] === ')');
    const fin = t.indexOf(FIN_REFUS, k), ligne = t.indexOf('\n', k);
    if (t.startsWith(' : ', k) && fin >= 0 && (ligne < 0 || fin < ligne)) p.push(...t.slice(k + 3, fin).split(', '));
  }
  return p;
}

/** Pièces nommées par un texte : brief du banc (« ici : `a`, `b` ») et refus du hook de lecture. Chemins absolus seulement. */
export function piecesNommees(texte) {
  const t = String(texte ?? ''), p = [];
  for (const m of t.matchAll(/ici : ((?:`[^`\n]+`(?:, )?)+)/g)) p.push(...[...m[1].matchAll(/`([^`\n]+)`/g)].map((x) => x[1]));
  p.push(...piecesDuRefus(t));
  return p.filter((x) => x.startsWith('/'));
}

/** Message de l'utilisateur qui peut être un brief : ni méta (sortie d'un hook SessionStart, avertissement), ni résumé de compaction (il recopie
 * des textes de la session), ni sous-agent, ni résultats d'outils. */
const estBrief = (d) => d?.type === 'user' && d.isSidechain !== true && d.isMeta !== true && d.isCompactSummary !== true
  && (typeof d.message?.content === 'string' || (Array.isArray(d.message?.content) && d.message.content.some((b) => b?.type === 'text')));

/** Pièces nommées par les lignes d'un transcript : chaque message de l'utilisateur (le brief, puis ceux des reprises, qui peuvent en ajouter :
 * revue L1088, Codex) et refus du hook. */
export function piecesDuFil(lignes) {
  const p = new Set(), noter = (v) => textes(v).forEach((t) => piecesNommees(t).forEach((x) => p.add(x)));
  for (const l of lignes) {
    const d = l.includes('"type":"user"') || l.includes(REFUS) ? json(l) : null;
    if (estBrief(d)) noter(d.message?.content); else if (l.includes(REFUS)) noter(d?.message?.content);
  }
  return [...p];
}

/** Ids des appels refusés par un hook PreToolUse (rien n'a eu lieu ; même lecture que refusParHook de v2/src/bench/fuites.ts). */
const refusParHook = (d) => (Array.isArray(d?.message?.content) ? d.message.content : [])
  .filter((x) => x?.type === 'tool_result' && x.is_error === true && typeof x.tool_use_id === 'string' && textes(x.content).some((s) => /^PreToolUse:\w+ hook error/.test(s)))
  .map((x) => x.tool_use_id);

/** Résultat réussi de l'appel `id` écrit avant la ligne `i` : une réponse arrivée après l'écriture n'était pas dans le contexte qui l'a décidée. */
const okAvant = (ix, id, i) => { const r = ix.resultats.get(id); return !!r && !r.erreur && r.i < i; };
/** Sortie déportée ou tronquée par Claude Code : elle ne rend pas le fichier (scripts/lecture-cat.mjs). */
const DEPORTEE = '<persisted-output>';

/** Read réussis et `cat <pièce>` seuls (avec sortie non déportée) de `piece` parmi `appels`, dont le résultat précède la ligne `i`. Pour la
 * couverture depuis la compaction (`versions`), une écriture de la pièce rend caducs les Read d'avant, qui lisaient une autre version (revue
 * L1088, Codex) ; pour savoir si elle a été lue avant la compaction, non : lue puis modifiée, elle était bien dans le contexte. */
function lecturesDe(piece, appels, ix, i, versions) {
  const r = reel(piece), chemin = (a) => cheminOutil(a.input);
  const ecrite = versions ? appels.filter((a) => a.i < i && ecritPiece(a, r, ix)).reduce((m, a) => Math.max(m, a.i), -1) : -1;
  const lus = appels.filter((a) => a.i > ecrite && okAvant(ix, a.id, i));
  return {
    reads: lus.filter((a) => a.name === 'Read' && chemin(a) && reel(resolve(a.cwd ?? '/', chemin(a))) === r),
    cats: lus.filter((a) => estCat(a) && ix.cats.has(a.id) && !ix.cats.get(a.id).includes(DEPORTEE) && reel(catSeul(a.input?.command, a.cwd)) === r),
  };
}

/** Couverture par le fichier ici (couverture() du hook) ; illisible : inconnue. */
const parFichier = (piece, reads) => { try { return couverture(piece, reads.map((a) => a.input)).entiere ? 'entiere' : 'partielle'; } catch { return 'inconnue'; } };

/** Couverture d'une pièce texte : par le nombre de lignes vu par la session (totalLines du dernier Read qui le donne), sinon par le fichier ici.
 * Un Read qui a vu un autre nombre de lignes lisait une autre version : il ne couvre rien de celle-ci (revue L1088, Codex). */
function etatTexte(piece, reads, ix, ici) {
  const totaux = reads.map((a) => ix.totaux.get(a.id)), n = [...totaux].reverse().find((x) => Number.isInteger(x));
  if (n === undefined) return ici ? parFichier(piece, reads) : 'inconnue';
  return couvreTexte(reads.filter((_, k) => totaux[k] === undefined || totaux[k] === n).map((a) => a.input), n) ? 'entiere' : 'partielle';
}

/** État d'une pièce par ses Read seuls. */
function etatReads(piece, reads, ix, ici) {
  if (!reads.length) return 'absente';
  if (IMAGE.test(piece)) return 'entiere';
  if (!/\.pdf$/i.test(piece)) return etatTexte(piece, reads, ix, ici);
  if (reads.some((a) => a.input.pages === undefined)) return 'entiere';
  return ici ? parFichier(piece, reads) : 'inconnue';
}

/** État d'une pièce d'après les `appels` dont le résultat précède la ligne `i` : 'absente' (rien lu), 'entiere', 'partielle', 'inconnue'
 * (couverture impossible à juger ici). */
function etat(piece, appels, ix, i, versions = true) {
  const { reads, cats } = lecturesDe(piece, appels, ix, i, versions), ici = existsSync(piece);
  if (!reads.length && !cats.length) return 'absente';
  // cat seul : il a rendu le fichier entier tel qu'il était. Identique au fichier ici : entière. Différent, ou sans fichier ici : la pièce a pu
  // changer depuis la session, rien ne dit qu'il en manquait une partie : inconnue, sauf si les Read la couvrent (revue L1088, majeur 3).
  const contenu = ici ? (() => { try { return readFileSync(piece, 'utf8').trim(); } catch { return null; } })() : null;
  if (contenu !== null && cats.some((a) => ix.cats.get(a.id).trim() === contenu)) return 'entiere';
  const parReads = etatReads(piece, reads, ix, ici);
  return parReads !== 'entiere' && cats.length ? 'inconnue' : parReads;
}

/** Le fil est-il un sous-agent ? Son premier message porte isSidechain : un transcript `subagents/agent-*.jsonl` le porte sur toutes ses lignes,
 * le fil principal de l'ancien format n'a que celles de ses sous-agents (revue L1088, majeur 1). */
function filLateral(lignes) {
  for (const l of lignes) {
    const d = /"type":"(user|assistant)"/.test(l) ? json(l) : null;
    if (d?.type === 'user' || d?.type === 'assistant') return d.isSidechain === true;
  }
  return false;
}

/** Index d'un fil : premier résultat de chaque appel (ligne, erreur), appels refusés par un hook, totalLines par résultat, sorties des cat, et par
 * ligne la borne de compaction et les appels du fil (dans un fil principal, ceux d'un sous-agent de l'ancien format, isSidechain, n'en sont pas). */
function indexer(lignes, clone) {
  const ix = { resultats: new Map(), refus: new Set(), totaux: new Map(), clone, parsees: [], lateral: filLateral(lignes), ecritsPiece: new Map() };
  lignes.forEach((l, i) => ix.parsees.push(indexerLigne(ix, l, i)));
  ix.cats = sortiesCat(lignes, ix.parsees.flatMap((p) => p.appels));
  return ix;
}

/** La ligne analysée (JSON) si elle porte ce que l'index retient : borne, sous-agent, totalLines, refus d'un hook, ou le cwd encore inconnu. */
const utile = (ix, l) => (/compact_boundary|"isSidechain":true|"totalLines"|hook error/.test(l) || (!ix.clone && l.includes('"cwd"')) ? json(l) : null);

/** Premier résultat de chaque appel : sa ligne `i` et s'il est en erreur. */
const noterResultats = (ix, rs, i) => rs.forEach((r) => { if (!ix.resultats.has(r.id)) ix.resultats.set(r.id, { i, erreur: r.erreur }); });

/** Une ligne de transcript (la `i`-ième) dans l'index du fil ; rend { borne, appels }, chaque appel avec sa ligne. */
function indexerLigne(ix, l, i) {
  const e = evenements(l), d = utile(ix, l);
  if (!ix.clone && typeof d?.cwd === 'string') ix.clone = d.cwd;
  noterResultats(ix, e.resultats, i);
  refusParHook(d).forEach((id) => ix.refus.add(id));
  const total = d?.toolUseResult?.file?.totalLines;
  if (Number.isInteger(total)) e.resultats.forEach((r) => ix.totaux.set(r.id, total));
  const lateral = !ix.lateral && d?.isSidechain === true;
  return { borne: !lateral && d?.type === 'system' && d.subtype === 'compact_boundary', appels: lateral ? [] : e.appels.map((a) => ({ ...a, i })) };
}

/** L'appel a-t-il écrit `cible` (dossier ou fichier) ? Outil d'écriture réussi, ou Bash qui écrit (ecritureBash) avec un résultat que nul hook n'a
 * refusé. Sans résultat (transcript coupé après l'appel : revue L1088, Codex), rien n'a eu lieu. */
function ecritDans(a, cible, ix, depart) {
  const r = ix.resultats.get(a.id), f = cheminOutil(a.input);
  if (!r) return false;
  if (ECRITURES.includes(a.name) && f) return !r.erreur && dansClone(resolve(a.cwd ?? depart, f), cible);
  return a.name === 'Bash' && !ix.refus.has(a.id) && ecritureBash(String(a.input?.command ?? ''), cible, a.cwd ?? depart);
}
/** L'appel écrit-il dans le clone ? */
const ecrit = (a, ix) => !!ix.clone && ecritDans(a, ix.clone, ix, ix.clone);
/** L'appel écrit-il la pièce (chemin réel `r`) ? Mis en cache par appel et pièce : chaque écriture jugée repasse tous les appels de la fenêtre. */
function ecritPiece(a, r, ix) {
  if (!ECRITURES.includes(a.name) && a.name !== 'Bash') return false;
  const cle = `${a.i}\0${a.id}\0${r}`;
  if (!ix.ecritsPiece.has(cle)) ix.ecritsPiece.set(cle, ecritDans(a, r, ix, ix.clone ?? '/'));
  return ix.ecritsPiece.get(cle);
}

/** Verdict d'une écriture (ligne `i`) : pièces lues avant la compaction (`avant`) et leur état depuis (`depuis`). */
function juger(pieces, avant, depuis, ix, i) {
  const refs = pieces.filter((x) => etat(x, avant, ix, i, false) !== 'absente'), e = new Map(refs.map((x) => [x, etat(x, depuis, ix, i)]));
  const manque = refs.filter((x) => e.get(x) === 'absente' || e.get(x) === 'partielle');
  if (manque.length) return { verdict: 'sans_relecture', manque };
  if (refs.some((x) => e.get(x) === 'inconnue')) return { verdict: 'incertaine', manque };
  return { verdict: refs.length ? 'relue' : 'sans_reference', manque };
}

const nouvelleFenetre = (k) => ({ compaction: k, ecritures: 0, sans_relecture: 0, incertaines: 0, premiere: null, manquantes: [] });
function noter(w, { verdict: v, manque }) {
  w.ecritures++;
  w.premiere ??= v;
  if (v === 'incertaine') w.incertaines++;
  if (v !== 'sans_relecture') return;
  w.sans_relecture++;
  w.manquantes.push(...manque.filter((x) => !w.manquantes.includes(x)));
}

/** Mesure d'un fil (lignes d'un transcript) : ses compactions, et pour chaque fenêtre après une compaction, ses écritures et celles faites sans
 * relecture des pièces lues avant. `clone` : dossier où une écriture compte (défaut : le `cwd` de la première ligne qui en porte un). */
export function mesurerFil(lignes, pieces, clone) {
  const ix = indexer(lignes, clone), fenetres = [];
  let avant = [], depuis = [];
  for (const p of ix.parsees) {
    if (p.borne) { avant = avant.concat(depuis); depuis = []; fenetres.push(nouvelleFenetre(fenetres.length + 1)); continue; }
    for (const a of p.appels) {
      depuis.push(a);
      if (a.name !== 'Read' && !estCat(a) && fenetres.length && ecrit(a, ix)) noter(fenetres.at(-1), juger(pieces, avant, depuis, ix, a.i));
    }
  }
  return { clone: ix.clone ?? null, compactions: fenetres.length, fenetres };
}

/** Transcripts sous les chemins donnés (fichiers .jsonl, dossiers parcourus), chacun une fois (chemin réel), avec son fil principal. */
export function transcriptsSous(chemins) {
  const vus = new Set(), illisibles = [];
  const parcourir = (p) => {
    try {
      if (statSync(p).isDirectory()) { readdirSync(p).sort().forEach((e) => parcourir(join(p, e))); return; }
      if (p.endsWith('.jsonl')) vus.add(realpathSync(p));
    } catch (err) { illisibles.push({ fichier: p, erreur: code(err) }); }
  };
  chemins.forEach(parcourir);
  const principal = (f) => (basename(dirname(f)) === 'subagents' ? `${dirname(dirname(f))}.jsonl` : f);
  return { fichiers: [...vus].sort().map((f) => ({ fichier: f, principal: principal(f) })), illisibles };
}

/** Mesure de tous les fils : par fil (pièces, compactions, fenêtres) et le total. `pieces` : null = celles que nomme chaque fil principal. */
export function mesurer(chemins, pieces = null, lire = (f) => readFileSync(f, 'utf8')) {
  const { fichiers, illisibles } = transcriptsSous(chemins), lignesDe = new Map(), listes = new Set(fichiers.map((x) => x.fichier));
  const charger = (f) => {
    if (lignesDe.has(f)) return lignesDe.get(f);
    let l = null;
    try { l = lire(f).split('\n').filter(Boolean); } catch (err) { if (listes.has(f)) illisibles.push({ fichier: f, erreur: code(err) }); }
    lignesDe.set(f, l);
    return l;
  };
  const fils = [];
  for (const { fichier, principal } of fichiers) {
    const lignes = charger(fichier);
    if (!lignes) continue;
    const p = pieces ?? piecesDuFil((listes.has(principal) || existsSync(principal) ? charger(principal) : null) ?? []);
    fils.push(p.length ? { fichier, pieces: p, mesure: true, ...mesurerFil(lignes, p) } : { fichier, pieces: [], mesure: false });
  }
  return { ...total(fils), illisibles, detail: fils };
}

function total(fils) {
  const mesures = fils.filter((f) => f.mesure), fen = mesures.flatMap((f) => f.fenetres), somme = (k) => fen.reduce((s, w) => s + w[k], 0);
  const avecEcriture = fen.filter((w) => w.ecritures > 0);
  return {
    fils: fils.length, sans_pieces: fils.length - mesures.length, mesures: mesures.length, compactions: fen.length, fenetres_avec_ecriture: avecEcriture.length,
    ecritures_apres_compaction: somme('ecritures'), ecritures_sans_relecture: somme('sans_relecture'), ecritures_incertaines: somme('incertaines'),
    premieres_sans_relecture: avecEcriture.filter((w) => w.premiere === 'sans_relecture').length,
  };
}

/** Verdict du lot : 'incomplet' (un fichier illisible), 'rien' (aucune compaction suivie d'une écriture dans un fil avec pièces), 'positif' (au moins une
 * écriture sans relecture), 'incertain' (aucune, mais des écritures dont la couverture ne se juge pas ici), 'zero'. */
export function verdict(r) {
  if (r.illisibles.length) return 'incomplet';
  if (!r.fenetres_avec_ecriture) return 'rien';
  if (r.ecritures_sans_relecture) return 'positif';
  return r.ecritures_incertaines ? 'incertain' : 'zero';
}

const CONCLUSION = {
  incomplet: '⚠ Mesure incomplète : un transcript n\'a pas pu être lu, rien n\'est conclu.',
  rien: 'Rien de mesurable : aucun fil avec pièces n\'a écrit après une compaction ; ce n\'est pas un 0, le lot n\'est ni confirmé ni tombé.',
  positif: 'Verdict : des écritures suivent une compaction sans relecture : le lot continue (A/B au banc).',
  incertain: 'Aucune écriture sans relecture constatée, mais des écritures incertaines (pièces absentes ici, sans totalLines) : rien n\'est conclu ; '
    + 'mesurer là où sont les pièces.',
  zero: 'Verdict : 0 écriture sans relecture après compaction : le lot tombe.',
};

export function rendre(r) {
  const o = [
    `${r.fils} fil(s) lus, ${r.mesures} avec pièces (${r.sans_pieces} sans pièce, non mesurés), ${r.compactions} compaction(s), `
      + `${r.fenetres_avec_ecriture} suivie(s) d'au moins une écriture.`,
    `Écritures après compaction : ${r.ecritures_apres_compaction} ; sans relecture des pièces lues avant : ${r.ecritures_sans_relecture} ; `
      + `incertaines (couverture non jugeable ici) : ${r.ecritures_incertaines}.`,
    `Compactions dont la première écriture précède la relecture (refus que ferait le hook à la lecture depuis la compaction) : ${r.premieres_sans_relecture}.`,
  ];
  for (const f of r.detail.filter((x) => x.mesure)) {
    for (const w of f.fenetres.filter((x) => x.sans_relecture))
      o.push(`  ${f.fichier} : compaction ${w.compaction}, ${w.sans_relecture}/${w.ecritures} écriture(s) sans relecture de ${w.manquantes.join(', ')}`);
  }
  for (const i of r.illisibles) o.push(`  ⚠ illisible : ${i.fichier} (${i.erreur})`);
  o.push(CONCLUSION[verdict(r)]);
  return o.join('\n');
}

const USAGE = 'usage : node scripts/relecture-compaction.mjs [--pieces <liste>] [--json] <transcript.jsonl | dossier>...';
/** Arguments de la ligne de commande : { pieces, json, chemins }, ou { erreur }. */
export function argumentsDe(a) {
  const k = a.indexOf('--pieces');
  let pieces = null;
  if (k >= 0) {
    const v = a[k + 1] ?? '';
    try { pieces = v.trim().startsWith('[') ? JSON.parse(v) : v.split(',').map((x) => x.trim()).filter(Boolean); } catch { pieces = null; }
    if (!Array.isArray(pieces) || !pieces.length || !pieces.every((x) => typeof x === 'string' && x && !x.startsWith('--')))
      return { erreur: 'relecture-compaction : --pieces attend une liste de chemins (virgules) ou un tableau JSON' };
  }
  const reste = a.filter((_, i) => k < 0 || (i !== k && i !== k + 1)), chemins = reste.filter((x) => x !== '--json');
  if (!chemins.length || chemins.some((x) => x.startsWith('--'))) return { erreur: USAGE };
  return { pieces: pieces?.map((x) => resolve(x)) ?? null, json: reste.includes('--json'), chemins };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = argumentsDe(process.argv.slice(2));
  if (a.erreur) { console.error(a.erreur); process.exit(2); }
  const r = mesurer(a.chemins, a.pieces);
  console.log(a.json ? JSON.stringify({ verdict: verdict(r), ...r }, null, 2) : rendre(r));
  process.exit({ incomplet: 1, rien: 3, incertain: 3, zero: 0, positif: 0 }[verdict(r)]);
}
