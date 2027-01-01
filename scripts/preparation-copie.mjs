// L1377 : porte.gate.install jouée sur cette machine, dans la copie où la porte va jouer : le worktree d'un `cadence run` (v2/src/run/run.ts) et la copie
// jetable de `cadence verify --gate` (src/verify/verify-gate.ts). Avant, seule la porte sur un hôte la jouait (src/porte/remote-gate.ts) : vécu du 01-01
// (UXW-58), trois suites sorties en 127 faute d'outil installé, et une passe de correction ouverte pour un rouge sans rapport avec le lot.
// La commande n'écrit jamais à travers les dépendances reprises de l'arbre principal (node_modules, .venv, porte.worktreeDeps, liens de run.links : liées en
// dur, en lien, ou scripts d'une venv qui visent l'arbre principal) : elles sont mises de côté le temps qu'elle joue. Quand la copie et l'arbre principal
// disent les mêmes dépendances, elle en reçoit une copie à part, pour ne rien refaire de ce qui est là ; sinon elle part sans installation, comme sur
// l'hôte. Un dossier ou un fichier déclaré qui n'est pas une installation (vendor/) lui est toujours donné, en copie à part : elle peut le lire sans le poser.
// JavaScript sans dépendance ; sa déclaration est preparation-copie.d.mts.
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, relative } from 'node:path';
import { construitDepuisLesSources, venvsDe } from './construction-copie.mjs';
import { dependancesDeLaCopie, dossiersDeDependances } from './copie-run.mjs';
import { sansSecrets } from './ecarts-lockfile.mjs';
import { lockfileFingerprint } from './empreinte-dependances.mjs';
import { COTE, ecritParLaCommande, modifies } from './fichiers-suivis.mjs';
import { attendreLesGardes, GARDE, marqueGarde } from './environnement-porte.mjs';
import { gitSpawnSync } from './git-tampon.mjs';
import { garderLiensVivants } from './liens-sortants.mjs';
import { jouerSousPlafond, lignePlafondAtteint, plafondDuRun } from './plafond-memoire.mjs';
import { cadenceYaml } from './porte-du-run.mjs';
import { marquer } from './verrou-lot.mjs';

/** Le délai de la commande dans un run : celui d'une commande de la porte (PORTE_MS, GATE_TIMEOUT_MS). */
const DELAI_MS = 30 * 60_000;
/** Le code d'un shell qui ne trouve pas la commande. */
const INTROUVABLE = 127;

/** Vrai quand tous les rouges de `codes` (un code de sortie par commande de la porte) sont des outils introuvables : aucune suite n'a rien jugé. */
export const sansOutil = (codes) => codes.some((c) => c === INTROUVABLE) && codes.every((c) => c === 0 || c === INTROUVABLE);

/** Le bilan d'une porte d'une seule commande qui réunit ses suites et sort en 1 (porte-tests.sh de maritime, le cas vécu). */
const BILAN = /^(.+) : ÉCHEC — (\d+) suite\(s\) rouge\(s\)/;
/** Le code à juger d'une commande de la porte : 127 aussi quand, sortie en 1, son dernier bilan « <nom> : ÉCHEC — N suite(s) rouge(s) » suit la ligne
 * « <nom> : N suite(s) en code 127 » du même N : toutes ses suites rouges le sont faute d'outil. */
export function codeDeSortieJuge(code, sortie) {
  if (code !== 1) return code;
  const lignes = sortie.split('\n'), i = lignes.findLastIndex((l) => BILAN.test(l));
  if (i < 1) return code;
  const [, nom, rouges] = BILAN.exec(lignes[i]);
  return lignes[i - 1].startsWith(`${nom} : ${rouges} suite(s) en code 127 `) ? INTROUVABLE : code;
}

/** Une ligne pour la cause : les premières lignes d'erreur de npm (sa dernière ne nomme que son journal), sinon la dernière ligne, comme remote-gate.ts. */
function derniereCause(sortie) {
  const lignes = sansSecrets(sortie).split('\n').map((l) => l.trim()).filter(Boolean), npm = lignes.filter((l) => /^npm (?:error|ERR!) \S/.test(l));
  return npm.length ? npm.slice(0, 3).join(' ; ') : lignes.at(-1) ?? 'aucune sortie';
}

