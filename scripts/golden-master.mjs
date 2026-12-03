// Golden master des commandes documentées (L1032, sous-lot a du nettoyage L1029, docs/etudes/nettoyage-L1029.md §3.2 a).
// Usage : node scripts/golden-master.mjs --enregistrer | --rejouer [--paquet <dossier>] [--golden <dossier>] [--cas <préfixe>]
// Chaque cas joue une commande de cadence ou de raf d'un paquet jetable (src/ et v2/src compilés hors du dépôt) dans une copie neuve d'un
// dépôt-fixture, avec un environnement figé : HOME, TZ, LANG, RAF_TODAY, dates git, horloge de Node, PATH réduit (node, git, sh ; ni claude ni npm).
// Sortie, code, et pour une écriture le plan écrit et les commits créés, sont normalisés (chemins, sha, durées), un fichier par cas dans test/golden/.
// --rejouer compare sans rien écrire : code 0 sans écart, 1 avec écarts (un bloc par cas), 2 pour un usage ou un paquet faux.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAS, preparerFixture } from './golden-master-cas.mjs';

const DEPOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const GOLDEN = join(DEPOT, 'test', 'golden');
/** L'instant figé de chaque cas : RAF_TODAY, dates git, et l'horloge de Node (scripts/golden-master-horloge.mjs) part de là. */
export const INSTANT = '2026-12-01T10:00:00Z';
const OUTILS = ['node', 'git', 'sh', 'bash', 'env', 'cat', 'sed', 'grep', 'ls', 'mkdir', 'rm', 'cp', 'mv', 'date', 'uname', 'head', 'tail', 'tr', 'dirname', 'basename', 'wc'];
const DELAI_CAS = 60_000;
const LIGNES_NEUF = 60;
const PARALLELES = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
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

/** PATH réduit : des liens vers les seuls outils nommés, trouvés dans le PATH de l'appelant. */
function cheminReduit(dans) {
  const bin = join(dans, 'bin');
  mkdirSync(bin, { recursive: true });
  const dossiers = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const outil of OUTILS) {
    const trouve = outil === 'node' ? process.execPath : dossiers.map((d) => join(d, outil)).find((p) => existsSync(p));
    if (trouve) symlinkSync(trouve, join(bin, outil));
  }
  return bin;
}

/** L'environnement d'un cas : rien de celui de l'appelant (ni CADENCE_*, ni GIT_*), seulement ce qui est figé ici. */
function environnement(racine, bin) {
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
    NODE_OPTIONS: `--import=${join(DEPOT, 'scripts', 'golden-master-horloge.mjs')}`,
    GOLDEN_INSTANT: INSTANT,
    NODE_DISABLE_COMPILE_CACHE: '1',
  };
}

