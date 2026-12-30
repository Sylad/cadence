// Golden master des commandes documentées (docs/etudes/nettoyage-L1029.md §3.2 a).
// Usage : node scripts/golden-master.mjs --enregistrer | --rejouer [--paquet <dossier>] [--golden <dossier>] [--cas <préfixe>]
// Chaque cas joue une commande de cadence ou de raf d'un paquet jetable (src/ et v2/src compilés hors du dépôt) dans une copie neuve d'un
// dépôt-fixture, avec un environnement figé : HOME propre au cas, TZ, LANG, RAF_TODAY, dates git, horloge de Node, PATH réduit aux OUTILS (ni claude ni npm).
// Sortie, code, commits créés (étiquetés, auteur, committer, dates, parent), diff, et ce que le cas écrit hors de l'arbre suivi (.git hors objets,
// refs, tags annotés, HOME, TMPDIR, dossier parent du projet, fichiers ignorés) sont normalisés (chemins, sha de commit → <commit N>, durées), un
// fichier par cas dans test/golden/. Rien d'autre n'est effacé ni confondu : aucun trim, saut de ligne final, lignes vides finales et blancs de fin
// de ligne rendus visibles (`␤`, `␠`, `␉`, ces signes échappés par `␛` s'ils sont dans le contenu), binaire rendu par sa taille et l'empreinte de son
// contenu, dates git dans un format explicite (le même pour toute version de git), secondes d'un instant gardées.
// --rejouer compare sans rien écrire : code 0 sans écart, 1 avec écarts (un bloc par cas), 2 pour un usage ou un paquet faux.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CAS, preparerFixture } from './golden-master-cas.mjs';
import { empreinteArbre } from './golden-master-arbre.mjs';
import { diffEtIndex } from './golden-master-diff.mjs';
import {
  IDENTITE, SANS_SAUT_FINAL, VIDE, binaire, blancsVisibles, contenuNormalise, echapper, entreeDe, exact, fichierNeuf, fichiersSous, memeEntree,
  memesFichiers, nomVisible, rendu,
} from './golden-master-rendu.mjs';
import { gitSync } from './git-tampon.mjs';

export { SANS_SAUT_FINAL, VIDE, binaire, blancsVisibles, contenuNormalise, echapper, entreeDe, exact, fichierNeuf, memesFichiers, nomVisible, rendu };
export { texteFidele } from './golden-master-rendu.mjs';

const DEPOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const GOLDEN = join(DEPOT, 'test', 'golden');
/** L'instant figé de chaque cas : RAF_TODAY, dates git, et l'horloge de Node (scripts/golden-master-horloge.mjs), qui n'en bouge pas pendant DELAI_CAS. */
export const INSTANT = '2026-12-01T10:00:00Z';
/** Les outils du PATH réduit (liés depuis le PATH de l'appelant) : docs/mesures/golden-master-l1032.md les nomme tous. */
export const OUTILS = ['node', 'git', 'sh', 'bash', 'env', 'cat', 'sed', 'grep', 'ls', 'mkdir', 'rm', 'cp', 'mv', 'date', 'uname', 'head', 'tail', 'tr', 'dirname', 'basename', 'wc'];
/** Le délai d'un cas : bien plus court que le pas de l'horloge figée (PAS_HORLOGE), qui ne bouge donc jamais pendant un cas. */
export const DELAI_CAS = 60_000;
/** Le pas de l'horloge figée (scripts/golden-master-horloge.mjs, `GOLDEN_PAS`) : dix fois le délai d'un cas. */
export const PAS_HORLOGE = 10 * DELAI_CAS;
/**
 * Les cas joués à la fois : un par cœur, 8 au plus (L1283). À un cas pour deux cœurs, les 4 cœurs du runner GitHub n'en jouaient que 2, à égalité avec
 * les 3 autres workers de vitest ; mesures dans docs/mesures/golden-master-l1032.md.
 */
export const casEnParallele = (coeurs = availableParallelism()) => Math.max(1, Math.min(8, Math.floor(coeurs)));
/**
 * L1270 : la borne d'un rejeu de `n` cas, par `paralleles` à la fois : la somme des délais de cas qu'il peut enchaîner (chaque cas est tué à `delaiCas`,
 * son écart dit SIGKILL et son nom), plus l'aide générale et `lecture--aide` jouées à part. Un rejeu lent n'est pas un écart ; un cas bloqué en est un.
 */
export const delaiDuRejeu = (n, { paralleles = casEnParallele(), delaiCas = DELAI_CAS } = {}) => (Math.ceil(n / Math.max(1, paralleles)) + 2) * delaiCas;
const USAGE = 'usage : node scripts/golden-master.mjs --enregistrer | --rejouer [--paquet <dossier>] [--golden <dossier>] [--cas <préfixe>]';

/** Paquet jetable, de la forme du paquet publié : `files` de package.json copiés, dist/ et v2/dist/ compilés depuis les sources, node_modules lié. */
export function construirePaquet(dans) {
  const pkg = join(dans, 'paquet');
  const tsc = join(DEPOT, 'node_modules/typescript/bin/tsc');
  const files = JSON.parse(readFileSync(join(DEPOT, 'package.json'), 'utf8')).files;
  for (const f of [...files, 'package.json'])
    if (!['dist', 'v2/dist'].includes(f) && existsSync(join(DEPOT, f))) cpSync(join(DEPOT, f), join(pkg, f), { recursive: true });
  execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json', '--outDir', join(pkg, 'dist')], { cwd: DEPOT, stdio: 'pipe' });
  execFileSync(process.execPath, [tsc, '-p', 'v2/tsconfig.json', '--outDir', join(pkg, 'v2', 'dist')], { cwd: DEPOT, stdio: 'pipe' });
  symlinkSync(join(DEPOT, 'node_modules'), join(pkg, 'node_modules'), 'dir');
  return pkg;
}