const present = (f) => { try { lstatSync(f); return true; } catch { return false; } };
const dossier = (f) => { try { return lstatSync(f).isDirectory(); } catch { return false; } };
const retirer = (f) => rmSync(f, { recursive: true, force: true });
/** Les noms d'une installation : ce que porte.gate.install refait. Un dossier à pyvenv.cfg en est une aussi. */
const INSTALLE = /(^|\/)(node_modules|\.venv)$/;
/** Les installations que contient le dossier `d`, relativement à lui ; retirées d'une entrée donnée sans reprise. */
const installationsDe = (d) => [...dossiersDeDependances(d, true).map((x) => join(d, x)), ...venvsDe(d)];
/** Les fichiers suivis que la commande a réécrits (`avant` : ceux qui l'étaient déjà ; `parElle` : ceux qui sont de son fait) remis au commit que la porte
 * juge ; rend leurs noms. */
function remettreSuivis(racine, avant, parElle = () => true) {
  const reecrits = modifies(racine).filter((f) => !avant.includes(f) && parElle(f));
  if (reecrits.length) gitSpawnSync(['--literal-pathspecs', 'checkout', '-q', 'HEAD', '--', ...reecrits], { cwd: racine });
  return reecrits;
}

/** Les fichiers texte d'une venv qui nomment son dossier : ses scripts et pyvenv.cfg. */
const scriptsDeVenv = (venv) => [join(venv, 'pyvenv.cfg'), ...(dossier(join(venv, 'bin')) ? readdirSync(join(venv, 'bin')).map((f) => join(venv, 'bin', f)) : [])];
/** Vrai quand une installation éditable de la venv vise un des dossiers `principaux`, hors de la copie `racine`. */
function editableVers(venv, principaux, racine) {
  const lib = join(venv, 'lib');
  const sites = dossier(lib) ? readdirSync(lib).map((v) => join(lib, v, 'site-packages')).filter(dossier) : [];
  return sites.some((s) => readdirSync(s).filter((f) => /\.(pth|egg-link)$|^__editable__.*\.py$/.test(f)).some((f) => {
    const texte = readFileSync(join(s, f), 'utf8').split(racine).join('');
    return principaux.some((p) => texte.includes(p));
  }));
}
/** Une copie à part d'une venv de l'arbre principal (`nom`, ou celles que ce dossier contient) déplacée dans la copie : ses scripts y jouent et n'écrivent plus
 * ailleurs. Une installation éditable qui vise l'arbre principal ferait juger son code : la venv est retirée, la commande la refait. */
function deplacerVenvs(racine, principal, nom) {
  for (const venv of venvsDe(join(racine, nom))) {
    const avant = join(principal, relative(racine, venv));
    if (venv === avant) continue;
    const anciens = [...new Set([avant, present(avant) ? realpathSync(avant) : avant])];
    if (editableVers(venv, [principal, realpathSync(principal)], racine)) { retirer(venv); continue; }
    for (const f of scriptsDeVenv(venv).filter((x) => present(x) && lstatSync(x).isFile())) {
      const texte = readFileSync(f, 'latin1'), neuf = anciens.reduce((t, a) => t.split(Buffer.from(a).toString('latin1')).join(Buffer.from(venv).toString('latin1')), texte);
      if (neuf !== texte && !texte.includes('\0')) writeFileSync(f, neuf, 'latin1');
    }
  }
}

/** Vrai quand la commande peut repartir des dépendances déjà là : la copie et l'arbre principal disent les mêmes (empreinteDe), et elle ne les efface pas
 * toutes d'elle-même (npm ci : les copier serait perdu). */
const reprend = (commande, racine, principal) => {
  if (/^npm ci(\s+-\S+)*$/.test(commande)) return false;
  const empreinte = empreinteDe(racine, commande);
  return empreinte !== '' && empreinte === empreinteDe(principal, commande);
};

