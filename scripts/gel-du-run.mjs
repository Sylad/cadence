// La base de formatage gelée au premier passage, en run (L1070/t1, revue r2). La porte l'écrivait dans le worktree sans la commiter : l'arbre n'était
// plus égal au commit jugé (aucun verdict noté), la base partait avec le worktree (chaque lot re-mesurait son départ, et un fichier mal formaté commité
// hors porte était gelé sans bruit), et le rebase cassait dès qu'elle arrivait sur la cible. Le run la gèle donc lui-même AVANT sa porte, à la mesure
// du départ (la même que celle de la porte : gelerAuPremierPassage), et la commite seule en un commit du lot : la porte juge le commit qui sera
// intégré, base comprise, et la cible la reçoit avec le lot. Le commit porte un trailer : le run le retire avant un rebase ou une reprise de session
// (v2/src/run/regenerer.ts, comme une régénération), puis le geste est rejoué sur la cible à jour — si la base y est arrivée, il n'y a plus rien à geler.
import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandePorte, lireAnalyse, mesurerOutil, outilsAuDepart } from './analyse.mjs';
import { nommerFichiers } from './arbre-non-commite.mjs';
import { avecFormateurs } from './formatage.mjs';
import { ecrireGels, gelerAuPremierPassage, LIGNE_GEL } from './formatage-gel.mjs';
import { lireSiPresent } from './lot-de-config.mjs';
import { jouerSousPlafond, plafondDuRun } from './plafond-memoire.mjs';
import { lireRef, serialiser } from './qualite.mjs';