/** Une erreur d'usage ou d'environnement : `main` la dit et rend 2. */
class ErreurGolden extends Error {}

/** PATH réduit : des liens vers les seuls OUTILS, trouvés dans le PATH de l'appelant ; un outil absent est un refus (la sortie dépendrait de la machine). */
export function cheminReduit(dans, chemin = process.env.PATH ?? '') {
  const bin = join(dans, 'bin');
  const dossiers = chemin.split(delimiter).filter(Boolean);
  const trouves = OUTILS.map((outil) => [outil, outil === 'node' ? process.execPath : dossiers.map((d) => join(d, outil)).find((p) => existsSync(p))]);
  const absents = trouves.filter(([, t]) => !t).map(([o]) => o);
  if (absents.length > 0) throw new ErreurGolden(`outil introuvable dans le PATH : ${absents.join(', ')} (le golden master lie ${OUTILS.join(', ')})`);
  mkdirSync(bin, { recursive: true });
  for (const [outil, trouve] of trouves) symlinkSync(trouve, join(bin, outil));
  return bin;
}

/**
 * `--import` de NODE_OPTIONS par l'URL file:// du module : NODE_OPTIONS coupe aux espaces hors guillemets, et Node lit `--import` comme une URL ;
 * l'URL encode espaces, guillemets, `#` et `%` : le chemin du dépôt peut les contenir (une barre oblique inverse, jamais : Node la refuse partout).
 */
export const optionsNode = (module) => `--import=${pathToFileURL(module).href}`;

/** L'environnement de la fixture : rien de celui de l'appelant (ni CADENCE_*, ni GIT_*), seulement ce qui est figé ici ; chaque cas en reçoit une copie à lui. */
function environnement(racine, bin, cacheNode) {
  const home = join(racine, 'home');
  return {
    PATH: bin,
    HOME: home,
    USER: 'golden',
    TZ: 'UTC',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    NO_COLOR: '1',
    TMPDIR: join(racine, 'tmp'),
    RAF_TODAY: INSTANT.slice(0, 10),
    GIT_AUTHOR_DATE: INSTANT,
    GIT_COMMITTER_DATE: INSTANT,
    GIT_CONFIG_NOSYSTEM: '1',
    CADENCE_HOME: join(home, '.cadence'),
    CADENCE_SERVICE_ROOT: join(racine, 'service'),
    NODE_OPTIONS: optionsNode(join(DEPOT, 'scripts', 'golden-master-horloge.mjs')),
    GOLDEN_INSTANT: INSTANT,
    GOLDEN_PAS: String(PAS_HORLOGE),
    // Le code compilé des modules, partagé entre les cas d'un rejeu (L1283) : chaque cas les recompilait tous, l'essentiel de sa durée. Node le range par
    // contenu du module ; il ne change que le temps. Hors de `racine` : ce que Node y écrit n'est pas une écriture d'un cas.
    NODE_COMPILE_CACHE: cacheNode,
  };
}

/**
 * L'environnement d'un cas : HOME (CADENCE_HOME dedans), TMPDIR et CADENCE_SERVICE_ROOT à lui, copiés de ceux de la fixture. Un cas n'écrit jamais
 * là où un autre lit (`lead hold` et `lead tour`) : le golden master ne dépend pas de l'ordre des cas.
 */
function environnementDuCas(ctx, nom) {
  const dossier = join(racineDuCas(ctx, nom), 'env');
  const home = join(dossier, 'home');
  const service = join(dossier, 'service');
  cpSync(ctx.env.HOME, home, { recursive: true });
  if (existsSync(ctx.env.CADENCE_SERVICE_ROOT)) cpSync(ctx.env.CADENCE_SERVICE_ROOT, service, { recursive: true });
  const env = { ...ctx.env, HOME: home, CADENCE_HOME: join(home, '.cadence'), TMPDIR: join(dossier, 'tmp'), CADENCE_SERVICE_ROOT: service };
  for (const d of [env.TMPDIR, service]) mkdirSync(d, { recursive: true });
  return { dossier, env, chemins: [[home, '<HOME>'], [env.TMPDIR, '<TMP>'], [service, '<SERVICE>']] };
}

