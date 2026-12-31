// L1322 : le contrat du lot commité sans la demande (`run.privateContract: true` de cadence.yaml, dépôt partagé). Le fichier commité ne garde que ce qui
// sert au contrôle (numéros, sources, rendus) et l'empreinte du contrat entier ; celui-ci (demande, textes, citations, ⚠) reste dans une copie locale sous
// `<git-common-dir>/cadence/contrats/`, commune aux worktrees du clone et jamais commitée. L'empreinte nomme la copie : deux contrats du même lot ont deux
// copies, et une copie changée ou absente se voit. Ce qui n'est pas sûrement étranger à la demande, ou que le dépôt ne porte pas déjà, n'est pas commité.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { gitSpawnSync } from './git-tampon.mjs';
import { formatDuPlan } from './nouveautes-du-run.mjs';
import { lireContratPrive } from './regeneration.mjs';
import { lotPourRelecture } from './relecture-brief.mjs';

/** Le texte comparé : casse, espaces, guillemets et apostrophes typographiques, ponctuation de bord. Deux citations qui ne diffèrent que par là sont la même. */
export function normaliser(s) {
  const t = unifier(String(s ?? '').normalize('NFKC').toLowerCase().replace(/`/g, "'")), bord = (c) => " .,;:!?'—–-".includes(c);
  let i = 0, j = t.length;
  while (i < j && bord(t[i])) i++;
  while (j > i && bord(t[j - 1])) j--;
  return t.slice(i, j);
}
/** La forme des guillemets, apostrophes, points de suspension et blancs, unifiée. */
function unifier(t) {
  return t.replace(/\\"/g, '"').replace(/[‘’ʼ]/g, "'").replace(/[«»“”„"]/g, ' ').replace(/…/g, '...').replace(/\s+/g, ' ');
}

/** En dessous, un bout de texte est un mot (« plan », « notes »), pas une phrase. */
const PHRASE_MIN = 12;
/** Les phrases d'une demande, sans ces bouts. */
export const phrasesDe = (demande) => demande.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter((s) => normaliser(s).length >= PHRASE_MIN);

/** `run.privateContract` du cadence.yaml de `dossier` ; faux sans fichier ni clé, une autre forme que true ou false lève. */
export function reglagePrive(dossier) {
  const f = join(dossier, 'cadence.yaml');
  return existsSync(f) && lireContratPrive(parse(readFileSync(f, 'utf8'))?.run, 'cadence.yaml');
}

/** Un contrat commité sans la demande : il porte l'empreinte de sa copie locale. */
export const estPrive = (c) => typeof c?.empreinte === 'string';

/** Ce que la copie locale garde : le contrat entier sans ses rendus, qui restent dans le fichier commité. */
const entier = (c) => ({ lot: c.lot, demande: c.demande ?? '',
  points: c.points.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'rendu'))), alertes: Array.isArray(c.alertes) ? c.alertes : [] });
const empreinteDe = (e) => createHash('sha256').update(JSON.stringify(e)).digest('hex').slice(0, 32);

function fichierCopie(cwd, lot, empreinte) {
  const commun = gitSpawnSync(['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8' }).stdout.trim();
  return join(resolve(cwd, commun), 'cadence', 'contrats', `${lot}-${empreinte}.json`);
}

/** Écrit la copie locale d'un contrat entier et rend son empreinte et son chemin. */
export function garderCopie(cwd, contrat) {
  const e = entier(contrat), empreinte = empreinteDe(e), f = fichierCopie(cwd, contrat.lot, empreinte), tmp = `${f}.${process.pid}.tmp`;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(tmp, `${JSON.stringify(e, null, 2)}\n`); renameSync(tmp, f);
  return { empreinte, copie: f };
}

/** La copie locale de cette empreinte ; null si elle manque ou n'est plus celle qui a été écrite. */
function lireCopie(cwd, lot, empreinte) {
  if (!/^[0-9a-f]{32}$/.test(empreinte)) return null;
  try {
    const e = JSON.parse(readFileSync(fichierCopie(cwd, lot, empreinte), 'utf8'));
    return empreinteDe(e) === empreinte ? e : null;
  } catch { return null; }
}

/** Le contrat entier (demande, textes, citations) avec les rendus du fichier commité `c`. `secours` : l'instantané du run, quand la copie a disparu pendant
 * le run. Rend null quand ni l'un ni l'autre ne donne le texte. */
export function completer(cwd, lot, c, secours) {
  const empreinte = secours?.empreinte ?? c.empreinte, e = lireCopie(cwd, lot, empreinte) ?? secours;
  if (!e) return null;
  const rendus = new Map((Array.isArray(c.points) ? c.points : []).map((p) => [p?.n, p?.rendu ?? null]));
  const points = e.points.map((p) => ({ ...p, rendu: rendus.get(p.n) ?? null }));
  return { lot, demande: e.demande, points, alertes: e.alertes ?? [], empreinte };
}

/** Le contrat commité d'une relance, entier ; null si son texte n'est pas dans ce clone ou si ses points ne sont pas ceux de la copie. */
export function relire(cwd, lot, c) {
  const e = completer(cwd, lot, c);
  return e && e.points.length === c.points.length && e.points.every((p, i) => p.n === c.points[i]?.n) ? e : null;
}

/** Un texte sans les chemins : un chemin ne se dit pas autrement. */
const sansChemins = (t) => t.split(' ').filter((m) => !m.includes('/')).join(' ');
/** Un texte tel qu'il est écrit, casse et signes gardés : seule la forme des blancs, des guillemets, des apostrophes et des points de suspension change. */
const telQuEcrit = (t) => unifier(String(t ?? '').normalize('NFKC')).trim();
/** Les bords d'une citation qui ne sont pas d'elle (liste fermée) : la puce de tête, la ponctuation de phrase espacée, un seul point, virgule ou
 * point-virgule collé à la fin, une paire de parenthèses autour du tout. */
const BORDS = [[/^(?:[-•—–:;|] )+/, ''], [/(?: [—–:;!?|])+$/, ''], [/(?<=[^ .,;])[.,;]$/, ''], [/^\(([^()]*)\)$/, '$1']];
/** Sans le code en ligne ni le gras, qui va par deux « ** » autour d'un texte : une étoile seule est un joker (« v* »), elle reste. */
const sansHabillage = (t) => String(t).replace(/`/g, '').replace(/\*\*(?! )([^*]*(?:\*[^*]+)*\*?)(?<! )\*\*/g, '$1');
/** La citation courte à chercher : sans code en ligne, gras ni bords. */
function citationEcrite(extrait) {
  let c = telQuEcrit(sansHabillage(extrait)), avant;
  do { avant = c; for (const [motif, reste] of BORDS) c = c.replace(motif, reste).trim(); } while (c !== avant);
  return c;
}
/** Ce qui peut toucher la citation sans en faire un autre mot (liste fermée) : devant, « ( », « $( », « | » et l'ouvrant d'une paire (italique,
 * apostrophe, code en ligne, gras) ; derrière, les fermants, puis un point, une virgule ou un point-virgule seul. « : », « ! » et « ? » seulement après
 * un fermant : collés au mot, ils peuvent être de la commande (« --grep=^feat: », « v? »). */
const DEVANT = /^(?:\$\(|[(|*_'`])*$/, DERRIERE = /^(?:[)|*_'`][:!?]?|[.,;](?![.,;]))*$/;
/** Les signes qui vont par paires : « app_ » n'est pas « _app_ ». */
const paires = (s) => [...s].filter((x) => "*_'`".includes(x)).sort().join('');
/** La citation trouvée au rang `i` de `t` y est seule, ou dans ses seuls habillages. */
function habillee(t, i, longueur) {
  const devant = t.slice(t.lastIndexOf(' ', i) + 1, i), derriere = t.slice(i + longueur).split(' ', 1)[0];
  return DEVANT.test(devant) && DERRIERE.test(derriere) && paires(devant) === paires(derriere);
}
/** Les formes où chercher une citation courte : le texte écrit, et sans ses sauts de ligne JSON ; chacun aussi sans code en ligne ni gras. */
const formes = (texte) => [String(texte), String(texte).replace(/\\[nrt]/g, ' ')].flatMap((x) => [x, sansHabillage(x)]).map(telQuEcrit);
/** `t` porte la citation `c`, signes et casse compris, sans la prolonger. */
function porte(t, c) {
  for (let i = t.indexOf(c); i >= 0; i = t.indexOf(c, i + 1)) if (habillee(t, i, c.length)) return true;
  return false;
}
/** Les mots d'un texte, sans aucun signe. */
const motsDe = (t) => sansChemins(normaliser(t)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Une recopie : autant de mots de suite que la demande, ou un extrait entier plus court. Mesuré sur les 737 rendus des contrats commités le 31-12-2026 :
 * 0 refus à tort avec 7 mots, 6 avec 6 (« message de refus ou de remède »). */
const MOTS_RECOPIE = 7;
/** En dessous, un extrait commun à la demande et à une raison est un tour de phrase (« avant l'intégration »), pas une recopie. La citation qu'un point
 * ne porte pas, elle, se cherche dans le contrat dès la longueur d'une phrase (PHRASE_MIN) : sur les 1114 rendus commités le 31-12-2026, les 3 qui
 * redisent une citation de 12 à 24 caractères la recopient mot pour mot (« une seule relecture », « ne rien changer d'autre »).
 * Une quatrième, « git am --3way », n'a ses 12 caractères qu'avec ses tirets (L1334). */
const RECOPIE_MIN = 25;

/** Les suites de mots de `extraits` qui font une recopie, par longueur, ajoutées à `suites` ; un extrait de moins de `min` caractères n'en est pas un.
 * Celui qui n'atteint `min` qu'avec ses signes (« git am --3way », L1334 ; un chemin n'y compte pas) est cherché tel qu'il est écrit (clé 0) : ses mots
 * seuls sont un tour de phrase. Décision des deux relectures de L1334 : on ne découpe plus ce texte ni n'en retire de signe (un motif trouvait
 * « --allow-empty » dans « --allow-empty-message », le découpage confondait « --grep=^feat: » et « --grep=^feat ») ; une écriture hors de la liste
 * fermée des habillages n'est pas vue, comme une paraphrase.
 * Limite gardée : l'extrait dont les lettres seules atteignent `min` (« git commit --allow-empty ») se compare sans ses signes, comme avant L1334. */
function suitesDe(extraits, min, suites = new Map()) {
  const ajouter = (n, x) => suites.set(n, (suites.get(n) ?? new Set()).add(x));
  for (const x of extraits) {
    const m = motsDe(x), n = Math.min(MOTS_RECOPIE, m.length), c = citationEcrite(x);
    if (m.join(' ').length >= min) for (let i = 0; i + n <= m.length; i++) ajouter(n, m.slice(i, i + n).join(' '));
    else if (sansChemins(c).length >= min) ajouter(0, c);
  }
  return suites;
}
/** `texte` contient une de ces suites de mots, ou porte une de ces citations écrites (clé 0). */
function recopie(texte, suites) {
  const m = motsDe(texte), t = formes(texte);
  return [...suites].some(([n, l]) => (n ? m.some((_, i) => l.has(m.slice(i, i + n).join(' '))) : [...l].some((c) => t.some((f) => porte(f, c)))));
}

/** `texte` est un extrait de la demande, ou en recopie une phrase. */
function citeLaDemande(texte, demande) {
  const t = normaliser(texte);
  return t.length >= PHRASE_MIN && (normaliser(demande).includes(t) || recopie(texte, suitesDe(phrasesDe(demande), PHRASE_MIN)));
}

const git = (cwd, ...a) => gitSpawnSync(a, { cwd, encoding: 'utf8', maxBuffer: 1 << 30 });
/** Le texte commité de `chemin`, fichier ordinaire suivi par git au HEAD de `worktree` ; null hors du dépôt, non suivi, dossier ou lien. */
function texteCommis(worktree, chemin) {
  return git(worktree, 'ls-tree', 'HEAD', '--', chemin).stdout.startsWith('100') ? git(worktree, 'show', `HEAD:${chemin}`).stdout : null;
}
/** L'entrée du lot dans le plan commité (`worktree` tout juste créé) ; null quand le plan n'est pas suivi par git ou n'a pas le lot. */
function planCommis(worktree, lot) {
  if (texteCommis(worktree, relative(worktree, formatDuPlan(worktree).fichier)) === null) return null;
  return lotPourRelecture(worktree, lot) ?? null;
}

/** Marque `publie` chaque point dont la citation est dans un texte que le dépôt porte déjà au commit de départ : le plan commité ou une pièce suivie par
 * git. Lui seul peut garder son texte et sa citation dans un contrat privé : la fiche, la revue ou la consigne jointes de hors du dépôt, une pièce ou une
 * note pas encore commitées, ne sont pas publiées par le contrat. La marque reste dans la copie locale : une relance attend les mêmes points. */
export function marquerPublies(worktree, c) {
  const textes = new Map();
  const texteDe = (source) => {
    if (source === 'demande') return null;
    if (!textes.has(source)) textes.set(source, source === 'plan' ? planCommis(worktree, c.lot) : texteCommis(worktree, source));
    return textes.get(source);
  };
  return { ...c, points: c.points.map((p) => {
    const t = texteDe(p.source ?? '');
    return { ...p, publie: t !== null && normaliser(t).includes(normaliser(p.citation)) };
  }) };
}

/** Un point tel qu'il est commité : entier quand il est marqué `publie` (marquerPublies), que sa citation n'est pas introuvable (ni invérifiable : pièce
 * binaire) et qu'il ne reprend rien de la demande ; sinon son numéro, et sa source quand c'est la demande, le plan ou une pièce hors du dépôt (dite par
 * son nom, pas par son chemin sur la machine). */
function pointCommis(p, demande) {
  const { n, texte, ou, citation, source } = p, sure = p.citation_verifiee !== false && p.citation_verifiee !== null;
  if (p.publie === true && sure && ![texte, ou, citation].some((x) => citeLaDemande(x, demande))) return { n, texte, source, ou, citation };
  if (source === 'demande' || source === 'plan') return { n, source };
  return { n, ...(isAbsolute(source ?? '') && p.citation_verifiee !== false ? { source: basename(source) } : {}) };
}
/** Les points commités d'un contrat entier, sans leurs rendus : ce que le contrôle de fin attend. */
export const pointsCommis = (c) => c.points.map((p) => pointCommis(p, c.demande ?? ''));
/** Le fichier commité d'un contrat privé. */
export const contratCommis = (c, empreinte) => ({ lot: c.lot, empreinte,
  points: pointsCommis(c).map((p, i) => ({ ...p, rendu: c.points[i].rendu ?? null })) });

/** Ce qu'un rendu dit librement d'un champ : tout, sauf le chemin de la preuve. */
function texteDuChamp([k, v]) {
  if (typeof v !== 'string') return JSON.stringify(v);
  return k === 'preuve' ? v.trim().replace(/^\S+/, '') : v;
}
const texteDuRendu = (r) => Object.entries(r && typeof r === 'object' ? r : {}).map(texteDuChamp).join(' ');

/** Les suites de mots de la demande et des citations que le fichier commité ne porte pas ; `min` : la longueur dès laquelle une de ces citations,
 * reprise entière, est une recopie. */
const suitesGardees = ({ demande, points, commis }, min = PHRASE_MIN) => suitesDe(
  points.filter((_, i) => commis[i].citation === undefined).map((p) => p.citation), min, suitesDe(phrasesDe(demande), RECOPIE_MIN));

/** Un contrat en clair qui devient privé : ses rendus qui recopient la demande sont à refaire (null), leur nombre est dit. */
export function sansRecopies(c) {
  const suites = suitesGardees({ demande: c.demande, points: c.points, commis: pointsCommis(c) });
  const points = c.points.map((p) => (p.rendu && recopie(texteDuRendu(p.rendu), suites) ? { ...p, rendu: null } : p));
  return { points, retires: points.filter((p, i) => p !== c.points[i]).length };
}

/** Les clés de `o` hors de `permises`, dites ; null quand il n'y en a pas. */
function clesEnTrop(o, permises) {
  const l = Object.keys(o).filter((k) => !permises.includes(k)).map((k) => `« ${k} »`);
  return l.length ? `${l.join(', ')} en trop : contrat privé (run.privateContract), à retirer du fichier` : null;
}

/** Ce que la session a remis de la demande dans un point du fichier commité. `connu` : le même point au lancement. */
function ecartsDuPoint(p, connu, suites) {
  if (!connu) return [{ n: p?.n, texte: 'point ajouté', pourquoi: 'ajouté depuis le lancement : un contrat privé n\'en reçoit pas, à retirer du fichier' }];
  return [clesEnTrop(p, ['n', 'texte', 'source', 'ou', 'citation', 'rendu']),
    recopie(texteDuRendu(p.rendu), suites) ? 'son rendu recopie la demande : contrat privé (run.privateContract), à dire autrement' : null]
    .filter(Boolean).map((pourquoi) => ({ n: p.n, texte: connu.texte, pourquoi }));
}

/** Ce que la session a remis de la demande dans le fichier commité `c` d'un contrat privé (`instantane` : celui du lancement) : { n, texte, pourquoi }. */
export function ecartsPrives(c, instantane) {
  const textes = new Map(instantane.points.map((p) => [p.n, p])), suites = suitesGardees(instantane);
  const duFichier = [clesEnTrop(c, ['lot', 'empreinte', 'points']),
    c.empreinte === instantane.empreinte ? null : `« empreinte » changée ou retirée depuis le lancement (attendue : ${instantane.empreinte})`];
  return [...duFichier.filter(Boolean).map((pourquoi) => ({ n: 0, texte: 'le fichier du contrat', pourquoi })),
    ...c.points.flatMap((p) => ecartsDuPoint(p, textes.get(p?.n), suites))];
}

const CHAMPS = ['texte', 'source', 'ou', 'citation'];
/** Un point d'une version commitée du contrat porte de la demande : un champ que le lancement n'y a pas mis, ou une recopie. */
function pointFuit(p, commis, suites) {
  const ajoutes = Object.entries(p ?? {}).filter(([k, v]) => k !== 'n' && k !== 'rendu' && v !== commis?.[k]);
  const masque = commis && commis.citation === undefined;
  return ajoutes.some(([k, v]) => (masque && CHAMPS.includes(k)) || recopie(JSON.stringify(v), suites)) || recopie(texteDuRendu(p?.rendu), suites);
}
/** Une version commitée du contrat (son texte) porte de la demande. */
function versionFuit(texte, instantane, suites) {
  let c;
  try { c = JSON.parse(texte); } catch { return recopie(texte, suites); }
  const commis = new Map(instantane.commis.map((p) => [p.n, p]));
  return c?.demande !== undefined || recopie(JSON.stringify({ ...c, points: null }), suites)
    || (Array.isArray(c?.points) ? c.points : []).some((p) => pointFuit(p, commis.get(p?.n), suites));
}

/** D'où partent les commits du run : son ancêtre commun avec la branche de départ `cible` (juste après un rebase aussi) ; null si git ne le dit pas. */
function departDuRun(cwd, cible) {
  const r = cible ? git(cwd, 'merge-base', 'HEAD', cible) : null;
  return r?.status === 0 ? r.stdout.trim() : null;
}

/** Les commits du run dont le contrat `f` porte la demande, même retirée depuis : ils seraient intégrés avec elle. { n, texte, pourquoi } avec le geste. */
export function fuitesPassees(cwd, f, lot, instantane, cible) {
  const depart = departDuRun(cwd, cible);
  if (!depart) return [];
  const suites = suitesGardees(instantane), commits = git(cwd, 'log', '--format=%H', `${depart}..HEAD`, '--', f).stdout.split('\n').filter(Boolean);
  const fuient = commits.filter((c) => { const v = git(cwd, 'show', `${c}:${f}`); return v.status === 0 && versionFuit(v.stdout, instantane, suites); });
  return fuient.length ? [{ n: 0, texte: 'les commits du run', pourquoi: `la demande est dans le contrat de ${fuient.map((c) => c.slice(0, 9)).join(', ')} : `
    + 'la retirer du fichier ne suffit pas, ces commits seraient intégrés ; une fois le fichier corrigé, réunis les commits du run en un seul : '
    + `git add -A && git reset --soft ${depart} && git commit -m "feat(${lot}): travail du lot"` }] : [];
}

/** Les autres fichiers et les messages des commits du run qui recopient la demande : dits au lead, jamais un refus (une demande cite un message à écrire,
 * un nom de test ; mesuré : 2 lots sur 9). */
export function recopiesAilleurs(cwd, f, instantane, cible) {
  const depart = departDuRun(cwd, cible);
  if (!depart) return [];
  const suites = suitesGardees(instantane, RECOPIE_MIN); // hors du contrat, une citation courte est partout : la ⚠ ne nommerait plus rien
  const noms = git(cwd, 'diff', '--name-only', '--no-renames', '-z', '--diff-filter=d', depart, 'HEAD').stdout.split('\0').filter((x) => x && x !== f);
  const ajoute = (n) => git(cwd, 'diff', '-U0', '--no-renames', '--no-ext-diff', '--no-color', depart, 'HEAD', '--', `:(top,literal)${n}`).stdout.split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n');
  const message = recopie(git(cwd, 'log', '--no-show-signature', '--format=%B', `${depart}..HEAD`).stdout, suites) ? ['un message de commit'] : [];
  return [...noms.filter((n) => recopie(ajoute(n), suites)), ...message];
}