/** Trailer du commit de gel : `<trailer>: <id du run>`. */
export const TRAILER_GEL = 'Cadence-Run-Gel';
const SCRIPT = fileURLToPath(import.meta.url);
const GEL_MS = 30 * 60_000; // la mesure d'un outil est déjà bornée à 20 min (mesurerOutil)
const COMMITEE = 'base de formatage gelée au premier passage, commitée par le run avant la porte (L1070)';
const cite = (s) => (/^[\w./@+=,:-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const fin = (texte) => `${texte ?? ''}`.trim().split('\n').slice(-3).join(' ⏎ ');

/** Au détail d'un run intégré : la ligne de ses commits de gel arrivés sur la cible (aucune sans commit). */
export const lignesGelCommite = (commits) => (commits.length ? [`${COMMITEE} : commit ${commits.join(', ')}`] : []);

/**
 * Avant la porte d'un run (`cmds`, ses commandes ; rien sans l'étape analyse contre `cible`) : joue le gel seul dans le worktree, sous le plafond mémoire
 * de la porte, puis commite — seules, hooks du dépôt compris — les bases gelées que git ne suit pas : celle que le geste vient d'écrire, ou une base non
 * suivie déjà là et ÉGALE à la mesure du départ (la session a joué cadence analyse) ; une base différente est laissée à la porte, qui la juge.
 * Rend les lignes à dire au journal. Un échec (formateur muet, commit refusé) ne laisse rien derrière lui et est dit : la porte jouée ensuite tranche.
 */
export function commiterLeGel({ worktree, cible, cmds, lot, id }) {
  if (!cmds.includes(commandePorte(cible))) return [];
  const commande = [process.execPath, SCRIPT, cible].map(cite).join(' ');
  const { r } = jouerSousPlafond(plafondDuRun(worktree), commande, { cwd: worktree, encoding: 'utf8', timeout: GEL_MS, maxBuffer: 64 << 20 });
  let gels;
  try { gels = r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').at(-1)) : null; } catch { gels = null; }
  if (!gels) return [`base de formatage non gelée avant la porte (L1070) : ${fin(r.stderr) || r.error?.message || `code ${r.status}`} — la porte le dira`];
  const git = (...a) => spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd: worktree, encoding: 'utf8' });
  const neufs = gels.filter((g) => git('status', '--porcelain', '--untracked-files=all', '--', g.fichier).stdout.startsWith('?? '));
  if (!neufs.length) return [];
  const fichiers = neufs.map((g) => g.fichier);
  const dites = r.stderr.split('\n').filter((l) => l.startsWith(LIGNE_GEL)).join('\n');
  const message = `chore${lot ? `(${lot})` : ''}: gèle la base de formatage au premier passage (cadence run ${id})\n\n${dites}\n\n${TRAILER_GEL}: ${id}`;
  const add = git('add', '--', ...fichiers);
  const commit = add.status === 0 ? git('commit', '-q', '-m', message, '--', ...fichiers) : add;
  if (commit.status !== 0) { // le plus souvent un hook pre-commit du dépôt, ou un .gitignore qui couvre la base
    git('reset', '-q', '--', ...fichiers);
    for (const g of neufs.filter((x) => x.ecrite)) rmSync(join(worktree, g.fichier), { force: true });
    const refus = fin(`${commit.stdout}${commit.stderr}`);
    return [`base de formatage gelée NON commitée avant la porte (L1070) : ${nommerFichiers(fichiers)} — git : ${refus} — la porte l'écrira, non versionnée`];
  }
  return [`${COMMITEE} : commit ${git('rev-parse', '--short', 'HEAD').stdout.trim()} (${nommerFichiers(fichiers)})`];
}

// L1076 (revue r3 de L1070) : un commit de gel refusé (hook) laisse la porte écrire la base, non suivie ; si la cible la reçoit entre-temps (un autre lot),
// git refuse le rebase (« untracked working tree files would be overwritten ») et le run le prenait pour un conflit sans fichier. Seule la base du formatage
// est retirée : jamais intégrée (non suivie), elle n'a plus d'objet quand la cible porte la sienne, versionnée, que la porte rejouée lira au départ.
// Revue r1 : elle est mise de côté (dans le dossier git du worktree), pas effacée, et remise en place si le rebase n'aboutit pas (un autre fichier non suivi
// bloque le checkout, conflit abandonné) ; la présence sur la cible se lit sans charger le blob (une base de 4 Mio dépassait le tampon : ENOBUFS).
// Revue r2 : la copie est rangée sous le sha visé (`<dossier git>/cadence-gels-l1076/<sha>/<base>`) : dès que HEAD descend de ce sha, le rebase a abouti et
// elle est oubliée, quoi que la cible fasse ensuite de la base (une copie gardée ressuscitait une base que la cible avait supprimée). Le retrait est un
// déplacement (rename), pas une copie puis un effacement : ce qu'un autre écrit entre les deux n'est plus perdu, et la comparaison dite au journal est
// celle du fichier mis de côté. La remise pose la base par un lien (atomique, refuse une place prise) : ni fichier tronqué, ni base plus récente écrasée.
// Revue r3 : la remise a lieu avant CHAQUE session du run (`session()` de v2/src/run/run.ts), celle du conflit comprise, plus seulement au départ ; sans
// liens physiques, la base est créée en exclusivité (jamais un rename par-dessus) ; la base « prise » à côté de sa place par un arrêt en EXDEV est retrouvée.
const BASE_FORMAT = /^\.cadence\/analyse\/format-[^/]+\.json$/;
const COPIE = /^(?:([0-9a-f]{40,64})\/)?(\.cadence\/analyse\/format-[^/]+\.json)$/; // sans sha : une copie mise de côté avant la revue r2
const DE_COTE = 'cadence-gels-l1076';
const gitIci = (worktree) => (...a) => spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd: worktree, encoding: 'utf8' });
/** Un chemin du dossier git du worktree ; null si git ne répond pas (worktree retiré) : rien n'est alors lu ni écrit. */
const cheminGit = (worktree, nom) => {
  const r = gitIci(worktree)('rev-parse', '--git-path', nom);
  return r.status === 0 && r.stdout.trim() ? resolve(worktree, r.stdout.trim()) : null;
};
const enRebase = (worktree) => ['rebase-merge', 'rebase-apply'].some((d) => { const c = cheminGit(worktree, d); return c !== null && existsSync(c); });
/**
 * Un nombre JSON tel qu'il est ÉCRIT, sous une forme décimale exacte (signe, chiffres sans zéro de tête ni de queue, exposant) : `1`, `1.0` et `10e-1` sont
 * égaux ; `1e400` et `2e400` (tous deux Infinity une fois lus), 2^53 et 2^53+1 (le même flottant) ne le sont pas. Revue r3 : plus de `String(valeur)`.
 */
const decimal = (ecrit) => {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(ecrit);
  if (!m) return ecrit;
  const chiffres = `${m[2]}${m[3] ?? ''}`.replace(/^0+/, '');
  let fin = chiffres.length;
  while (fin && chiffres[fin - 1] === '0') fin -= 1; // les zéros de queue passent dans l'exposant
  return fin ? `${m[1]}${chiffres.slice(0, fin)}e${BigInt(m[4] ?? 0) - BigInt((m[3] ?? '').length) + BigInt(chiffres.length - fin)}` : '0';
};
class Nombre { constructor(ecrit) { this.ecrit = ecrit; } }
/** Le JSON relu, chaque nombre gardé avec son texte d'origine (`source` du reviver, Node ≥ 21 ; à défaut sa valeur). */
const relire = (texte) => JSON.parse(texte, (_, v, contexte) => (typeof v === 'number' ? new Nombre(contexte?.source ?? String(v)) : v));
/** Forme canonique d'un JSON relu : clés triées à chaque niveau, chaque nature étiquetée (`42`, `{}`, `[]`, `null` et `1e400` ne se confondent pas). */
const canon = (v) => (v instanceof Nombre ? ['nombre', decimal(v.ecrit)] : Array.isArray(v) ? ['liste', v.map(canon)]
  : v && typeof v === 'object' ? ['objet', Object.keys(v).sort().map((k) => [k, canon(v[k])])] : ['valeur', v]);
