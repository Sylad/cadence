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
// même tour : l'Edit a été décidé sans la pièce), et de même une écriture de la pièce. Une écriture de la pièce depuis la compaction sépare deux
// versions, dont les lectures partielles ne se réunissent pas ; couverte en entier puis modifiée par un Edit ou un Write du fil, elle reste relue (il
// connaît son changement) ; réécrite par Bash ou par un sous-agent, elle ne l'est plus ; écriture douteuse (commande en échec, git ou patch sur
// tout le dossier) : jugée dans les deux cas, « incertaine » s'ils diffèrent. Une pièce ne compte qu'à partir de la ligne qui la désigne.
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
 * revue L1088, Codex) et refus du hook. Chacune avec la première ligne qui la nomme (`i`) et son horodatage (`t`, s'il y est). */
export function piecesDatees(lignes) {
  const p = new Map();
  lignes.forEach((l, i) => {
    const d = l.includes('"type":"user"') || l.includes(REFUS) ? json(l) : null;
    if (!estBrief(d) && !l.includes(REFUS)) return;
    const t = typeof d?.timestamp === 'string' ? d.timestamp : undefined;
    for (const x of textes(d?.message?.content).flatMap(piecesNommees)) if (!p.has(x)) p.set(x, { piece: x, i, t });
  });
  return [...p.values()];
}
export const piecesDuFil = (lignes) => piecesDatees(lignes).map((p) => p.piece);

/** Ids des appels refusés par un hook PreToolUse (rien n'a eu lieu ; même lecture que refusParHook de v2/src/bench/fuites.ts). */
const refusParHook = (d) => (Array.isArray(d?.message?.content) ? d.message.content : [])
  .filter((x) => x?.type === 'tool_result' && x.is_error === true && typeof x.tool_use_id === 'string' && textes(x.content).some((s) => /^PreToolUse:\w+ hook error/.test(s)))
  .map((x) => x.tool_use_id);

/** Sortie déportée par Claude Code (« <persisted-output>, Output too large… ») : elle ne rend pas le fichier (scripts/lecture-cat.mjs). Une pièce
 * qui cite la balise dans son texte n'en est pas une (revue L1088 r2, Codex). */
const DEPORTEE = /^\s*<persisted-output>\s*Output too large/;

/** Texte de la pièce ici (sans les blancs des bords), null si absente ou illisible ; lu une fois par fil. */
function contenuIci(piece, ix) {
  if (!ix.contenus.has(piece)) ix.contenus.set(piece, (() => { try { return readFileSync(piece, 'utf8').trim(); } catch { return null; } })());
  return ix.contenus.get(piece);
}
/** La sortie du cat `a` est-elle le fichier d'ici, entier ? */
const catEntier = (a, piece, ix) => { const c = contenuIci(piece, ix); return c !== null && ix.cats.get(a.id).trim() === c; };

/** L'appel (réussi, du fil) lit-il la pièce de chemin réel `r` ? Read, ou `cat <pièce>` seul dont la sortie n'est pas déportée. */
function lit(a, piece, r, ix) {
  if (a.lateral) return false;
  if (a.name === 'Read') return !!cheminOutil(a.input) && reel(resolve(a.cwd ?? '/', cheminOutil(a.input))) === r;
  return estCat(a) && ix.cats.has(a.id) && reel(catSeul(a.input?.command, a.cwd)) === r && (catEntier(a, piece, ix) || !DEPORTEE.test(ix.cats.get(a.id)));
}

/** Couverture par le fichier ici (couverture() du hook) ; illisible : inconnue. */
const parFichier = (piece, reads) => { try { return couverture(piece, reads.map((a) => a.input)).entiere ? 'entiere' : 'partielle'; } catch { return 'inconnue'; } };

/** Couverture d'une pièce texte : par le nombre de lignes vu par la session (totalLines du dernier Read qui le donne), sinon par le fichier ici.
 * Un Read qui a vu un autre nombre de lignes lisait une autre version : ni lui ni les Read d'avant lui ne couvrent celle-ci (10, 12 puis 10 lignes :
 * le premier Read n'est pas de la version du dernier ; revue L1088 r2, Codex). `reads` : dans l'ordre de leurs résultats. */
function etatTexte(piece, reads, ix, ici) {
  const totaux = reads.map((a) => ix.totaux.get(a.id)), n = [...totaux].reverse().find((x) => Number.isInteger(x));
  if (n === undefined) return ici ? parFichier(piece, reads) : 'inconnue';
  let d = reads.length;
  while (d > 0 && (totaux[d - 1] === undefined || totaux[d - 1] === n)) d--;
  return couvreTexte(reads.slice(d).map((a) => a.input), n) ? 'entiere' : 'partielle';
}

/** État d'une pièce par ses Read seuls. */
function etatReads(piece, reads, ix, ici) {
  if (!reads.length) return 'absente';
  if (IMAGE.test(piece)) return 'entiere';
  if (!/\.pdf$/i.test(piece)) return etatTexte(piece, reads, ix, ici);
  if (reads.some((a) => a.input.pages === undefined)) return 'entiere';
  return ici ? parFichier(piece, reads) : 'inconnue';
}

/** État d'une pièce d'après des lectures (`lus`, dans l'ordre de leurs résultats) d'une même version. */
function etatLectures(piece, lus, ix) {
  if (!lus.length) return 'absente';
  const cats = lus.filter((a) => a.name !== 'Read'), ici = existsSync(piece);
  // cat seul : il a rendu le fichier entier tel qu'il était. Identique au fichier ici : entière. Différent, ou sans fichier ici : la pièce a pu
  // changer depuis la session, rien ne dit qu'il en manquait une partie : inconnue, sauf si les Read la couvrent (revue L1088, majeur 3).
  if (cats.some((a) => catEntier(a, piece, ix))) return 'entiere';
  const parReads = etatReads(piece, lus.filter((a) => a.name === 'Read'), ix, ici);
  return parReads !== 'entiere' && cats.length ? 'inconnue' : parReads;
}

const ORDRE = ['absente', 'partielle', 'inconnue', 'entiere'];
const meilleur = (a, b) => (ORDRE.indexOf(a) >= ORDRE.indexOf(b) ? a : b);

// ─── Une commande Bash réécrit-elle la pièce ? (revue 81e57495) ─────────────────────────────────────────────────────────────────────────────────
// 'autre' : elle la vise (redirection, rm, cp, sed -i… vers elle ; git, patch, --fix, script qui la nomme comme cible) ; 'doute' : elle agit sur un
// dossier qui la contient sans la nommer (git stash, git checkout <branche>, eslint --fix ., script qui écrit sous ce dossier) ; null : elle nomme
// d'autres cibles, ou n'écrit pas de fichier de travail. Le hook, lui, garde sa règle large pour le clone (ecritureBash : dans le doute, oui) ;
// v2/hooks/lecture.mjs n'est pas modifié par ce lot.
const sansGuillemets = (t) => t.replace(/^(['"])(.*)\1$/, '$2');

/** La commande sans le corps de ses heredocs (de la ligne du « <<MOT » à la ligne « MOT ») ; un heredoc jamais fermé reste entier. */
function sansHeredocs(cmd) {
  const lignes = String(cmd).split('\n'), gardees = [];
  let jusqua = -1; // dernière ligne du heredoc en cours
  lignes.forEach((l, i) => {
    if (i <= jusqua) return;
    gardees.push(l);
    const mot = /<<-?\s*['"]?(\w+)/.exec(l)?.[1];
    if (mot) jusqua = lignes.findIndex((x, k) => k > i && x.trimStart() === mot);
  });
  return gardees.join('\n');
}

/** Segments d'une commande Bash, découpée comme par ecritureBash du hook (corps des heredocs retirés, guillemets qui cachent un opérateur vidés) :
 * texte, commande, arguments, et le dossier courant `dir` après les `cd` des segments d'avant. Écrit ici plutôt que partagé : v2/hooks ne change
 * pas avec la mesure (l'empreinte du banc couvre ce dossier). */
function* segmentsBash(cmd, cwd) {
  let dir = cwd;
  const texte = sansHeredocs(cmd).replace(/'[^']*'|"[^"]*"/g, (q) => (/[>|;&\n]/.test(q) ? '""' : q));
  for (const seg of texte.split(/&&|\|\|?|;|\n/)) {
    const mots = seg.match(/'[^']*'|"[^"]*"|\S+/g) ?? [];
    while (/^\w+=/.test(mots[0] ?? '')) mots.shift();
    const [c, ...args] = mots, noms = args.filter((a) => !a.startsWith('-'));
    yield { seg, c, args, noms, opts: args.filter((a) => a.startsWith('-')), dir };
    if (c === 'cd' && noms[0]) dir = resolve(dir, sansGuillemets(noms[0]));
  }
}

/** Ce qu'un argument désigne pour la pièce `r`, depuis `dir` : 'piece', 'dossier' (un dossier qui la contient, ou un glob dont le préfixe littéral
 * en est un, comme `docs/*.md` ou un glob sans dossier), ou null. */
function vise(t, dir, r) {
  const s = sansGuillemets(t), g = s.search(/[*?[{]/);
  if (g >= 0) return dansClone(r, resolve(dir, s.slice(0, s.lastIndexOf('/', g) + 1) || '.')) ? 'dossier' : null;
  const p = reel(resolve(dir, s));
  if (p === r) return 'piece';
  return dansClone(r, p) ? 'dossier' : null;
}

/** Verdict d'une commande d'après ses cibles ; `vide` : ce qu'elle vaut sans aucune cible (tout le dossier courant : 'doute', ou rien : null). */
function parCibles(cibles, dir, r, vide = null) {
  const v = cibles.map((t) => vise(t, dir, r));
  if (v.includes('piece')) return 'autre';
  return v.includes('dossier') ? 'doute' : (cibles.length ? null : vide);
}
const ici = (dir, r) => (dansClone(r, dir) ? 'doute' : null);

const OPTION_GIT = /^-/, NOUVELLE_BRANCHE = /^(-[bBcC]|--orphan)$/, SANS_ARBRE = /^(list|show|drop|clear)$/;
/** Sous-commandes de git qui écrivent l'arbre de travail : verdict d'après ce qui suit la sous-commande (`noms` avant « -- », `chemins` après,
 * `opts`). Un chemin est nommé depuis le dossier de git (`cd` d'avant, `-C`). */
const GIT = {
  checkout: ({ noms, opts, chemins, juger }) => {
    if (chemins) return juger(chemins);
    if (opts.some((o) => NOUVELLE_BRANCHE.test(o)) && noms.length <= 1) return null; // branche neuve posée sur HEAD : aucun fichier ne change
    return juger(noms) === 'autre' ? 'autre' : 'doute'; // une branche, ou un chemin sans « -- » : tout l'arbre a pu changer
  },
  restore: ({ noms, chemins, juger }) => juger(chemins ?? noms),
  rm: ({ noms, chemins, juger }) => juger(chemins ?? noms),
  mv: ({ noms, chemins, juger }) => juger(chemins ?? noms),
  clean: ({ noms, chemins, juger }) => juger(chemins ?? noms, 'doute'),
  reset: ({ opts }) => (opts.some((o) => /^--(hard|merge|keep)$/.test(o)) ? 'doute' : null), // sinon l'index seul
  stash: ({ noms, chemins, juger }) => (SANS_ARBRE.test(noms[0] ?? '') ? null : juger(chemins ?? [], 'doute')),
  apply: ({ opts }) => (opts.some((o) => /^--(check|stat|numstat|summary)$/.test(o)) ? null : 'doute'),
};
GIT.switch = GIT.checkout;
for (const s of ['merge', 'pull', 'rebase', 'cherry-pick', 'revert', 'am']) GIT[s] = () => 'doute';

/** `git [-C <dossier>] [-c k=v] <sous-commande> …` réécrit-il la pièce ? Rien quand le dossier de git ne la contient pas. */
function gitEcritPiece(args, dir, r) {
  let g = dir, k = 0;
  for (; k < args.length && OPTION_GIT.test(args[k]); k++) {
    if (args[k] === '-C') g = resolve(g, sansGuillemets(args[k + 1] ?? '.'));
    if (/^-[Cc]$/.test(args[k])) k++;
  }
  const regle = Object.hasOwn(GIT, args[k] ?? '') ? GIT[args[k]] : null, reste = args.slice(k + 1), sep = reste.indexOf('--');
  if (!regle || !dansClone(r, g)) return null;
  const avant = sep >= 0 ? reste.slice(0, sep) : reste;
  return regle({ noms: avant.filter((a) => !OPTION_GIT.test(a)), opts: avant.filter((a) => OPTION_GIT.test(a)), chemins: sep >= 0 ? reste.slice(sep + 1) : null,
    juger: (cibles, vide) => parCibles(cibles, g, r, vide) });
}

const OUTIL = /^(eslint|prettier|stylelint|biome|ruff|oxlint|markdownlint(-cli2?)?)$/, SOUS_COMMANDE = /^(check|format|lint)$/;
/** `--fix` ou `--write` : un outil connu lancé sur des cibles n'écrit que celles-ci (aucune : le dossier courant) ; un lanceur (npm run lint -- --fix),
 * on ne sait pas : le dossier courant. */
function fixEcritPiece(c, noms, dir, r) {
  const mots = [c, ...noms], k = mots.findIndex((m) => OUTIL.test(basename(m)));
  return k < 0 ? ici(dir, r) : parCibles(mots.slice(k + 1).filter((m) => !SOUS_COMMANDE.test(m)), dir, r, ici(dir, r));
}

const JETON = /[^\s'"`(),;=<>|&]+/g;
// Avant le chemin : premier argument d'une écriture (writeFileSync('p'), os.remove('p')), ou destination d'une copie (copyFile(x, 'p')).
const ECRIT_AVANT = [/(write\w*|append\w*|truncate\w*|unlink\w*|rm\w*|remove|createWriteStream)\s*\(\s*['"`]$/, /(copy\w*|rename\w*|move|replace)\s*\([^()]*,\s*['"`]$/];
// Après le chemin : mode d'écriture (open('p', 'w')), ou méthode qui écrit (Path('p').write_text(…)).
const ECRIT_APRES = [/^['"`]\s*,\s*['"`](r\+|[wax])/, /^['"`]\s*\)\s*\.\s*(write_\w+|unlink|touch|rename|replace)/, /^['"`]\s*\)\s*\.\s*open\(\s*['"`][wax]/];
const LU_AVANT = /(read\w*|createReadStream|open|Path|load\w*|exists\w*|stat\w*|require)\s*\(\s*['"`]$/;
// Le script écrit-il quelque part ? (process.stdout.write n'écrit aucun fichier.)
const ECRIT = [/(?<!stdout\.|stderr\.)write/i, /append|truncate|unlink|\brm|remove|rename|copy|move/i, /open\s*\([^)]*,|exec|spawn|system|subprocess/];
const un = (motifs, s) => motifs.some((m) => m.test(s));

/** Script donné à python ou node (`-c`, `-e`, ou `-` et son heredoc), lu dans la commande entière : la pièce cible d'une écriture (writeFileSync('p'),
 * open('p', 'w'), Path('p').write_text, copyFile(x, 'p')) : 'autre' ; seulement lue (readFileSync('p'), open('p')) : null ; nommée sans qu'on sache
 * (variable), ou un dossier qui la contient nommé, dans un script qui écrit : 'doute'. Un chemin construit par le script n'est pas vu. */
function scriptEcritPiece(cmd, dir, r) {
  const occ = [...cmd.matchAll(JETON)].filter((m) => !/[*?[{]/.test(m[0]) || m[0].includes('/')).map((m) => {
    const fin = m.index + m[0].length;
    return { v: vise(m[0], dir, r), avant: cmd.slice(Math.max(0, m.index - 80), m.index), apres: cmd.slice(fin, fin + 40) };
  });
  const sur = occ.filter((o) => o.v === 'piece');
  if (sur.some((o) => un(ECRIT_AVANT, o.avant) || un(ECRIT_APRES, o.apres))) return 'autre';
  const flou = sur.length ? sur.some((o) => !LU_AVANT.test(o.avant)) : occ.some((o) => o.v === 'dossier');
  return flou && un(ECRIT, cmd) ? 'doute' : null;
}

/** Un segment de la commande (segmentsBash : son dossier courant suit les `cd` d'avant) réécrit-il la pièce ? */
function segmentEcritPiece({ seg, c, args, noms, opts, dir }, r, cmd) {
  const interprete = /^(python3?|node)$/.test(c ?? '');
  // cible directe (règle du hook, la pièce pour « clone ») ; d'un interprète, seule sa redirection est jugée ici, son script l'est plus bas
  if (ecritureBash(interprete ? seg.replace(c, ':') : seg, r, dir)) return 'autre';
  if (interprete) return opts.some((o) => /^-[ce]?$/.test(o)) ? scriptEcritPiece(cmd, dir, r) : null;
  if (c === 'git') return gitEcritPiece(args, dir, r);
  if (opts.some((o) => /^--(write|fix)(=|$)/.test(o))) return fixEcritPiece(c, noms, dir, r);
  const genere = /^(ng|nest)$/.test(c === 'npx' ? noms[0] : c) && noms.some((a) => /^(g|generate)$/.test(a));
  return c === 'patch' || genere ? ici(dir, r) : null;
}

/** La commande Bash écrit-elle la pièce (chemin réel `r`) ? 'autre', 'doute' ou null : le plus fort de ses segments. */
function bashEcritPiece(cmd, r, cwd) {
  let v = null;
  for (const s of segmentsBash(cmd, cwd)) {
    const e = segmentEcritPiece(s, r, cmd);
    if (e === 'autre') return e;
    v = e ?? v;
  }
  return v;
}

/** Écriture de la pièce (chemin réel `r`) par l'appel `a`, qui a un résultat : 'outil' (Edit, Write… réussi du fil : il connaît son changement),
 * 'autre' (contenu que le fil n'a pas vu : Bash, sous-agent de l'ancien format), 'doute' (elle a peut-être eu lieu : commande en échec — `false &&
 * echo x > pièce` n'a rien écrit, `echo x > pièce ; false` si —, git ou patch sur tout le dossier), ou null. Mis en cache par appel et pièce. */
function ecriturePiece(a, r, ix) {
  if (!ECRITURES.includes(a.name) && a.name !== 'Bash') return null;
  const cle = `${a.i}\0${a.id}\0${r}`;
  if (!ix.ecritsPiece.has(cle)) ix.ecritsPiece.set(cle, (() => {
    const res = ix.resultats.get(a.id), f = cheminOutil(a.input), cwd = a.cwd ?? ix.clone ?? '/';
    if (a.name !== 'Bash') return f && !res.erreur && reel(resolve(cwd, f)) === r ? (a.lateral ? 'autre' : 'outil') : null;
    const g = ix.refus.has(a.id) ? null : bashEcritPiece(String(a.input?.command ?? ''), r, cwd);
    return g && res.erreur ? 'doute' : g;
  })());
  return ix.ecritsPiece.get(cle);
}

/** État d'une pièce d'après les `appels` dont le résultat précède la ligne `i` (une réponse arrivée après l'écriture jugée n'était pas dans le
 * contexte qui l'a décidée, lecture comme écriture de la pièce) : 'absente' (rien lu), 'entiere', 'partielle', 'inconnue' (impossible à juger ici).
 * Avec `versions` (couverture depuis la compaction), chaque écriture de la pièce sépare deux versions, dont les lectures ne se réunissent pas (revue
 * L1088, Codex). Après un Edit ou un Write du fil, une pièce couverte en entier le reste : il connaît son propre changement (revue L1088 r2,
 * majeur) ; après une autre écriture, plus rien n'est acquis. Une écriture douteuse est jugée dans les deux cas : s'ils diffèrent, inconnue.
 * Sans `versions` (lue avant la compaction ?) : lue puis modifiée, elle était bien dans le contexte. */
function etat(piece, appels, ix, i, versions = true) {
  const r = reel(piece), ev = [];
  for (const a of appels) {
    const res = ix.resultats.get(a.id);
    if (!res || res.i >= i) continue;
    const ecrit = versions ? ecriturePiece(a, r, ix) : null;
    if (ecrit) ev.push({ i: res.i, ecrit });
    else if (!res.erreur && lit(a, piece, r, ix)) ev.push({ i: res.i, a });
  }
  ev.sort((x, y) => x.i - y.i);
  const selon = (doute) => {
    let acquis = 'absente', lus = [];
    for (const e of ev) {
      if (!e.ecrit) { lus.push(e.a); continue; }
      if (e.ecrit === 'doute' && !doute) continue;
      const m = meilleur(acquis, etatLectures(piece, lus, ix));
      acquis = e.ecrit === 'outil' && ORDRE.indexOf(m) >= ORDRE.indexOf('inconnue') ? m : 'absente';
      lus = [];
    }
    return meilleur(acquis, etatLectures(piece, lus, ix));
  };
  const avec = selon(true), sans = ev.some((e) => e.ecrit === 'doute') ? selon(false) : avec;
  const manque = (e) => e === 'absente' || e === 'partielle';
  return avec === sans || (manque(avec) && manque(sans)) ? avec : 'inconnue';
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

/** Les lignes sans la dernière quand elle est coupée (transcript en cours d'écriture) : le chemin rapide d'evenements() y lirait l'id d'un résultat
 * dont le `is_error` n'est pas encore écrit, et confirmerait un Edit refusé (revue L1088 r2, Codex). */
const entieres = (lignes) => (lignes.length && json(lignes.at(-1)) === null ? lignes.slice(0, -1) : lignes);

/** Index d'un fil : premier résultat de chaque appel (ligne, erreur), appels refusés par un hook, totalLines par résultat, sorties des cat, et par
 * ligne la borne de compaction et les appels du fil (dans un fil principal, ceux d'un sous-agent de l'ancien format, isSidechain, n'en sont pas). */
function indexer(lignes, clone) {
  const ix = { resultats: new Map(), refus: new Set(), totaux: new Map(), clone, parsees: [], lateral: filLateral(lignes), lignes };
  Object.assign(ix, { ecritsPiece: new Map(), contenus: new Map() });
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
  return { borne: !lateral && d?.type === 'system' && d.subtype === 'compact_boundary', appels: e.appels.map((a) => ({ ...a, i, ...(lateral ? { lateral: true } : {}) })) };
}

/** L'appel écrit-il dans le clone ? Outil d'écriture réussi, ou Bash qui écrit (ecritureBash) avec un résultat que nul hook n'a refusé. Sans
 * résultat (transcript coupé après l'appel : revue L1088, Codex), rien n'a eu lieu. */
function ecrit(a, ix) {
  const r = ix.resultats.get(a.id), f = cheminOutil(a.input);
  if (!r || !ix.clone) return false;
  if (ECRITURES.includes(a.name) && f) return !r.erreur && dansClone(resolve(a.cwd ?? ix.clone, f), ix.clone);
  return a.name === 'Bash' && !ix.refus.has(a.id) && ecritureBash(String(a.input?.command ?? ''), ix.clone, a.cwd ?? ix.clone);
}

/** Horodatage d'une ligne de transcript (ISO, comparable comme texte), ou undefined. */
const horodatage = (l) => { const t = json(l ?? '')?.timestamp; return typeof t === 'string' ? t : undefined; };
/** La pièce `p` ({ piece, i?, t? }) était-elle désignée quand l'appel `a` a été lancé ? `i` : ligne du fil qui la nomme ; `t` : horodatage de la
 * ligne du fil principal qui la nomme, pour un sous-agent. Sans l'un ni l'autre (--pieces), ou sans horodatage à comparer : oui. Une pièce
 * désignée après une écriture ne change pas le bilan de cette écriture (revue L1088 r2, Codex). */
function designee(p, a, ix) {
  if (p.i !== undefined) return p.i < a.i;
  const t = p.t === undefined ? undefined : horodatage(ix.lignes[a.i]);
  return t === undefined || p.t <= t;
}

/** Verdict d'une écriture (ligne `i`) : pièces lues avant la compaction (`avant`) et leur état depuis (`depuis`). */
function juger(pieces, avant, depuis, ix, i) {
  const refs = pieces.filter((x) => etat(x, avant, ix, i, false) !== 'absente'), e = new Map(refs.map((x) => [x, etat(x, depuis, ix, i)]));
  const court = (s) => s === 'absente' || s === 'partielle', manque = refs.filter((x) => court(e.get(x)));
  // ce que refuserait le hook s'il ne comptait que les Read faits depuis la compaction : lui ne sépare pas les versions de la pièce
  const refus = refs.some((x) => court(etat(x, depuis, ix, i, false)));
  if (manque.length) return { verdict: 'sans_relecture', manque, refus };
  if (refs.some((x) => e.get(x) === 'inconnue')) return { verdict: 'incertaine', manque, refus };
  return { verdict: refs.length ? 'relue' : 'sans_reference', manque, refus };
}

const nouvelleFenetre = (k) => ({ compaction: k, ecritures: 0, sans_relecture: 0, incertaines: 0, premiere: null, refus_hook: false, manquantes: [] });
function noter(w, { verdict: v, manque, refus }) {
  if (!w.ecritures) w.refus_hook = refus;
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
  const ix = indexer(entieres(lignes), clone), fenetres = [], ps = pieces.map((p) => (typeof p === 'string' ? { piece: p } : p));
  let avant = [], depuis = [];
  for (const p of ix.parsees) {
    if (p.borne) { avant = avant.concat(depuis); depuis = []; fenetres.push(nouvelleFenetre(fenetres.length + 1)); continue; }
    for (const a of p.appels) {
      depuis.push(a);
      if (a.lateral || a.name === 'Read' || estCat(a) || !fenetres.length || !ecrit(a, ix)) continue;
      noter(fenetres.at(-1), juger(ps.filter((p) => designee(p, a, ix)).map((p) => p.piece), avant, depuis, ix, a.i));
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
    // le fil principal d'un sous-agent donné seul compte aussi : sans lui, ses pièces sont inconnues, pas absentes
    try { l = lire(f).split('\n').filter(Boolean); } catch (err) { illisibles.push({ fichier: f, erreur: code(err) }); }
    lignesDe.set(f, l);
    return l;
  };
  const fils = [];
  for (const { fichier, principal } of fichiers) {
    const lignes = charger(fichier);
    if (!lignes) continue;
    const datees = pieces ? null : piecesDatees((listes.has(principal) || existsSync(principal) ? charger(principal) : null) ?? []);
    const p = pieces ?? datees.map((x) => x.piece);
    // pièces nommées par le fil : chacune ne compte qu'une fois désignée (sa ligne dans le fil principal, son horodatage pour un sous-agent)
    const quand = datees?.map((x) => (fichier === principal ? { piece: x.piece, i: x.i } : { piece: x.piece, t: x.t })) ?? p;
    fils.push(p.length ? { fichier, pieces: p, mesure: true, ...mesurerFil(lignes, quand) } : { fichier, pieces: [], mesure: false });
  }
  return { ...total(fils), illisibles, detail: fils };
}

function total(fils) {
  const mesures = fils.filter((f) => f.mesure), fen = mesures.flatMap((f) => f.fenetres), somme = (k) => fen.reduce((s, w) => s + w[k], 0);
  const avecEcriture = fen.filter((w) => w.ecritures > 0);
  return {
    fils: fils.length, sans_pieces: fils.length - mesures.length, mesures: mesures.length, compactions: fen.length, fenetres_avec_ecriture: avecEcriture.length,
    ecritures_apres_compaction: somme('ecritures'), ecritures_sans_relecture: somme('sans_relecture'), ecritures_incertaines: somme('incertaines'),
    premieres_sans_relecture: avecEcriture.filter((w) => w.refus_hook).length,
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
  incertain: 'Aucune écriture sans relecture constatée, mais des écritures incertaines (pièce absente ici ou changée depuis, écriture douteuse de la pièce) : rien n\'est conclu ; '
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
  // exitCode, pas exit() : sous un tube, exit() coupait la sortie avant qu'elle soit écrite (JSON vide, code 0 ; revue L1088 r2)
  process.exitCode = { incomplet: 1, rien: 3, incertain: 3, zero: 0, positif: 0 }[verdict(r)];
}