/** git, noms de fichiers sans échappement (`core.quotePath=false` : « é » reste « é » dans un diff) ; les listes de noms se lisent avec `-z`. */
const git = (cwd, env, ...args) => gitSync(['-c', 'core.quotePath=false', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** Une liste de noms rendue par git avec `-z` : chaque nom tel qu'il est sur le disque (guillemet, accent, saut de ligne compris). */
const noms = (cwd, env, ...args) => git(cwd, env, ...args, '-z').split('\0').filter(Boolean);

/** Le dépôt-fixture, construit une fois par `preparerFixture` (scripts/golden-master-cas.mjs), marqué `golden-base`, copié pour chaque cas. */
function construireFixture(racine, env, pkg) {
  const dir = join(racine, 'fixture', 'projet');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(env.HOME, '.gitconfig'), '[user]\n\temail = golden@exemple.invalid\n\tname = Golden\n[init]\n\tdefaultBranch = main\n');
  const lancer = (outil, ...a) => execFileSync(process.execPath, [join(pkg, 'bin', `${outil}.js`), ...a], { cwd: dir, env, stdio: 'pipe' });
  preparerFixture({ dir, paquet: pkg, git: (...a) => git(dir, env, ...a), raf: (...a) => lancer('raf', ...a) });
  git(dir, env, 'tag', 'golden-base');
  return dir;
}

/**
 * Chemins, sha, durées et version du paquet remplacés : il ne reste que ce qui ne dépend ni de la machine, ni du numéro de version
 * (une publication change la version sans changer de comportement ; sans ce remplacement, chaque commit de version romprait le golden master).
 * `chemins` : [chemin, étiquette] du cas (HOME…), remplacés avant la racine. `commits` : [sha, étiquette] (etiquettesCommits) ; un sha, entier ou
 * abrégé, d'un commit connu devient son étiquette (un sha d'un autre commit est un écart), celui d'un autre objet du dépôt du cas (`objets`,
 * objetsDuDepot : arbre, blob, tag) `<sha>`. Tout autre hexadécimal reste tel quel (revue r4 : `count=1234567` n'est pas un sha).
 * Un instant n'est jamais masqué : l'horloge figée ne bouge pas pendant un cas, ses secondes et ses millisecondes sont celles qu'écrit la commande.
 */
export function normaliser(texte, { racine, pkg, version, chemins = [], commits = [], objets = [], latin1 = false }) {
  // `latin1` : le texte est un binaire lu octet par octet (normaliseur) ; un chemin s'y cherche par ses octets UTF-8.
  const o = latin1 ? (s) => Buffer.from(s, 'utf8').toString('latin1') : (s) => s;
  // Les chemins d'abord, la version ensuite (L1043, second avis) : une racine temporaire qui contient la version (TMPDIR=/scratch/cadence-3.1.1)
  // ne serait plus reconnue une fois sa version masquée.
  let t = texte.split(o(pkg)).join('<PAQUET>');
  for (const [chemin, etiquette] of chemins) t = t.split(o(chemin)).join(etiquette);
  t = t.split(o(racine)).join('<RACINE>').split(o(DEPOT)).join('<DEPOT>');
  // « retiré (3.1.0) », « plus lu depuis 3.1.0 », « retirées en 3.1.0 » : version d'un retrait écrite dans le code, qui ne bouge pas avec
  // le paquet (08-12 : le commit de version 3.1.0 la masquait et rompait le golden master dans le clone de release). Seules ces phrases-là
  // (revue L1043) : « Cadence (3.1.1) » ou « publiée en 3.1.1 », écrits par une commande, suivent le paquet et sont masqués.
  // Le numéro d'un critère WCAG (« WCAG 3.3.1 », « SC 3.3.1 », chacun d'une liste « WCAG 4.1.2, 3.3.2, 1.3.1 ») n'est jamais la version du paquet (L1264 :
  // la 3.3.0 refusée, « WCAG 3.3.1 » d'agents/ux-reviewer.md masqué à la version suivante).
  const v = version && version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (version) t = t.replace(new RegExp(`(?<!retiré(?:e|s|es)? \\(|retiré(?:e|s|es)? en |lue?s? depuis |\\b(?:WCAG|SC) (?:\\d+(?:\\.\\d+)*(?:, | and | et | ?/ ?))*)${v}`, 'g'), '<version>');
  return t
    .replace(/\b[0-9a-f]{7,40}\b/g, (h) => commits.find(([sha]) => sha.startsWith(h))?.[1] ?? (objets.some((o) => o.startsWith(h)) ? '<sha>' : h))
    .replace(/(?<![\w.,])\d+(?:[.,]\d+)? ?(?:ms|s)(?![\w'’])/g, '<durée>');
}

/**
 * La normalisation d'un contenu avant son empreinte (L1043) : celle de normaliser, sur un texte ou sur les octets d'un binaire. Une empreinte prise
 * sur le contenu brut changerait avec la racine temporaire ou la version du paquet, que le texte rendu, lui, masque.
 */
export function normaliseur(ctx) {
  return {
    texte: (t) => normaliser(t, ctx),
    octets: (b) => Buffer.from(normaliser(b.toString('latin1'), { ...ctx, latin1: true }), 'latin1'),
  };
}

/** Ce qui, dans .git, n'est pas lu ici : les objets et l'index (les commits et le diff le disent), les refs (lues par for-each-ref), les journaux. */
const GIT_NON_LU = new Set(['objects', 'index', 'logs', 'refs', 'packed-refs', 'COMMIT_EDITMSG', 'ORIG_HEAD', 'FETCH_HEAD']);

/**
 * Les dates git dans un format explicite, le même pour toute version de git (le format ISO strict de git écrit `…Z` en 2.53, `…+00:00` en 2.43) :
 * l'heure et le fuseau d'origine du commit ou du tag (`+0000`). Jamais en secondes : un nombre de 7 chiffres ou plus serait pris pour un sha.
 */
export const DATE_GIT = '%Y-%m-%dT%H:%M:%S%z';
const FORMAT_TAG = `cible : %(*objectname) (%(*objecttype))%0atagger : %(taggername) %(taggeremail) %(taggerdate:format:${DATE_GIT})%0a%0a%(contents)`;

/**
 * Ce qu'un cas peut écrire hors de l'arbre suivi : les refs (branches, tags, refs/cadence) et le contenu des tags annotés, `.git` hors objets, index
 * et journaux (hooks, .git/cadence, config), HOME (CADENCE_HOME, holds, skills installés), la racine de service, le TMPDIR du cas (`tmp`), le dossier
 * parent du projet (`parent`, d'où jouent lead tour, suivant, config set --all ; le projet lui-même est lu à part), le dossier jetable du cas au-dessus
 * (`cas.dossier`, `env/` compris, hors des zones déjà nommées : un `../x` écrit depuis le dossier parent, `../env/x`), et les fichiers du projet
 * ignorés par .gitignore. Le harnais n'écrit rien dans le dossier du cas entre les deux photographies : rien n'en est exclu.
 */
export function photographier({ projet, home, service, tmp, parent, cas, env = process.env }) {
  const fichiers = {};
  const ajouter = (prefixe, liste) => Object.entries(liste).forEach(([rel, f]) => (fichiers[`${prefixe}${rel}`] = f));
  ajouter('.git/', fichiersSous(join(projet, '.git'), (rel) => !GIT_NON_LU.has(rel.split('/')[0])));
  if (home) ajouter('HOME/', fichiersSous(home));
  if (service) ajouter('SERVICE/', fichiersSous(service));
  if (tmp) ajouter('TMP/', fichiersSous(tmp));
  if (parent) ajouter('dossier parent/', fichiersSous(parent, (rel) => resolve(parent, rel) !== resolve(projet)));
  const dejaVus = [parent, home, service, tmp].filter(Boolean).map((d) => resolve(d));
  if (cas) ajouter('dossier du cas/', fichiersSous(cas.dossier, (rel) => !dejaVus.includes(resolve(cas.dossier, rel))));
  const ignores = noms(projet, env, 'ls-files', '--others', '--ignored', '--exclude-standard');
  ajouter('projet ignoré/', fichiersSous(projet, (rel) => ignores.some((f) => f === rel || f.startsWith(`${rel}/`))));
  const refs = {};
  for (const l of git(projet, env, 'for-each-ref', '--format=%(refname) %(objectname) %(*objectname) %(objecttype)').split('\n').filter(Boolean)) {
    const [nom, objet, pele, type] = l.split(' ');
    refs[nom] = pele ? `${objet} ^${pele}` : objet;
    // Un tag annoté : sa cible, son tagger, sa date (ISO : un nombre de secondes serait pris pour un sha) et son message, que deux tags du même
    // nom sur le même commit ne partagent pas.
    if (type === 'tag') fichiers[`tag annoté/${nom}`] = { texte: git(projet, env, 'for-each-ref', `--format=${FORMAT_TAG}`, nom), exec: false };
  }
  return { fichiers, refs };
}

/** Les écarts entre deux photographies : refs ajoutées (+), retirées (-), déplacées (~) ; fichiers neufs, modifiés (mode compris), retirés. */
export function ecartsHorsArbre(avant, apres, norm = IDENTITE) {
  const refs = [...new Set([...Object.keys(avant.refs), ...Object.keys(apres.refs)])].sort().flatMap((r) => {
    const [a, b] = [avant.refs[r], apres.refs[r]];
    if (a === b) return [];
    if (a === undefined) return [`+ ${r} ${b}`];
    return b === undefined ? [`- ${r} ${a}`] : [`~ ${r} ${a} → ${b}`];
  });
  const fichiers = [...new Set([...Object.keys(avant.fichiers), ...Object.keys(apres.fichiers)])].sort().flatMap((f) => {
    const [a, b] = [avant.fichiers[f], apres.fichiers[f]];
    if (!b) return [`--- retiré : ${f}`];
    if (a && memeEntree(a, b)) return [];
    return [fichierNeuf(f, b, { genre: a ? 'modifié' : 'neuf', marque: b.exec ? ' (exécutable)' : '', norm })];
  });
  return [refs.length > 0 && `== refs\n${refs.join('\n')}`, fichiers.length > 0 && `== hors de l'arbre suivi\n${fichiers.join('\n')}`].filter(Boolean).join('\n');
}

/**
 * Les commits du dépôt (refs et reflog), chacun étiqueté `<commit N>` par sa génération (1 + celle de son parent le plus haut) ; des commits de même
 * génération sont départagés par leur sujet (`<commit N.2>`…). L'étiquette ne dépend ni des dates ni du contenu : elle survit à un changement de la
 * fixture, mais un sha qui nomme un autre commit change d'étiquette. Rend [[sha, étiquette]], par génération.
 */
export function etiquettesCommits(projet, env = process.env) {
  let journal;
  try {
    journal = git(projet, env, 'log', '--all', '--reflog', '--format=%H%x09%P%x09%s');
  } catch {
    return [];
  }
  const commits = new Map(journal.split('\n').filter(Boolean).map((l) => {
    const [sha, parents, ...sujet] = l.split('\t');
    return [sha, { parents: parents.split(' ').filter(Boolean), sujet: sujet.join('\t') }];
  }));
  const generations = new Map();
  const generation = (sha) => {
    if (!generations.has(sha)) generations.set(sha, 1 + Math.max(0, ...(commits.get(sha)?.parents ?? []).filter((p) => commits.has(p)).map(generation)));
    return generations.get(sha);
  };
  const tries = [...commits.keys()].sort((a, b) => generation(a) - generation(b) || commits.get(a).sujet.localeCompare(commits.get(b).sujet) || a.localeCompare(b));
  return tries.map((sha, i) => {
    const g = generation(sha);
    const rang = tries.slice(0, i).filter((s) => generation(s) === g).length;
    return [sha, `<commit ${g}${rang > 0 ? `.${rang + 1}` : ''}>`];
  });
}

/** Les objets du dépôt (commits, arbres, blobs, tags, atteignables ou non) : sha entiers, les seuls que normaliser masque. */
export function objetsDuDepot(projet, env = process.env) {
  try {
    return git(projet, env, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Ce que le cas a laissé dans le dépôt (`base` : la ref de départ) : commits créés (étiquette, parent, sujet, empreinte du CONTENU de leur arbre,
 * auteur, committer, leurs dates, corps), état de l'index et de l'arbre (`git status --porcelain`, fichiers suivis : `MM a.txt`), diff depuis la
 * base (commité ou non), puis chaque binaire changé par sa taille et l'empreinte de son contenu (le diff n'en donne que l'id de blob, remplacé par
 * `<sha>`), fichiers neufs non suivis. Tout est rendu par rendu() : rien de rogné. Chaque empreinte porte sur le contenu normalisé (`norm`,
 * normaliseur : L1043), jamais sur le brut : un chemin du cas ou la version du paquet écrits dans un fichier suivi ne la changent pas.
 */
export function etatGit(cwd, env, base = 'golden-base', norm = IDENTITE) {
  const format = 'commit %H (parent %P) : %s%n%x00%T%nauteur : %an <%ae> %ad · commit : %cn <%ce> %cd%n%b';
  // Le contenu d'un commit : l'empreinte de son arbre, sur le contenu NORMALISÉ de chaque blob (scripts/golden-master-arbre.mjs).
  const empreintes = new Map();
  const contenu = (arbre) => `contenu : ${empreinteArbre(cwd, env, arbre, norm, empreintes)}`;
  const commits = git(cwd, env, 'log', '--reverse', `--date=format:${DATE_GIT}`, `--format=${format}`, `${base}..HEAD`)
    .replace(/\0([0-9a-f]+)$/gm, (_, arbre) => contenu(arbre)); // `%x00` : un corps de message ne contient pas d'octet nul
  const status = git(cwd, env, 'status', '--porcelain=v1', '--untracked-files=no');
  const { diff, index } = diffEtIndex(cwd, env, base, norm, empreintes);
  const neufs = noms(cwd, env, 'ls-files', '--others', '--exclude-standard');
  // Un dépôt git imbriqué (« sub/ ») : son en-tête, puis ses fichiers hors de son .git (revue L1043 : lu comme un fichier, il levait EISDIR).
  const textes = neufs.flatMap((f) => {
    const entree = entreeDe(join(cwd, f));
    const dedans = entree.dossier ? Object.entries(fichiersSous(join(cwd, f), (rel) => rel.split('/')[0] !== '.git')) : [];
    return [fichierNeuf(f, entree, { norm }), ...dedans.map(([rel, e]) => fichierNeuf(`${f}${rel}`, e, { norm }))];
  });
  return [
    commits && `== commits\n${rendu(commits)}`,
    status && `== status\n${rendu(status)}`,
    diff && `== diff\n${diff}`,
    index && `== index\n${index}`,
    textes.length > 0 && `== fichiers neufs\n${textes.join('\n')}`,
  ].filter(Boolean).join('\n');
}

/**
 * Le dossier jetable d'un cas, à lui seul : `<racine>/cas-<nom>/` ; il porte `travail/` (le dossier parent du projet, d'où jouent les cas `dans:
 * 'dossier'`), `travail/projet` et `env/` (HOME, TMPDIR, racine de service). Un `../x` écrit depuis le projet ou depuis son dossier parent reste dans
 * le dossier du cas : il est photographié avec lui (`dossier parent/`) et ne peut changer la sortie d'un autre cas, quel que soit l'ordre.
 */
const racineDuCas = (ctx, nom) => join(ctx.racine, `cas-${nom}`);

/** Le projet du cas : copie neuve de la fixture ; `avant` la modifie, et sa modification devient la base du cas (commit et tag golden-base). */
function copierFixture(cas, ctx) {
  const dossier = join(racineDuCas(ctx, cas.nom), 'travail');
  const projet = join(dossier, 'projet');
  cpSync(ctx.fixture, projet, { recursive: true });
  if (cas.avant) {
    const g = (...a) => git(projet, ctx.env, ...a);
    cas.avant(projet, g);
    g('add', '-A');
    g('commit', '-qm', `golden: base du cas ${cas.nom}`);
    g('tag', '-f', 'golden-base');
  }
  return { dossier, projet };
}

const enMot = (a) => (/[\s"']/.test(a) || a === '' ? JSON.stringify(a) : a);

/** Lance la commande d'un cas sans bloquer les autres, tuée à `delai` ; rend { status, signal, stdout, stderr }. */
function lancer(cmd, args, options, delai) {
  return new Promise((fini) => {
    const enfant = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    const sorties = { stdout: '', stderr: '' };
    enfant.stdout.setEncoding('utf8').on('data', (d) => (sorties.stdout += d));
    enfant.stderr.setEncoding('utf8').on('data', (d) => (sorties.stderr += d));
    const minuterie = setTimeout(() => enfant.kill('SIGKILL'), delai);
    enfant.on('error', (e) => (sorties.stderr += String(e.message)));
    enfant.on('close', (status, signal) => {
      clearTimeout(minuterie);
      fini({ status, signal, ...sorties });
    });
  });
}

const RENVOI_AIDE = '== stdout : l\'aide générale (lecture--aide.txt)';

/** Les deux premières lignes d'un cas : la commande jouée, son code de sortie (ou le signal qui l'a tuée). */
const entete = (cas, r) =>
  [`$ ${[cas.outil, ...cas.args.map(enMot)].join(' ')}${cas.dans === 'dossier' ? '   (depuis le dossier du projet)' : ''}`, `code: ${r.status ?? r.signal}`];

/** Ce qu'un cas a laissé, relevé par git : dans le dépôt depuis golden-base, puis hors de l'arbre suivi depuis la photographie `avant`. */
const etatDuCas = (zones, avant, norm) =>
  [etatGit(zones.projet, zones.env, 'golden-base', norm), ecartsHorsArbre(avant, photographier(zones), norm)].filter(Boolean).join('\n');

/** Les zones qu'un cas peut écrire, pour photographier. */
const zonesDuCas = (racineCas, dossier, projet, env) =>
  ({ projet, home: env.HOME, service: env.CADENCE_SERVICE_ROOT, tmp: env.TMPDIR, parent: dossier, env, cas: { dossier: racineCas } });

/** Ce que normaliser remplace d'un dépôt : ses commits étiquetés et ses objets. */
const nomsDuDepot = (projet, env) => ({ commits: etiquettesCommits(projet, env), objets: objetsDuDepot(projet, env) });

/**
 * Le témoin (L1283) : un cas où aucune commande n'est jouée. Ses fichiers (.git, objets et index compris), sa photographie et ses commits, relevés
 * une fois par git, valent pour tout cas dont le dossier est resté, à l'octet, celui du témoin : une dizaine d'appels de git synchrones de moins
 * par cas sans écriture, qui bloquaient les cas joués en parallèle (R9 à 120 s sur le runner GitHub). undefined si le témoin n'est pas propre : tout
 * est alors relevé par git.
 */
function releverTemoin(ctx) {
  const cas = { nom: 'temoin' };
  const racineCas = racineDuCas(ctx, cas.nom);
  const { dossier, projet } = copierFixture(cas, ctx);
  const { env } = environnementDuCas(ctx, cas.nom);
  const fichiers = fichiersSous(racineCas); // avant tout appel de git, qui peut réécrire l'index
  const temoin = { fichiers, photo: photographier(zonesDuCas(racineCas, dossier, projet, env)), noms: nomsDuDepot(projet, env) };
  const propre = etatGit(projet, env) === '';
  rmSync(racineCas, { recursive: true, force: true });
  return propre ? temoin : undefined;
}

/**
 * Joue un cas dans une copie neuve de la fixture, avec son propre HOME ; rend son texte normalisé : sortie exacte, code, puis ce qu'il a laissé dans
 * le dépôt et hors de l'arbre suivi (photographié avant et après). La sortie égale à l'aide générale est remplacée par un renvoi.
 */
async function jouerCas(cas, ctx) {
  const racineCas = racineDuCas(ctx, cas.nom);
  // La racine d'un cas n'existe pas avant lui : sinon un autre cas y a écrit (`../../cas-<nom>/x`), une écriture hors de SA racine.
  if (existsSync(racineCas)) ctx.hors?.push(...Object.keys(fichiersSous(racineCas)).map((f) => `--- écrit avant le cas ${cas.nom} : ${relative(ctx.racine, join(racineCas, f))}`));
  rmSync(racineCas, { recursive: true, force: true });
  const { dossier, projet } = copierFixture(cas, ctx);
  const cadre = environnementDuCas(ctx, cas.nom);
  const zones = zonesDuCas(racineCas, dossier, projet, cadre.env);
  // Dépôt et env du cas identiques au témoin juste avant la commande : ses relevés git valent pour ce cas (cas.avant change la fixture : jamais).
  const depart = fichiersSous(racineCas);
  const commeTemoin = ctx.temoin !== undefined && memesFichiers(ctx.temoin.fichiers, depart);
  const avant = commeTemoin ? ctx.temoin.photo : photographier(zones);
  const commande = [join(ctx.pkg, 'bin', `${cas.outil}.js`), ...cas.args];
  const r = await lancer(process.execPath, commande, { cwd: cas.dans === 'dossier' ? dossier : projet, env: cadre.env }, ctx.delaiCas);
  // Relu après la commande : au moindre octet, mode ou fichier changé, tout est relevé par git, comme sans témoin.
  const intact = commeTemoin && memesFichiers(depart, fichiersSous(racineCas));
  if (!intact) ctx.releves.push(cas.nom);
  const n = { ...ctx, chemins: cadre.chemins, ...(intact ? ctx.temoin.noms : nomsDuDepot(projet, cadre.env)) };
  const etat = intact ? '' : etatDuCas(zones, avant, normaliseur(n));
  const lignes = entete(cas, r);
  const stdout = normaliser(r.stdout, n);
  if (stdout) lignes.push(ctx.aide !== undefined && stdout === ctx.aide ? RENVOI_AIDE : `== stdout\n${rendu(stdout)}`);
  if (r.stderr) lignes.push(`== stderr\n${rendu(normaliser(r.stderr, n))}`);
  if (etat) lignes.push(normaliser(etat, n));
  rmSync(racineCas, { recursive: true, force: true });
  return `${blancsVisibles(lignes.join('\n'))}\n`;
}

/**
 * Joue `cas` par `paralleles` à la fois ; rend { nom → texte } dans l'ordre des cas. L1270 : chaque cas est tué à `ctx.delaiCas`, mais un processus
 * tué dont la sortie reste ouverte (un petit-enfant détaché la garde) ne finit jamais : sans un cas fini pendant deux délais de cas, le rejeu s'arrête
 * et nomme les cas en cours. La veille compte des cas finis, pas la durée du rejeu : une machine lente n'y touche pas.
 */
async function jouerTous(cas, ctx, paralleles) {
  const textes = new Array(cas.length), enCours = new Set(), veille = 2 * ctx.delaiCas;
  let suivant = 0, minuterie, arreter;
  const garde = new Promise((_, ko) => { arreter = () => ko(new Error(`golden master : aucun cas fini depuis ${veille / 1000} s, en cours : ${[...enCours].join(', ')}`)); });
  const rearmer = () => { clearTimeout(minuterie); minuterie = setTimeout(arreter, veille); };
  const ouvrier = async () => {
    for (let i = suivant++; i < cas.length; i = suivant++) {
      enCours.add(cas[i].nom);
      textes[i] = await jouerCas(cas[i], ctx);
      enCours.delete(cas[i].nom);
      rearmer();
    }
  };
  rearmer();
  await Promise.race([Promise.all(Array.from({ length: Math.min(paralleles, cas.length) }, ouvrier)), garde]).finally(() => clearTimeout(minuterie));
  return Object.fromEntries(cas.map((c, i) => [c.nom, textes[i]]));
}

/** L'aide générale (`cadence --help`), normalisée : les cas qui l'impriment la renvoient au lieu de la recopier. */
async function aideGenerale(ctx) {
  const r = await lancer(process.execPath, [join(ctx.pkg, 'bin', 'cadence.js'), '--help'], { cwd: ctx.fixture, env: ctx.env }, ctx.delaiCas);
  return normaliser(r.stdout, ctx);
}

/**
 * Joue les cas (tous, ceux dont le nom commence par `filtre`, ou ceux de `noms`), dans l'ordre de CAS ou à l'envers (`ordre: 'inverse'`) ; rend
 * { nom → texte }. Un cas joué qui renvoie à l'aide générale emporte `lecture--aide` : un rejeu filtré compare aussi le texte de l'aide. Chaque cas est
 * tué à `delaiCas` (DELAI_CAS ; un test le raccourcit pour jouer un cas bloqué) : le rejeu entier tient dans delaiDuRejeu.
 * `releves` reçoit le nom des cas relevés par git : ceux qui n'ont pas laissé leur dossier identique au témoin (releverTemoin).
 */
export async function jouer({ pkg, filtre, noms, ordre, paralleles = casEnParallele(), delaiCas = DELAI_CAS, releves = [] } = {}) {
  const racine = mkdtempSync(join(tmpdir(), 'golden-'));
  const cacheNode = mkdtempSync(join(tmpdir(), 'golden-cache-node-'));
  try {
    const paquet = pkg ?? construirePaquet(racine);
    const env = environnement(racine, cheminReduit(racine), cacheNode);
    for (const d of [env.HOME, env.TMPDIR, env.CADENCE_SERVICE_ROOT]) mkdirSync(d, { recursive: true });
    const version = JSON.parse(readFileSync(join(paquet, 'package.json'), 'utf8')).version;
    const ctx = { racine, pkg: paquet, version, env, delaiCas, releves, fixture: construireFixture(racine, env, paquet) };
    ctx.aide = await aideGenerale(ctx);
    ctx.temoin = releverTemoin(ctx);
    // Toute écriture hors de la racine d'un cas : la racine commune (fixture, HOME, TMPDIR et service de la fixture, PATH réduit, racines des cas,
    // qui n'existent ni avant ni après) et le paquet. Comparée avant et après tous les cas : jamais attribuable sans doute à un cas joué en parallèle.
    const surveillees = [[racine, '<RACINE>'], ...(pkg ? [[paquet, '<PAQUET>']] : [])];
    const releve = () => Object.fromEntries(surveillees.flatMap(([d, e]) => Object.entries(fichiersSous(d)).map(([f, x]) => [`${e}/${f}`, x])));
    const avant = releve();
    ctx.hors = [];
    const choisis = CAS.filter((c) => (!filtre || c.nom.startsWith(filtre)) && (!noms || noms.includes(c.nom)));
    if (ordre === 'inverse') choisis.reverse();
    const sorties = await jouerTous(choisis.filter((c) => c.nom !== 'lecture--aide'), ctx, paralleles);
    if (choisis.some((c) => c.nom === 'lecture--aide') || Object.values(sorties).some((t) => t.includes(RENVOI_AIDE)))
      sorties['lecture--aide'] = await jouerCas(CAS.find((c) => c.nom === 'lecture--aide'), { ...ctx, aide: undefined });
    const hors = [...ctx.hors, ...ecartsHorsArbre({ refs: {}, fichiers: avant }, { refs: {}, fichiers: releve() }).split('\n').slice(1)].filter(Boolean);
    if (hors.length > 0) sorties[HORS_DES_CAS] = `${blancsVisibles(normaliser(hors.join('\n'), ctx))}\n`;
    return sorties;
  } finally {
    for (const d of [racine, cacheNode]) rmSync(d, { recursive: true, force: true });
  }
}

/**
 * La clé des écritures hors de la racine des cas (revue r4) : jamais enregistrée (bilanEnregistrement refuse), toujours un écart au rejeu, texte compris.
 */
export const HORS_DES_CAS = '(écritures hors de la racine des cas)';

/** Les fichiers enregistrés : { nom → texte }. */
export function lireGolden(dir = GOLDEN) {
  if (!existsSync(dir)) return {};
  return Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.txt')).map((f) => [f.slice(0, -4), readFileSync(join(dir, f), 'utf8')]));
}

/** Les écarts entre l'enregistré et le rejoué : une entrée par cas manquant, en trop ou différent (avec sa première ligne qui diffère). */
export function ecarts(attendu, obtenu) {
  const noms = [...new Set([...Object.keys(attendu), ...Object.keys(obtenu)])].sort();
  const out = [];
  for (const n of noms) {
    if (!(n in obtenu)) out.push(`${n} : enregistré, plus joué`);
    else if (n === HORS_DES_CAS) out.push(`${n} : un cas a écrit hors de sa racine (cas joués en parallèle : rejouer avec --cas pour le trouver)\n${obtenu[n]}`);
    else if (!(n in attendu)) out.push(`${n} : joué, jamais enregistré`);
    else if (attendu[n] !== obtenu[n]) out.push(`${n} : ${premiereDifference(attendu[n], obtenu[n])}`);
  }
  return out;
}

function premiereDifference(a, b) {
  const la = a.split('\n');
  const lb = b.split('\n');
  const i = la.findIndex((l, k) => l !== lb[k]);
  const k = i === -1 ? la.length : i;
  return `ligne ${k + 1}\n  attendu : ${la[k] ?? '(fin)'}\n  obtenu  : ${lb[k] ?? '(fin)'}`;
}

const VALEURS = { '--paquet': 'pkg', '--golden': 'golden', '--cas': 'filtre' };

function lireOptions(args) {
  const o = { modes: [], golden: GOLDEN };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--enregistrer' || a === '--rejouer') o.modes.push(a.slice(2));
    else if (VALEURS[a] && args[i + 1] !== undefined) o[VALEURS[a]] = a === '--cas' ? args[++i] : resolve(args[++i]);
    else return { erreur: `option inconnue ou sans valeur : ${a}` };
  }
  if (o.modes.length !== 1) return { erreur: '--enregistrer ou --rejouer attendu (un seul)' };
  if (o.modes[0] === 'enregistrer' && o.filtre) return { erreur: '--cas ne se combine pas avec --enregistrer (un enregistrement est complet)' };
  if (o.pkg && !existsSync(join(o.pkg, 'bin', 'cadence.js'))) return { erreur: `${o.pkg}/bin/cadence.js introuvable (--paquet attend la racine d'un paquet construit)` };
  return { ...o, mode: o.modes[0] };
}

function enregistrer(sorties, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [nom, texte] of Object.entries(sorties)) writeFileSync(join(dir, `${nom}.txt`), texte);
}

/** Un enregistrement n'écrit rien quand un cas a écrit hors de sa racine : code 1 et ces écritures ; sinon code 0. */
export function bilanEnregistrement(sorties) {
  if (!(HORS_DES_CAS in sorties)) return { code: 0, texte: '' };
  return { code: 1, texte: `golden master non enregistré : un cas a écrit hors de sa racine (rien n'est écrit dans test/golden/)\n${sorties[HORS_DES_CAS]}` };
}

/** Compare le rejoué à l'enregistré ; rend le code et le texte du bilan. */
export function bilanRejeu(attendu, sorties, duree) {
  const e = ecarts(attendu, sorties);
  const n = Object.keys(sorties).length;
  if (e.length === 0) return { code: 0, texte: `golden master rejoué sans écart : ${n} cas (${duree})` };
  return {
    code: 1,
    texte: `golden master : ${e.length} écart(s) sur ${n} cas (${duree})\n${e.join('\n')}\n` +
      'Changement voulu : node scripts/golden-master.mjs --enregistrer, puis relire et commiter le diff de test/golden/.',
  };
}

export async function main(args, io = { out: console.log, err: console.error }) {
  const o = lireOptions(args);
  if (o.erreur) {
    io.err(`golden-master : ${o.erreur}\n${USAGE}`);
    return 2;
  }
  const debut = Date.now();
  let sorties;
  try {
    sorties = await jouer({ pkg: o.pkg, filtre: o.filtre });
  } catch (e) {
    if (!(e instanceof ErreurGolden)) throw e;
    io.err(`golden-master : ${e.message}`);
    return 2;
  }
  const duree = `${((Date.now() - debut) / 1000).toFixed(1)} s`;
  if (o.mode === 'enregistrer') {
    const refus = bilanEnregistrement(sorties);
    if (refus.code !== 0) {
      io.err(refus.texte);
      return refus.code;
    }
    enregistrer(sorties, o.golden);
    io.out(`golden master enregistré : ${Object.keys(sorties).length} cas dans ${o.golden} (${duree})`);
    return 0;
  }
  const attendu = Object.fromEntries(Object.entries(lireGolden(o.golden)).filter(([n]) => !o.filtre || n.startsWith(o.filtre) || n in sorties));
  const { code, texte } = bilanRejeu(attendu, sorties, duree);
  io.out(texte);
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