/** Même mesure (JSON relu, clés triées) : deux écritures d'une même base sont égales ; un JSON illisible n'égale que lui-même, octet pour octet. */
const memeMesure = (a, b) => { try { return JSON.stringify(canon(relire(a))) === JSON.stringify(canon(relire(b))); } catch { return a === b; } };
/** Un fichier de travail à côté de `chemin`, sur son volume ; `role` distingue la base prise de la copie en cours (elles peuvent être voisines). */
const voisin = (chemin, role) => join(dirname(chemin), `.${basename(chemin)}.l1076-${role}-${process.pid}`);

/** La base de `sha` comparée à `fichier` (la base `f` mise de côté) : identique (empreinte ou mesure), différente, ou non comparée (illisible). */
function comparer(git, worktree, sha, f, fichier) {
  const leur = git('rev-parse', `${sha}:${f}`).stdout.trim();
  if (leur && leur === git('hash-object', `--path=${f}`, '--', fichier).stdout.trim()) return ', identique';
  const taille = Number(git('cat-file', '-s', `${sha}:${f}`).stdout.trim()) || 0;
  const blob = spawnSync('git', ['cat-file', 'blob', `${sha}:${f}`], { cwd: worktree, encoding: 'utf8', maxBuffer: taille + 1024 });
  if (blob.status !== 0 || blob.error) return `, non comparée (${blob.error?.message ?? fin(blob.stderr)}) : celle de la cible fait foi`;
  let notre;
  try { notre = readFileSync(fichier, 'utf8'); } catch (e) { return `, non comparée (${e.message}) : celle de la cible fait foi`; }
  return memeMesure(notre, blob.stdout) ? ', identique' : ', différente de celle du worktree : celle de la cible fait foi';
}

/**
 * Pose `source` à `place` sans jamais écraser ce qui s'y trouve ni y laisser un fichier à moitié écrit : un lien (atomique, refusé si la place est prise) ;
 * sur un autre volume, une copie complète à côté de la place, puis le lien. Rend false si la place est prise (ce qui y est, plus récent, est gardé).
 * Sur un volume sans liens physiques (revue r3) : la place est créée en exclusivité (`wx`, refusée si elle est prise, même à l'instant) puis écrite ; un
 * échec d'écriture retire ce fichier, qui est le nôtre. Jamais un rename, qui remplaçait une base écrite entre le test et lui.
 */
function poserSansEcraser(source, place) {
  mkdirSync(dirname(place), { recursive: true });
  try { linkSync(source, place); return true; } catch (e) { if (e.code === 'EEXIST') return false; }
  const tmp = voisin(place, 'copie');
  try {
    copyFileSync(source, tmp);
    try { linkSync(tmp, place); return true; } catch (e) { if (e.code === 'EEXIST') return false; }
    return creerSeul(place, readFileSync(tmp));
  } finally { rmSync(tmp, { force: true }); }
}
/** Crée `place` en exclusivité et y écrit `contenu` ; false si la place est prise ; un échec d'écriture retire le fichier créé (le nôtre) et lève. */
function creerSeul(place, contenu) {
  let fd;
  try { fd = openSync(place, 'wx'); } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
  try { writeFileSync(fd, contenu); } catch (e) {
    rmSync(place, { force: true });
    throw e;
  } finally { closeSync(fd); }
  return true;
}

/**
 * Déplace `source` vers `dest` d'un seul geste (rename) ; sur un autre volume, la base est d'abord prise par un rename à côté d'elle (ce qui est écrit
 * ensuite à sa place n'est pas touché), copiée en entier, puis la copie remplace `dest`. Un échec rend la base à sa place et lève ; si même cela échoue,
 * l'erreur porte `reste`, le chemin où elle se trouve.
 */