/** Les dépendances de `racine` mises de côté, leur liste écrite d'abord. Rend `copie`, la commande qui donne une copie à part (liens durs rompus) des entrées
 * et, avec `reprises`, des installations (vide : rien à donner), `deplacer()` à jouer après elle, `reprises`, vrai quand des dépendances sont vraiment
 * reprises, `temoin`, le fichier à écrire juste avant elle, et `finir(ok)`, qui rend les fichiers suivis remis au commit. Un lien (run.links) n'est jamais
 * donné : l'écrire écrirait dans l'arbre principal. */
function mettreDeCote(racine, principal, porte, reprises, out) {
  remettreDependances(racine, out); // laissées par une préparation tuée
  const noms = dependancesDeLaCopie(racine, porte), avant = modifies(racine), cote = join(racine, COTE);
  mkdirSync(cote);
  writeFileSync(join(cote, '.gitignore'), '*\n');
  writeFileSync(join(cote, 'liste.json'), JSON.stringify({ noms, modifies: avant, declarees: porte?.worktreeDeps }));
  noms.forEach((n, i) => renameSync(join(racine, n), join(cote, String(i))));
  const installation = (n, i) => INSTALLE.test(n) || present(join(cote, String(i), 'pyvenv.cfg'));
  const aCopier = noms.flatMap((n, i) => (lstatSync(join(cote, String(i))).isSymbolicLink() || (!reprises && installation(n, i)) ? [] : [[`${COTE}/${i}`, n]]));
  const finir = (ok) => {
    if (!ok) return rendreDeCote(racine);
    for (const [i, n] of noms.entries()) {
      const ancien = join(cote, String(i));
      // un dossier déclaré qui contient des node_modules ou des .venv est un dossier du projet : refait en partie, le reste revient
      rendreLeReste({ racine, principal, parPartie: !INSTALLE.test(n) && installationsDe(ancien).length > 0 }, ancien, n);
    }
    retirer(cote);
    return remettreSuivis(racine, avant);
  };
  const copie = aCopier.map(([de, vers]) => `cp -a -- ${q(de)} ${q(vers)}`).join(' && ');
  const deplacer = () => aCopier.forEach(([, n]) => (reprises ? deplacerVenvs(racine, principal, n) : installationsDe(join(racine, n)).forEach(retirer)));
  return { copie, reprises: reprises && aCopier.length > 0, deplacer, temoin: join(cote, 'temoin'), finir };
}
/** Après une installation réussie : ce qu'elle n'a pas refait revient, la dépendance entière ou, `parPartie`, ce qui manque au dossier ; un node_modules ou une
 * venv refaits le sont en entier (un paquet retiré ne revient pas). */
function rendreLeReste(o, ancien, nom) {
  const neuf = join(o.racine, nom);
  if (!present(neuf)) remettre(ancien, neuf);
  else if (nom.endsWith('node_modules')) garderLiensVivants([ancien, join(o.principal, nom)], neuf, o.principal); // L1239 : un lien file: que npm repose mort
  else if (o.parPartie && basename(nom) !== '.venv' && !present(join(neuf, 'pyvenv.cfg')) && dossier(ancien) && dossier(neuf)) {
    for (const x of readdirSync(ancien)) rendreLeReste(o, join(ancien, x), posix.join(nom, x));
  }
}
function remettre(ancien, nom) {
  retirer(nom);
  mkdirSync(dirname(nom), { recursive: true });
  renameSync(ancien, nom);
}
/**
 * Une préparation coupée avec son run (avant la session reprise, et avant la préparation suivante) : comme une installation en échec, mais des fichiers suivis
 * seuls ceux que la commande a écrits reviennent au commit ; les autres, changés depuis la coupure, sont gardés et nommés (`out`).
 */