const git = (cwd, env, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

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
 * Chemins, sha, durées et version du paquet remplacés : il ne reste que ce qui ne dépend ni de la machine, ni de l'instant, ni du numéro de version
 * (une publication change la version sans changer de comportement ; sans ce remplacement, chaque commit de version romprait le golden master).
 */
export function normaliser(texte, { racine, pkg, version }) {
  const sansVersion = version ? texte.split(version).join('<version>') : texte;
  return sansVersion
    .split(pkg).join('<PAQUET>')
    .split(racine).join('<RACINE>')
    .split(DEPOT).join('<DEPOT>')
    .replace(/\b[0-9a-f]{7,40}\b/g, '<sha>')
    .replace(/(?<![\w.,])\d+(?:[.,]\d+)? ?(?:ms|s)(?![\w'’])/g, '<durée>');
}

/** Un fichier neuf : son texte entier, ou au-delà de LIGNES_NEUF lignes (skills copiés…) son nombre de lignes et une empreinte de son contenu. */
function fichierNeuf(chemin, texte) {
  const lignes = texte.trimEnd().split('\n');
  if (lignes.length <= LIGNES_NEUF) return `--- neuf : ${chemin}\n${texte.trimEnd()}`;
  return `--- neuf : ${chemin} (${lignes.length} lignes, empreinte ${createHash('sha256').update(texte).digest('base64url').slice(0, 22)})`;
}

/** Ce que le cas a laissé dans le dépôt : commits créés, diff depuis la base (commité ou non), fichiers neufs non suivis. */
function etatGit(cwd, env) {
  const commits = git(cwd, env, 'log', '--reverse', '--format=commit: %s%n%b', 'golden-base..HEAD').trim();
  const diff = git(cwd, env, 'diff', 'golden-base', '--', '.').trim();
  const neufs = git(cwd, env, 'ls-files', '--others', '--exclude-standard').trim().split('\n').filter(Boolean);
  const textes = neufs.map((f) => fichierNeuf(f, readFileSync(join(cwd, f), 'utf8')));
  return [commits && `== commits\n${commits}`, diff && `== diff\n${diff}`, textes.length > 0 && `== fichiers neufs\n${textes.join('\n')}`].filter(Boolean).join('\n');
}

/** Le projet du cas : copie neuve de la fixture ; `avant` la modifie, et sa modification devient la base du cas (commit et tag golden-base). */
function copierFixture(cas, ctx) {
  const dossier = join(ctx.racine, 'cas', cas.nom);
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

const enLigne = (args) => args.map((a) => (/[\s"']/.test(a) || a === '' ? JSON.stringify(a) : a)).join(' ');

/** Lance la commande d'un cas sans bloquer les autres ; rend { status, signal, stdout, stderr }. */
function lancer(cmd, args, options) {
  return new Promise((fini) => {
    const enfant = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    const sorties = { stdout: '', stderr: '' };
    enfant.stdout.setEncoding('utf8').on('data', (d) => (sorties.stdout += d));
    enfant.stderr.setEncoding('utf8').on('data', (d) => (sorties.stderr += d));
    const minuterie = setTimeout(() => enfant.kill('SIGKILL'), DELAI_CAS);
    enfant.on('error', (e) => (sorties.stderr += String(e.message)));
    enfant.on('close', (status, signal) => {
      clearTimeout(minuterie);
      fini({ status, signal, ...sorties });
    });
  });
}

/** Joue un cas dans une copie neuve de la fixture ; rend son texte normalisé. La sortie égale à l'aide générale est remplacée par un renvoi. */
async function jouerCas(cas, ctx) {
  const { dossier, projet } = copierFixture(cas, ctx);
  const bin = join(ctx.pkg, 'bin', `${cas.outil}.js`);
  const r = await lancer(process.execPath, [bin, ...cas.args], { cwd: cas.dans === 'dossier' ? dossier : projet, env: ctx.env });
  const lignes = [`$ ${cas.outil} ${enLigne(cas.args)}${cas.dans === 'dossier' ? '   (depuis le dossier du projet)' : ''}`, `code: ${r.status ?? r.signal}`];
  const stdout = normaliser(r.stdout.trimEnd(), ctx);
  if (stdout) lignes.push(ctx.aide !== undefined && stdout === ctx.aide ? '== stdout : l\'aide générale (lecture--aide.txt)' : `== stdout\n${stdout}`);
  if (r.stderr) lignes.push(`== stderr\n${normaliser(r.stderr.trimEnd(), ctx)}`);
  const etat = etatGit(projet, ctx.env);
  if (etat) lignes.push(normaliser(etat, ctx));
  rmSync(dossier, { recursive: true, force: true });
  return `${lignes.join('\n').split('\n').map((l) => l.trimEnd()).join('\n')}\n`;
}

/** Joue `cas` par `paralleles` à la fois ; rend { nom → texte } dans l'ordre des cas. */
async function jouerTous(cas, ctx, paralleles) {
  const textes = new Array(cas.length);
  let suivant = 0;
  const ouvrier = async () => {
    while (suivant < cas.length) {
      const i = suivant++;
      textes[i] = await jouerCas(cas[i], ctx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(paralleles, cas.length) }, ouvrier));
  return Object.fromEntries(cas.map((c, i) => [c.nom, textes[i]]));
}

/** L'aide générale (`cadence --help`), normalisée : les cas qui l'impriment la renvoient au lieu de la recopier. */
async function aideGenerale(ctx) {
  const r = await lancer(process.execPath, [join(ctx.pkg, 'bin', 'cadence.js'), '--help'], { cwd: ctx.fixture, env: ctx.env });
  return normaliser(r.stdout.trimEnd(), ctx);
}

/** Joue les cas (tous, ou ceux dont le nom commence par `filtre`) ; rend { nom → texte }. */
export async function jouer({ pkg, filtre, paralleles = PARALLELES } = {}) {
  const racine = mkdtempSync(join(tmpdir(), 'golden-'));
  try {
    const paquet = pkg ?? construirePaquet(racine);
    const env = environnement(racine, cheminReduit(racine));
    for (const d of [env.HOME, env.TMPDIR, env.CADENCE_SERVICE_ROOT]) mkdirSync(d, { recursive: true });
    const version = JSON.parse(readFileSync(join(paquet, 'package.json'), 'utf8')).version;
    const ctx = { racine, pkg: paquet, version, env, fixture: construireFixture(racine, env, paquet) };
    ctx.aide = await aideGenerale(ctx);
    const choisis = CAS.filter((c) => !filtre || c.nom.startsWith(filtre));
    const sorties = await jouerTous(choisis.filter((c) => c.nom !== 'lecture--aide'), ctx, paralleles);
    if (choisis.some((c) => c.nom === 'lecture--aide')) sorties['lecture--aide'] = await jouerCas({ ...choisis.find((c) => c.nom === 'lecture--aide') }, { ...ctx, aide: undefined });
    return sorties;
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
}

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
  const sorties = await jouer({ pkg: o.pkg, filtre: o.filtre });
  const duree = `${((Date.now() - debut) / 1000).toFixed(1)} s`;
  if (o.mode === 'enregistrer') {
    enregistrer(sorties, o.golden);
    io.out(`golden master enregistré : ${Object.keys(sorties).length} cas dans ${o.golden} (${duree})`);
    return 0;
  }
  const attendu = Object.fromEntries(Object.entries(lireGolden(o.golden)).filter(([n]) => !o.filtre || n.startsWith(o.filtre)));
  const { code, texte } = bilanRejeu(attendu, sorties, duree);
  io.out(texte);
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