function deplacer(source, dest) {
  try { renameSync(source, dest); return; } catch (e) { if (e.code !== 'EXDEV') throw e; }
  const prise = voisin(source, 'prise'), tmp = voisin(dest, 'copie');
  renameSync(source, prise);
  try { copyFileSync(prise, tmp); renameSync(tmp, dest); } catch (e) {
    rmSync(tmp, { force: true });
    try { poserSansEcraser(prise, source); } catch { e.reste = prise; throw e; }
    rmSync(prise, { force: true });
    throw e;
  }
  rmSync(prise, { force: true });
}

/** Les copies mises de côté, la plus récemment écrite d'abord : le sha visé par le rebase (absent d'une copie d'avant la revue r2), la base, son chemin. */
function copiesDeCote(dossier) {
  const quand = (c) => { try { return statSync(c).mtimeMs; } catch { return 0; } };
  return readdirSync(dossier, { recursive: true }).map((x) => COPIE.exec(String(x).split(sep).join('/'))).filter(Boolean)
    .map(([nom, sha, f]) => ({ sha, f, chemin: join(dossier, nom), quand: quand(join(dossier, nom)) })).sort((a, b) => b.quand - a.quand);
}

// Revue r3 : ce qu'un arrêt laisse à côté de la base, dans le worktree. `prise` : la base elle-même, renommée par `deplacer` (EXDEV) et jamais rendue ni
// effacée — elle est entière ; `copie` : une copie de travail de `poserSansEcraser`, peut-être partielle, jamais posée.
const RESTE = /^\.(format-[^/]+\.json)\.l1076-(prise|copie)-\d+$/;
function restesACote(worktree) {
  const d = join(worktree, '.cadence', 'analyse'), quand = (c) => { try { return statSync(c).mtimeMs; } catch { return 0; } };
  let noms;
  try { noms = readdirSync(d); } catch { return []; }
  return noms.map((n) => RESTE.exec(n)).filter(Boolean)
    .map(([nom, base, role]) => ({ f: `.cadence/analyse/${base}`, chemin: join(d, nom), role, quand: quand(join(d, nom)) })).sort((a, b) => b.quand - a.quand);
}

/**
 * Déplace la base `f` (`ici`) vers `copie` et oublie les copies plus anciennes de la même base (une autre cible). Rend null si c'est fait ; sinon la ligne
 * à dire (`vers` : la cible visée), qui dit où la base se trouve vraiment — ou '' si elle a disparu depuis la liste (un autre l'a retirée : rien ne gêne plus).
 */
function mettreDeCote(dossier, f, ici, copie, vers) {
  try {
    mkdirSync(dirname(copie), { recursive: true });
    deplacer(ici, copie); // une copie plus ancienne du même chemin est remplacée : celle du worktree est la plus récente
  } catch (e) {
    if (e.reste) return `base de formatage non suivie déplacée (L1076) : ${f} — mise de côté impossible (${e.message}) ; elle reste dans ${e.reste}`;
    return existsSync(ici) ? `base de formatage non suivie gardée (L1076) : ${f} — mise de côté impossible (${e.message}) : le rebase sur ${vers} la trouvera` : '';
  }
  for (const c of copiesDeCote(dossier).filter((x) => x.f === f && x.chemin !== copie)) rmSync(c.chemin, { force: true });
  return null;
}

/**
 * Avant un rebase du worktree sur `cible` (un sha ou une ref, lu une fois) : met de côté les bases de formatage non suivies que `cible` porte. Tout autre
 * fichier non suivi est laissé (le rebase le dira) ; rien si HEAD descend déjà de `cible` (le rebase ne change aucun fichier). Rend les lignes à dire au
 * journal, une par base ; `rendreGelsDeCote` la rend si le rebase n'aboutit pas.
 */
export function retirerGelsNonSuivis(worktree, cible) {
  const git = gitIci(worktree), dossier = cheminGit(worktree, DE_COTE);
  const sha = git('rev-parse', '--verify', '-q', `${cible}^{commit}`).stdout.trim();
  if (!sha || !dossier || git('merge-base', '--is-ancestor', sha, 'HEAD').status === 0) return [];
  const lignes = [];
  for (const f of git('ls-files', '-z', '--others', '--exclude-standard', '--', '.cadence/analyse').stdout.split('\0').filter((x) => BASE_FORMAT.test(x))) {
    if (git('cat-file', '-e', `${sha}:${f}`).status !== 0) continue; // la cible ne la porte pas : le rebase passe, la base reste à la porte
    const copie = join(dossier, sha, f);
    const echec = mettreDeCote(dossier, f, join(worktree, f), copie, sha.slice(0, 7));
    if (echec === null) lignes.push(`base de formatage non suivie retirée avant le rebase (L1076) : ${f} — ${sha.slice(0, 7)} la porte déjà, versionnée${comparer(git, worktree, sha, f, copie)}`);
    else if (echec) lignes.push(echec);
  }
  return lignes;
}