export function remettreDependances(racine, out = () => {}) {
  if (!present(join(racine, COTE))) return [];
  attendreLesGardes([racine]); // une installation dont le run vient d'être tué s'arrête : rien n'est remis en place sous elle
  return rendreDeCote(racine, ecritParLaCommande(racine), out);
}
/**
 * Une installation en échec ou coupée : les dépendances d'avant reviennent, celles que la commande a commencées là où il n'y en avait pas sont retirées, les
 * fichiers suivis qu'elle a écrits (`parElle`) reviennent au commit (leurs noms sont rendus). Rien de côté : rien.
 */
function rendreDeCote(racine, parElle, out) {
  const cote = join(racine, COTE);
  let liste = null;
  try { liste = JSON.parse(readFileSync(join(cote, 'liste.json'), 'utf8')); } catch { /* coupée avant que la liste soit écrite : rien n'a bougé */ }
  if (!liste) { retirer(cote); return []; }
  for (const [i, n] of liste.noms.entries()) if (present(join(cote, String(i)))) remettre(join(cote, String(i)), join(racine, n));
  const suivis = remettreSuivis(racine, liste.modifies, parElle), gardes = modifies(racine).filter((f) => !liste.modifies.includes(f));
  if (gardes.length) out?.(`porte.gate.install coupée : fichiers suivis gardés tels quels (changés depuis, ou non écrits par elle) : ${gardes.join(', ')}`);
  // la déclaration notée à la mise de côté, pas celle du jour : changée entre-temps, une dépendance rendue passerait pour commencée par la commande
  for (const n of dependancesDeLaCopie(racine, { worktreeDeps: liste.declarees })) if (!liste.noms.includes(n)) retirer(join(racine, n));
  retirer(cote);
  return suivis;
}