/** La remise de `c` est due : ce n'est pas une copie de travail, son rebase n'a pas abouti, la place est libre et HEAD ne suit pas la base. */
const due = (git, worktree, c) => c.role !== 'copie' && !(c.sha && git('merge-base', '--is-ancestor', c.sha, 'HEAD').status === 0)
  && !existsSync(join(worktree, c.f)) && git('cat-file', '-e', `HEAD:${c.f}`).status !== 0;

/**
 * Hors d'un rebase en cours : rend au worktree chaque base mise de côté dont le rebase n'a pas abouti (HEAD ne descend pas du sha visé), que HEAD ne suit
 * pas et dont la place est libre ; oublie les autres (rebase passé : celle de la cible fait foi, même si la cible la supprime ensuite ; ou un fichier plus
 * récent à sa place). À appeler après un rebase, réussi ou non, et avant CHAQUE session du run (revue r3 : celle du conflit comprise, et un run coupé entre
 * le retrait et le rebase). Les copies rangées passent d'abord ; puis ce qu'un arrêt a laissé à côté de la base (`restesACote`) : une base « prise » est
 * rendue aux mêmes conditions, une copie de travail est effacée. Rend les lignes à dire au journal.
 */
export function rendreGelsDeCote(worktree) {
  const dossier = cheminGit(worktree, DE_COTE);
  if (!dossier) return [];
  const rangees = existsSync(dossier) && statSync(dossier).isDirectory(), aVoir = [...(rangees ? copiesDeCote(dossier) : []), ...restesACote(worktree)];
  if (!aVoir.length || enRebase(worktree)) return [];
  const git = gitIci(worktree), lignes = [];
  for (const c of aVoir) {
    try {
      const pourquoi = c.role === 'prise' ? 'retrouvée à côté de sa place après un arrêt pendant sa mise de côté' : 'le rebase n\'a pas abouti';
      const posee = due(git, worktree, c) && poserSansEcraser(c.chemin, join(worktree, c.f));
      rmSync(c.chemin, { force: true });
      if (posee) lignes.push(`base de formatage non suivie remise en place (L1076) : ${c.f} — ${pourquoi}`);
    } catch (e) {
      lignes.push(`base de formatage non suivie NON remise en place (L1076) : ${c.f} — ${e.message} ; sa copie reste dans ${c.chemin}`);
    }
  }
  if (rangees && !copiesDeCote(dossier).length) rmSync(dossier, { recursive: true, force: true });
  return lignes;
}

/** Abandonne un rebase en cours (une résolution coupée ou ratée), puis rend les bases mises de côté (`rendreGelsDeCote`) ; rend les lignes au journal. */
export function abandonnerRebase(worktree) {
  if (enRebase(worktree)) gitIci(worktree)('rebase', '--abort');
  return rendreGelsDeCote(worktree);
}

/** Le gel seul, sans rien juger : les bases que la porte `--contre <contre>` gèlerait au premier passage (les outils, le départ et la mesure de la porte). */
async function gelerSeul(cwd, contre) {
  const { parse } = await import('yaml');
  const y = join(cwd, 'cadence.yaml');
  const outils = avecFormateurs(lireAnalyse(existsSync(y) ? parse(readFileSync(y, 'utf8'))?.analyse : undefined, 'cadence.yaml'), (f) => lireSiPresent(cwd, f));
  const ref = lireRef(resolve(cwd), contre);
  return gelerAuPremierPassage({ racine: cwd, outils, ref, departs: outilsAuDepart(ref, parse), contre, mesurer: mesurerOutil }).gels;
}

// `node gel-du-run.mjs <cible>` dans le worktree : écrit les bases gelées qui manquent, dit chacune sur stderr (la ligne de la porte), et rend sur stdout,
// en JSON, celles dont le fichier de l'arbre est égal à la mesure du départ (`ecrite` : par ce passage).
if (process.argv[1] === SCRIPT) {
  const cwd = process.cwd();
  try {
    const gels = await gelerSeul(cwd, process.argv[2]);
    const absentes = new Set(gels.filter((g) => !existsSync(g.fichier)).map((g) => g.fichier));
    ecrireGels({ out: (l) => console.error(l) }, gels);
    const egales = gels.filter((g) => readFileSync(g.fichier, 'utf8') === serialiser(g.mesure));
    console.log(JSON.stringify(egales.map((g) => ({ fichier: relative(cwd, g.fichier), ecrite: absentes.has(g.fichier) }))));
  } catch (e) {
    console.error(`analyse : ${e.message}`);
    process.exitCode = 2;
  }
}