/** Ce que la préparation rend et dit : `{ commande, cause? }`, une ligne par `out`. `r` : `{ code, sortie }` de la commande ; `suivis` : ce que remettreSuivis a rendu. */
function conclure({ qui, racine, commande, out, reprises }, r, ms, suivis) {
  if (suivis.length) out(`${qui} : fichiers suivis réécrits par porte.gate.install, remis au commit : ${suivis.join(', ')}`);
  const duree = `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  if (r.code === 0) {
    if (commande === 'npm ci') marquer(racine); // L963 : installé depuis ce verrou, la porte ne rejoue pas npm ci
    out(`${qui} : porte.gate.install (« ${commande} ») jouée dans la copie : environnement préparé en ${duree}`);
    return reprises ? { commande, reprises } : { commande };
  }
  const cause = `porte.gate.install (« ${commande} ») en échec (code ${r.code}, ${duree}) : ${derniereCause(r.sortie)}`;
  out(`${qui} : environnement non préparé : ${cause}`);
  return { commande, cause };
}

/** Prépare la copie `racine` en jouant `commande` (absente : rien) par `jouer(commande)` (`{ code, output }`) : verify --gate, dont Ctrl-C arrête la commande. */
export async function preparerCopie(o, jouer) {
  if (!o.commande) return undefined;
  const debut = Date.now(), reprises = reprend(o.commande, o.racine, o.principal);
  const cote = mettreDeCote(o.racine, o.principal, cadenceYaml(o.racine)?.porte, reprises, o.out);
  let r = { code: 1, output: '' }, suivis = [];
  try {
    r = cote.copie ? await jouer(cote.copie) : { code: 0, output: '' };
    if (r.code === 0) { cote.deplacer(); r = await jouer(o.commande); }
  } finally { suivis = cote.finir(r.code === 0); }
  return conclure({ ...o, reprises: cote.reprises }, { code: r.code, sortie: r.output }, Date.now() - debut, suivis);
}

/** Une valeur entre apostrophes pour bash. */
const q = (t) => `'${t.replaceAll("'", "'\\''")}'`;
/**
 * La commande d'un run, sous son plafond mémoire, un délai, et le garde de npm ci (scripts/npm-ci-garde.mjs), qui voit ce que ce processus bloqué dans
 * spawnSync ne voit pas : Ctrl-C, le run tué, le délai (SIGTERM). Le groupe entier de la commande est arrêté, rien n'installe plus après.
 */
function jouerDansLeRun(commande, cwd, delaiMs) {
  const memoire = plafondDuRun(cwd), garde = ['exec', q(process.execPath), q(GARDE), process.pid, q(marqueGarde(cwd)), 'bash', '-c', q(commande)].join(' ');
  const { r, plafond } = jouerSousPlafond(memoire, garde, { cwd, encoding: 'utf8', timeout: delaiMs, maxBuffer: 64 << 20 });
  const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (plafond) return { code: r.status || 137, sortie: `${sortie}\n${lignePlafondAtteint('la commande', memoire)}` };
  if (r.error?.code === 'ETIMEDOUT') return { code: 124, sortie: `${sortie}\ndélai dépassé (${Math.round(delaiMs / 1000)} s)` };
  return { code: r.status ?? 1, sortie: r.error ? `${sortie}\n${r.error.message}` : sortie };
}

/** Ce dont le changement demande une nouvelle installation : l'empreinte du cache de l'hôte (lockfiles, fichiers Python, commande), et les fichiers du
 * dépôt que la commande nomme (`sh installe.sh`). */
function empreinteDe(cwd, commande) {
  const mots = commande.split(/[\s"';&|()]+/).map((m) => posix.normalize(m)).filter((m) => m && !/^[-/$]|^\.\.?$|^\.\.\/|:/.test(m));
  const arbre = mots.length ? gitSpawnSync(['ls-tree', 'HEAD', '--', ...mots], { cwd, encoding: 'utf8' }).stdout.split('\n') : [];
  const nommes = arbre.filter((l) => / blob /.test(l) && mots.includes(l.slice(l.indexOf('\t') + 1)));
  return [lockfileFingerprint(cwd, 'HEAD', commande)?.fp ?? '', ...nommes].join('\n');
}

/** porte.gate.install de la clé porte: d'un cadence.yaml, rognée ; vide sans elle, ou si ce n'est pas un texte. */
const commandeDInstallation = (porte) => {
  const brut = porte?.gate?.install;
  return typeof brut === 'string' ? brut.trim() : '';
};

/** L'arbre des sources au commit de la copie. */
const arbreDe = (cwd) => gitSpawnSync(['rev-parse', 'HEAD^{tree}'], { cwd, encoding: 'utf8' }).stdout.trim();

/** Vrai quand la préparation notée `p` vaut encore : réussie, même commande, mêmes dépendances, et mêmes sources si elle en construit quelque chose. */
const dejaPreparee = (p, { commande, empreinte, arbre }) =>
  Boolean(p) && !p.cause && p.commande === commande && p.empreinte === empreinte && (!p.arbre || p.arbre === arbre);

/** La copie à part des dépendances reprises, puis la commande : `{ code, sortie }` de la première en échec, sinon de la commande. */
function installerDansLeRun(cote, commande, cwd, delaiMs) {
  const copie = cote.copie ? jouerDansLeRun(cote.copie, cwd, delaiMs) : { code: 0, sortie: '' };
  if (copie.code !== 0) return copie;
  cote.deplacer(); writeFileSync(cote.temoin, '');
  return jouerDansLeRun(commande, cwd, delaiMs);
}

/**
 * Avant la porte d'un run : porte.gate.install du cadence.yaml de son worktree, jouée une fois (notée dans `e.preparation`, gardée d'une porte à l'autre et
 * par --reponse), et de nouveau si la commande ou ce qu'elle installe a changé (empreinteDe : une correction, la cible rebasée), si les sources ont changé et
 * qu'elle en construit quelque chose (construitDepuisLesSources), ou si elle avait échoué. Sans la clé, rien ; ni quand la porte ne jouera pas (`refus` du
 * registre, aucune commande `cmds`). En échec, la porte joue avec les dépendances d'avant.
 */
export function preparerRun(e, out, { refus, cmds, delaiMs = DELAI_MS }) {
  if (refus || !cmds.length) return;
  const porte = cadenceYaml(e.worktree)?.porte, commande = commandeDInstallation(porte);
  if (!commande) { delete e.preparation; return; }
  const empreinte = empreinteDe(e.worktree, commande), arbre = arbreDe(e.worktree), p = e.preparation;
  if (dejaPreparee(p, { commande, empreinte, arbre })) return;
  // jouée une seconde fois (échec, dépendances changées, 127), elle repart de rien : ce qui est là est ce qui n'a pas suffi
  const debut = Date.now(), cote = mettreDeCote(e.worktree, e.repo, porte, !p && reprend(commande, e.worktree, e.repo), out);
  let r = { code: 1, sortie: '' }, suivis = [], construit = false;
  try {
    r = installerDansLeRun(cote, commande, e.worktree, delaiMs);
    // construite une fois, elle le reste
    construit = (Boolean(p?.arbre) && p.commande === commande) || (r.code === 0 && construitDepuisLesSources(e.worktree, commande, cote.temoin));
  } finally { suivis = cote.finir(r.code === 0); }
  const fait = conclure({ qui: 'porte du run', racine: e.worktree, commande, out, reprises: cote.reprises }, r, Date.now() - debut, suivis);
  e.preparation = { ...fait, empreinte, ...(construit ? { arbre } : {}) };
}

/** La dernière ligne où un shell dit ce qu'il n'a pas trouvé, secrets masqués ; undefined sans elle. */
const PAS_TROUVE = /: (?:not found|command not found|commande introuvable|No such file or directory|Aucun fichier ou dossier de ce type)$/;
const ligneDuShell = (sorties) => sansSecrets(sorties.join('\n')).split('\n').map((l) => l.trim()).findLast((l) => PAS_TROUVE.test(l));

/** Pourquoi un rouge de codes `codes` n'est pas un rouge du code, null s'il en est un, ou sans préparation (clé absente). Installation réussie, `sorties`
 * (celles des commandes rouges) disent ce qui manque : ce n'est pas l'environnement qui est accusé. */
export function ligneSansOutil(preparation, codes, sorties = []) {
  if (!preparation || !sansOutil(codes)) return null;
  if (preparation.cause) return `environnement non préparé : ${preparation.cause}`;
  const ligne = ligneDuShell(sorties), reprises = preparation.reprises ? ' sur les dépendances reprises de l\'arbre principal (les y réinstaller)' : '';
  return `outil introuvable (code ${INTROUVABLE})${ligne ? ` : « ${ligne} »` : ''} alors que porte.gate.install (« ${preparation.commande} ») a réussi${reprises} : `
    + 'commande de la porte mal nommée, ou outil qu\'elle ne pose pas';
}

/** Le geste d'un run arrêté faute d'outil. Le nom de l'outil est recopié sans rien qu'un shell interpréterait entre guillemets. */
function geste(id, preparation, sortie) {
  if (preparation.cause) return `une fois l'environnement réparé : cadence run --reponse ${id} "environnement préparé"`;
  const nom = ligneDuShell([sortie])?.split(': ').at(-2)?.replace(/[^\w./@+=-]/g, '');
  return `la commande corrigée ou l'outil posé : cadence run --reponse ${id} "outil introuvable${nom ? ` : ${nom}` : ''}"`;
}

/**
 * Ce que la porte d'un run rend (`p` : ok, sortie, signal, et `code`, celui de sa commande rouge) et pourquoi son verdict ne se note pas (`excuses`). Rouge
 * faute d'outil : la cause en tête de la sortie, et `signal` à 127, le chemin sans correction de L932. Son empreinte est oubliée : la reprise la rejoue.
 */
export function excuserSansOutil(e, { code, ...p }, excuses, out) {
  const l = p.ok ? null : ligneSansOutil(e.preparation, [code], [p.sortie]);
  if (!l) return { rendu: p, excuses };
  const dit = `porte du run : ${l} — aucune passe de correction (L1377) ; ${geste(e.id, e.preparation, p.sortie)}`;
  delete e.preparation.empreinte; // la reprise la rejoue, de rien
  out(dit);
  return { rendu: { ok: false, sortie: `${dit}\n${p.sortie}`, signal: INTROUVABLE }, excuses: [...excuses, `un outil de la porte est introuvable (code ${INTROUVABLE})`] };
}
