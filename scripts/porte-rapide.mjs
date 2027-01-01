// Porte rapide de cadence run : pendant le run, l'étape des tests ne joue que les tests touchés par le diff du lot ; la suite complète reste jouée une fois, à
// la porte de livraison (`cadence verify --gate`, que le hook pre-push exige pour le sha poussé). La suite de cadence prenait 11 min sous charge (33 min sous
// CADENCE_TEST_WORKERS=4) à chaque porte de run, quand une porte rouge sur six seulement attrapait un défaut.
// Déclarée par projet (`run.fastGate` de cadence.yaml) : sans la clé, rien ne change. Repli sûr sur la suite complète dès que la sélection est incertaine :
// fichier supprimé ou déplacé (hors tests que rien n'importe ni ne cite, L1265), fichier de `full` touché (cadence.yaml toujours), fichier hors du dossier des tests, aucun test trouvé par la commande.
// Rien de propre à un dépôt : la commande liée vient du projet (`vitest related --run {files}`, `jest --findRelatedTests {files}`, …), dérivée seulement
// d'une porte `[npx ]vitest run[ options]`. JavaScript sans dépendance, comme scripts/regeneration.mjs : src et v2 l'importent hors de leur rootDir.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitSpawnSync } from './git-tampon.mjs';

/** Le chemin de ce script : la porte de cadence run le lance pour jouer les tests touchés, puis la suite complète si aucun n'a tourné. */
export const SCRIPT = fileURLToPath(import.meta.url);
const CLES = ['command', 'dir', 'full', 'citeMax'];
const FORME = 'run.fastGate : true, ou { command: <commande avec {files}>, dir: <dossier>, full: [<motifs>], citeMax: <entier> }';
/** L1244 (#94) : au-delà de ce nombre de tests qui citent son nom, un fichier touché autre que du code n'ajoute plus ces tests (`run.fastGate.citeMax`). */
export const CITE_MAX = 10;
/** Toucher l'un de ces fichiers joue la suite complète, quoi que déclare le projet : cadence.yaml porte la porte elle-même. */
const TOUJOURS_COMPLETE = ['cadence.yaml'];
/** Ce qu'imprime, en tête de ligne, un lanceur qui n'a trouvé aucun test (vitest, jest, pytest) : la porte rapide n'a rien jugé, la suite complète est jouée. */
const AUCUN = ['no test files found', 'no test file found', 'no tests found', 'no test found', 'no tests ran'];
/** Vrai quand une ligne de la sortie dit qu'aucun test n'a été trouvé (ponctuation de tête ôtée : « === no tests ran in 0.01s === »). */
export const aucunTest = (sortie) => sortie.split('\n').some((l) => { const t = l.replace(/^\W+/, '').toLowerCase(); return AUCUN.some((a) => t.startsWith(a)); });
/** Un fichier de test (JS/TS, Python, Java, .NET) : il est passé tel quel à la commande liée quand le lot le touche. */
const TESTS = [/\.(?:test|spec)\.[cm]?[jt]sx?$/, /(?:^|\/)test_[^/]*\.py$/, /_test\.py$/, /Tests?\.(?:java|kt|cs)$/];
const estTest = (f) => TESTS.some((re) => re.test(f));
/** Un fichier de code : ses tests viennent du lien d'import (commande liée) ; un autre fichier (page, données) a pour tests ceux qui citent son nom. */
const CODE = /\.(?:[cm]?[jt]sx?|py|java|kt|cs|go|rs|rb|php|scala|vue|svelte)$/;
/** L1265 : la commande de l'étape quand le lot ne fait que supprimer des tests que rien ne cite. */
export const RIEN_A_JOUER = 'true';
const VITEST_RUN = /^(npx\s+)?vitest\s+run((?:\s+-[^\s;|&<>`]+)*)$/;
/** L1149 (revue) : une commande liée qui porte `--root` (ou `-r`) : vitest résout les fichiers de `related` depuis cette racine, pas depuis le dossier
 * courant (`--root=v2` et `v2/test/a.test.ts` : aucun test trouvé, la suite complète rejouée). Les fichiers lui sont donc passés en chemins absolus. */
const RACINE_VITEST = /(?:^|\s)(?:--root|-r)(?:=|\s)/;

const estObjet = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const texte = (v) => typeof v === 'string' && v.trim() !== '';
export const argShell = (s) => (/^[\w./@+=,:-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** Motif de chemin (mêmes motifs que docs.sync et bounds) : `*` reste dans un dossier, `**` le traverse, `?` un caractère, un `/` final prend tout le dossier. */
export function motif(p) {
  const m = p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const source = (m.endsWith('/') ? `${m}**` : m).split(/(\*\*\/?|\*|\?)/)
    .map((x) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[x] ?? x.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('');
  const re = new RegExp(`^${source}$`);
  return (f) => re.test(f);
}
/** Liste de motifs : un fichier en fait partie s'il correspond à un motif et à aucun motif « !… ». */
export function ensemble(motifs) {
  const oui = motifs.filter((p) => !p.startsWith('!')).map(motif), non = motifs.filter((p) => p.startsWith('!')).map((p) => motif(p.slice(1)));
  return (f) => oui.some((m) => m(f)) && !non.some((m) => m(f));
}

/** La commande liée dérivée de `porte.test` : seulement `[npx ]vitest run[ options à tiret]` ; null pour toute autre forme (à déclarer). */
export function commandeDerivee(test) {
  const m = typeof test === 'string' ? VITEST_RUN.exec(test.trim()) : null;
  if (!m) return null;
  const options = m[2].trim();
  return `${m[1] ?? ''}vitest related --run${options ? ` ${options}` : ''} {files}`;
}

function dossier(v) {
  if (v == null) return '.';
  const d = texte(v) ? posix.normalize(v.trim().replace(/\\/g, '/')).split('/').filter(Boolean).join('/') || '.' : null;
  if (d === null || v.trim().startsWith('/') || /^[A-Za-z]:/.test(d) || d.startsWith('~') || d.split('/').includes('..'))
    throw new Error(`run.fastGate.dir : « ${v} » : dossier relatif au dépôt attendu, sans « .. »`);
  return d;
}

/** Les clés de `run.fastGate` contrôlées : `{ command?, dir?, full?, citeMax? }` ; une forme refusée lève. */
function controler(o) {
  for (const k of Object.keys(o)) if (!CLES.includes(k)) throw new Error(`run.fastGate.${k} inconnu (attendu : ${CLES.join(', ')})`);
  if (o.command != null && (!texte(o.command) || !o.command.includes('{files}'))) throw new Error('run.fastGate.command : commande non vide contenant {files} attendue (remplacé par les fichiers touchés)');
  if (o.full != null && (!Array.isArray(o.full) || o.full.some((p) => !texte(p)))) throw new Error('run.fastGate.full : liste de motifs de chemin attendue');
  if (o.citeMax != null && !(Number.isInteger(o.citeMax) && o.citeMax >= 0))
    throw new Error(`run.fastGate.citeMax : entier positif ou nul attendu (le nombre de tests citant un fichier au-delà duquel ils ne sont plus joués ; défaut ${CITE_MAX})`);
}

/**
 * `run` : la valeur de la clé `run:` de cadence.yaml ; `orchestrate` : celle de `porte:` (la commande se dérive de `porte.test`). Rend null sans
 * `run.fastGate` (ou `false`), sinon `{ command, dir, full, citeMax }` ; une forme refusée lève une Error dont le message commence par `fichier : `.
 */
export function lirePorteRapide(run, orchestrate, fichier) {
  const v = estObjet(run) ? run.fastGate : undefined;
  if (v == null || v === false) return null;
  try {
    if (v !== true && !estObjet(v)) throw new Error(`${FORME}`);
    const o = v === true ? {} : v;
    controler(o);
    const command = o.command == null ? commandeDerivee(orchestrate?.test) : o.command.trim();
    if (!command) throw new Error('run.fastGate.command : à déclarer (elle ne se dérive que d\'un porte.test « [npx ]vitest run[ options] »), par exemple « npx jest --findRelatedTests {files} »');
    return { command, dir: dossier(o.dir), full: [...TOUJOURS_COMPLETE, ...(o.full ?? []).map((p) => p.trim())], citeMax: o.citeMax ?? CITE_MAX };
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

/** Les tests déclarés par la clé `bounds` de cadence.yaml pour ces fichiers (faute de lien d'import, la commande liée ne les trouve pas) ; forme illisible : aucun. */
function testsDeclares(bounds, fichiers) {
  if (!Array.isArray(bounds)) return [];
  return bounds.filter((b) => estObjet(b) && Array.isArray(b.paths) && fichiers.some(ensemble(b.paths.filter(texte))))
    .flatMap((b) => (Array.isArray(b.tests) ? b.tests.filter(texte) : []));
}
/** Le texte cite ce nom en entier (« orchestrate-spec.md » ne cite pas « spec.md »). */
function cite(t, nom) {
  for (let i = t.indexOf(nom); i !== -1; i = t.indexOf(nom, i + 1)) if (i === 0 || !/[\w.-]/.test(t[i - 1])) return true;
  return false;
}
/** Pour chaque nom (celui d'un fichier touché autre que du code : une page, des données), les tests suivis par git sous `dir` qui le citent : le test
 * lit le fichier, il ne l'importe pas. Chaque test est lu une fois. */
function lecteurs(racine, dir, noms) {
  const par = new Map(noms.map((n) => [n, []]));
  if (!noms.length) return par;
  const r = gitSpawnSync(['ls-files', '-z', '--', dir], { cwd: racine, encoding: 'utf8', maxBuffer: 256 << 20 });
  for (const f of r.stdout.split('\0')) {
    if (!estTest(f) || !existsSync(join(racine, f))) continue;
    const t = readFileSync(join(racine, f), 'utf8');
    for (const n of noms) if (cite(t, n)) par.get(n).push(f);
  }
  return par;
}
/** L1244 : vrai pour un fichier qu'une règle de `docs.sync` de cadence.yaml nomme parmi ses `docs` (la page que chaque lot met à jour) ; forme illisible : aucun. */
function docsSuivies(docs) {
  const regles = estObjet(docs) && Array.isArray(docs.sync) ? docs.sync : [];
  const pages = regles.map((r) => ensemble(estObjet(r) ? [r.docs ?? []].flat().filter(texte) : []));
  return (f) => pages.some((p) => p(f));
}
/** Au plus tant de fichiers nommés dans le détail de la ligne ; les autres y sont comptés ensemble. */
const DETAIL_MAX = 12;
/** L1244 : le détail de la sélection, pour la ligne du run : combien de fichiers viennent du diff, combien de tests chaque fichier touché a ajoutés
 * (par `bounds`, par citation) et lesquels n'ont pas ajouté les tests qui les citent, avec la raison ; '' quand tout vient du diff. */
export function detail(touches, ajouts = []) {
  if (!ajouts.length) return '';
  const un = (a) => {
    const dit = [];
    if (a.bornes) dit.push(`+${a.bornes} par bounds`);
    const repris = a.repris ? ` (écartés pour « ${a.repris} », repris : aucun autre test choisi ni code touché)` : '';
    if (a.cite) dit.push(`+${a.cite} par citation${repris}`);
    if (a.sans) dit.push(`${a.citants}${a.sur ? ` des ${a.sur}` : ''} test(s) qui le citent non joués [${a.sans}]`);
    return `${a.fichier} : ${dit.join(', ')}`;
  };
  const reste = ajouts.slice(DETAIL_MAX), plus = reste.reduce((n, a) => n + a.bornes + a.cite, 0);
  return ` (${[`${touches} du diff`, ...ajouts.slice(0, DETAIL_MAX).map(un), ...(reste.length ? [`${reste.length} autre(s) fichier(s) : +${plus}`] : [])].join(' ; ')})`;
}

/** Le nom sous lequel un test se lit ailleurs, sans son extension : « a.test » (« ./a.test », « ./a.test.js », « a.test.ts »), « test_a », « ATest ». */
const souche = (f) => basename(f).replace(/\.[^.]+$/, '');
/** Les écrits de suivi (plan, carte, journal des versions) : ils disent ce qui a été fait, aucun test n'en dépend. */
const SUIVI = ['.cadence', 'changelog.d', 'CHANGELOG.md'];
/** Ceux-là et le plan que `plan:` déclare ailleurs (chaîne ou { path }), en exclusions de `git grep`. */
function horsSuivi(plan) {
  const declare = posix.normalize(String((estObjet(plan) ? plan.path : plan) ?? ''));
  const ailleurs = declare === '.' || declare.startsWith('..') || declare.startsWith('/') ? [] : [declare];
  return ['.', ...[...SUIVI, ...ailleurs].map((f) => `:(exclude,literal)${f}`)];
}
/** Les liens symboliques suivis dont la cible est l'un de ces fichiers (ses importeurs portent alors le nom du lien). */
function liens(racine, fichiers) {
  const r = gitSpawnSync(['ls-files', '-s', '-z'], { cwd: racine, encoding: 'utf8', maxBuffer: 256 << 20 });
  if (r.status !== 0) return null;
  return r.stdout.split('\0').filter((l) => l.startsWith('120000 ')).map((l) => l.slice(l.indexOf('\t') + 1)).filter((l) => {
    try { return fichiers.includes(posix.join(posix.dirname(l), readlinkSync(join(racine, l)))); } catch { return false; }
  });
}

/**
 * L1265 : pourquoi la suppression (ou le déplacement) de ces fichiers joue la suite complète ; '' quand ce sont tous des tests que rien n'importe ni ne
 * cite hors des écrits de suivi (#98 du compte pro : 1 027 s de suite pour un test feuille supprimé). Tout autre fichier la joue : ses lecteurs (index d'un dossier, convention
 * d'un lanceur, catalogue de données, page) ne se trouvent pas tous. La recherche porte sur le dépôt suivi et sur le nom sans extension, large
 * exprès : une citation de trop joue la suite pour rien.
 */
function retraitIncertain(racine, cfg, retires, prefixe, yaml) {
  const quoi = `fichier supprimé ou déplacé (${retires.slice(0, 3).join(', ')})`;
  const regle = retires.find(ensemble(cfg.full));
  if (regle) return `${regle} supprimé ou déplacé (run.fastGate.full)`;
  if (!retires.every(estTest)) return `${quoi} : les tests qui l'importaient ne se trouvent plus par le diff`;
  const dehors = retires.find((f) => !f.startsWith(prefixe));
  if (dehors) return `${quoi} : ${dehors} est hors de run.fastGate.dir (${cfg.dir})`;
  const injouable = testsDeclares(yaml?.bounds, retires).find((t) => !t.startsWith(prefixe) || !existsSync(join(racine, t)));
  if (injouable) return `${quoi} : ${injouable}, que bounds déclare pour lui, n'est pas jouable depuis run.fastGate.dir (${cfg.dir})`;
  const vu = traces(racine, retires, horsSuivi(yaml?.plan));
  return vu && `${quoi} : ${vu}`;
}

/** Ce qui, dans le dépôt suivi, nomme encore ces tests retirés, ou a disparu avec eux ; '' quand rien. */
function traces(racine, retires, ou) {
  // --no-color : color.ui=always colorerait les noms ; -a : un fichier que .gitattributes dit binaire est lu quand même
  const noms = retires.flatMap((f) => ['-e', souche(f)]);
  const r = gitSpawnSync(['grep', '--no-color', '-a', '-l', '-z', '-F', '-w', ...noms, '--', ...ou], { cwd: racine, encoding: 'utf8', maxBuffer: 64 << 20 });
  const lien = liens(racine, retires);
  if (![0, 1].includes(r.status) || !lien) return `ses lecteurs ne se lisent pas (${r.stderr?.trim().split('\n')[0] || r.error?.message || 'git en échec'})`;
  const lecteur = [...r.stdout.split('\0').filter(Boolean), ...lien];
  if (lecteur.length) return `encore importé ou cité par ${lecteur.slice(0, 3).join(', ')}`;
  // Sur ce que git suit, pas sur le disque : un dossier vidé peut y rester.
  const vide = retires.map((f) => posix.dirname(f)).find((d) => d !== '.' && !gitSpawnSync(['ls-files', '--', `:(literal)${d}`], { cwd: racine, encoding: 'utf8' }).stdout?.trim());
  return vide ? `le dossier ${vide} a disparu avec lui, ce qui le nomme ne se lit pas par le nom du test` : '';
}

/**
 * Les fichiers que la porte rapide vise, depuis `depart` (le commit où le lot a commencé, sur la cible) : `{ fichiers, commande }` — les fichiers touchés
 * (ajoutés ou modifiés), les tests que `bounds` déclare pour eux et ceux qui citent une page touchée, relatifs à `cfg.dir` — ou `{ motif }` quand la
 * sélection est incertaine et que la suite complète doit être jouée. `yaml` : cadence.yaml lu (clés `bounds` et `docs.sync`).
 * L1244 (#94) : une page touchée que `docs.sync` nomme parmi ses `docs`, ou que plus de `cfg.citeMax` tests citent, n'ajoute plus les tests qui la
 * citent (chaque lot la touche : la moitié de la suite était rejouée) ; ses tests de `bounds` restent. `ajouts` (absent quand tout vient du diff) : par
 * fichier touché, `{ fichier, bornes, cite }` — les tests qu'il a ajoutés — et, s'il n'ajoute pas ses `citants`, `sans` : la raison.
 * Relecture : écarter ne doit jamais faire rejouer la suite complète, faute de test, là où les lecteurs écartés suffisaient. Sans code touché ni test
 * choisi, ils sont repris d'emblée (`repris` : la raison levée) ; sinon `reprise` est la commande liée qui les reçoit, jouée si la première ne trouve
 * aucun test (`ecartes` : leur nombre ; `sansTest` : aucun test dans la première, le code touché n'en a peut-être pas).
 */
export function selectionner(racine, depart, cfg, yaml = {}) {
  const r = gitSpawnSync(['diff', '--name-status', '-z', '--no-renames', `${depart}..HEAD`], { cwd: racine, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) return { motif: `diff du lot illisible (${r.stderr?.trim() || r.error?.message})` };
  const champs = r.stdout.split('\0').filter(Boolean), touches = [], retires = [];
  for (let i = 0; i < champs.length; i += 2) (champs[i] === 'D' ? retires : touches).push(champs[i + 1]);
  return choisir(racine, touches, retires, cfg, yaml);
}

/** L1244 : pourquoi ce fichier touché n'ajoute pas ses `lus` (les tests qui citent son nom) : `docs.sync` le nomme, ou ils sont plus de `max` ; sinon undefined. */
function ecarte(f, lus, suivie, max) {
  if (!lus.length) return undefined;
  if (suivie(f)) return 'docs.sync';
  return lus.length > max ? `plus de ${max} : run.fastGate.citeMax` : undefined;
}
/** Relecture de L1244 : « non joués » ne compte que les lecteurs que la commande ne reçoit pas (un lecteur touché par le lot, ou joué par `bounds` ou par
 * la citation d'un autre fichier, l'est) ; `sur` : le nombre de lecteurs, quand il diffère. Un fichier dont plus rien n'est à dire sort de la liste. */
function compter(ajouts, ecartes, vus) {
  for (const { a, lus } of ecartes) {
    if (!a.sans) continue;
    const non = lus.filter((t) => !vus.has(t)).length;
    if (!non) { delete a.sans; delete a.citants; }
    else if (non < lus.length) Object.assign(a, { citants: non, sur: lus.length });
  }
  return ajouts.filter((a) => a.bornes || a.cite || a.sans);
}
/** Les fichiers visés (`vus` : les touchés, puis ce que chacun ajoute, une fois) et `ajouts`, par fichier touché : ses tests de `bounds`, ceux qui le citent. */
function ajouter(racine, { touches, retires }, prefixe, cfg, yaml) {
  const vus = new Set(touches), ajouts = [], ecartes = [], suivie = docsSuivies(yaml?.docs);
  const citants = lecteurs(racine, cfg.dir, [...new Set(touches.filter((f) => !CODE.test(f)).map((f) => basename(f)))]);
  const prendre = (tests) => tests.filter((t) => t.startsWith(prefixe) && existsSync(join(racine, t)) && !vus.has(t) && vus.add(t)).length;
  for (const f of touches) {
    const bornes = prendre(testsDeclares(yaml?.bounds, [f])), lus = CODE.test(f) ? [] : citants.get(basename(f));
    const sans = ecarte(f, lus, suivie, cfg.citeMax ?? CITE_MAX), cite = sans ? 0 : prendre(lus);
    if (!bornes && !cite && !sans) continue;
    const a = { fichier: f, bornes, cite, ...(sans ? { sans, citants: lus.length } : {}) };
    ajouts.push(a);
    if (sans) ecartes.push({ a, lus });
  }
  // L1265 : les tests que `bounds` déclare pour un test supprimé sont joués, et comptés à son nom
  for (const f of retires) {
    const bornes = prendre(testsDeclares(yaml?.bounds, [f]));
    if (bornes) ajouts.push({ fichier: f, bornes, cite: 0 });
  }
  return { vus, ajouts, ecartes };
}
/** Relecture de L1244 : ni code touché ni test choisi, la commande liée ne recevrait que des pages et la porte rejouerait toute la suite : les lecteurs
 * écartés sont repris, comme avant le lot ; un test cité par plusieurs fichiers est compté au premier. */
function reprendre(ecartes, vus) {
  for (const { a, lus } of ecartes) {
    Object.assign(a, { cite: lus.filter((t) => !vus.has(t) && vus.add(t)).length, repris: a.sans });
    delete a.sans;
    delete a.citants;
  }
}

/** Pourquoi ce diff joue la suite complète sans qu'il faille en chercher les tests ; '' quand la sélection se fait. */
function motifComplet(racine, touches, retires, cfg, yaml) {
  const prefixe = cfg.dir === '.' ? '' : `${cfg.dir}/`;
  const retrait = retires.length ? retraitIncertain(racine, cfg, retires, prefixe, yaml) : '';
  if (retrait) return retrait;
  if (!touches.length && !retires.length) return 'aucun fichier touché par le lot';
  const complet = touches.find(ensemble(cfg.full));
  if (complet) return `${complet} touché (run.fastGate.full)`;
  const dehors = touches.find((f) => !f.startsWith(prefixe));
  return dehors ? `${dehors} hors de run.fastGate.dir (${cfg.dir})` : '';
}

/** La sélection pour ces fichiers touchés (ajoutés ou modifiés) et retirés : `{ fichiers, commande }` ou `{ motif }` (selectionner, et sa mesure). */
export function choisir(racine, touches, retires, cfg, yaml = {}) {
  const prefixe = cfg.dir === '.' ? '' : `${cfg.dir}/`;
  const incertain = motifComplet(racine, touches, retires, cfg, yaml);
  if (incertain) return { motif: incertain };
  const { vus, ajouts, ecartes } = ajouter(racine, { touches, retires }, prefixe, cfg, yaml);
  const sansTest = ![...vus].some(estTest);
  if (sansTest && !touches.some((f) => CODE.test(f))) reprendre(ecartes, vus);
  const dits = compter(ajouts, ecartes, vus);
  const restants = [...new Set(ecartes.flatMap((e) => e.lus))].filter((t) => !vus.has(t));
  const passes = (fichiers) => fichiers.filter((f) => f.startsWith(prefixe) && existsSync(join(racine, f)))
    .map((f) => (RACINE_VITEST.test(cfg.command) ? join(racine, f) : f.slice(prefixe.length)));
  const lier = (fichiers) => {
    const lie = cfg.command.replace('{files}', fichiers.map(argShell).join(' '));
    return cfg.dir === '.' ? lie : `cd ${argShell(cfg.dir)} && ${lie}`;
  };
  const vises = passes([...vus]);
  if (retires.length && !vises.length) {
    // Rien à jouer n'est dit que pour un lot fait de suppressions : un fichier touché absent du disque n'a pas été jugé.
    return touches.length ? { motif: 'aucun fichier touché par le lot n\'est sur le disque' } : { fichiers: [], commande: RIEN_A_JOUER, retires };
  }
  return { fichiers: vises, commande: lier(vises), ...(retires.length && { retires }), ...(dits.length ? { ajouts: dits, touches: touches.length } : {}),
    ...(restants.length ? { reprise: lier(passes([...vus, ...restants])), ecartes: restants.length, sansTest } : {}) };
}

/**
 * L'étape des tests d'une porte de run : `complete` (les commandes de la suite, une par partie). Sans porte rapide déclarée : `{ commandes: complete }`.
 * Avec elle : `{ commandes, ciblee, ligne }` — une seule commande (ce script en `--jouer`) qui joue les tests touchés puis la suite complète s'ils n'ont
 * rien trouvé, `ciblee` vrai ; ou la suite complète quand la sélection est incertaine (`ciblee` faux), avec la ligne qui dit pourquoi.
 */
export function etapeTests(racine, depart, cfg, yaml, complete) {
  if (!cfg || !complete.length) return { commandes: complete, ciblee: false };
  return etape(racine, depart, cfg, yaml, { complete, nom: 'porte rapide (run.fastGate)',
    quoi: (n, d) => `tests touchés par ${n} fichier(s) du lot${d} ; la suite complète se joue à la porte de livraison (cadence verify --gate)` });
}
/** L1149 (revue) : le fichier que `--jouer` pose quand la commande liée n'a trouvé aucun test et que la suite complète a été jouée à sa place : dans le
 * dossier git du worktree (un par run), nommé dans la commande — jamais lu d'une variable d'environnement, qu'une suite jouée par la porte hériterait. */
const fichierRepli = (racine) => join(gitSpawnSync(['rev-parse', '--absolute-git-dir'], { cwd: racine, encoding: 'utf8' }).stdout.trim(), 'cadence-porte-repli');
/** Vrai quand la dernière porte ciblée jouée dans `racine` s'est repliée sur la suite complète ; la marque est retirée (lue une fois : avant la porte, ce
 * qu'une porte coupée aurait laissé ; après, ce que cette porte a fait). */
export function repliJoue(racine) {
  const f = fichierRepli(racine), la = existsSync(f);
  rmSync(f, { force: true });
  return la;
}
function etape(racine, depart, cfg, yaml, { complete, nom, quoi }) {
  const s = selectionner(racine, depart, cfg, yaml);
  if (s.motif) return { commandes: complete, ciblee: false, ligne: `${nom} : suite complète jouée — ${s.motif}` };
  const retrait = s.retires ? ` — ${s.retires.length} test(s) supprimé(s) ou déplacé(s) (${s.retires.slice(0, 3).join(', ')}) que rien n'importe ni ne cite` : '';
  // Une étape vide ferait un run « sans-porte » : la commande neutre est jouée, la porte comptée ciblée, sans verdict.
  if (!s.fichiers.length) return { commandes: [s.commande], ciblee: true, ligne: `${nom} : aucun test à jouer${retrait} ; la suite complète se joue à la porte de livraison (cadence verify --gate)` };
  const cmd = [process.execPath, SCRIPT, '--jouer', s.commande, '--sinon', complete.join(' && '), ...(s.reprise ? ['--reprise', s.reprise] : []),
    '--repli', fichierRepli(racine)].map(argShell).join(' ');
  const siRien = s.reprise && s.sansTest ? ` ; si la commande liée ne trouve aucun test, les ${s.ecartes} écarté(s) sont repris` : '';
  return { commandes: [cmd], ciblee: true, ligne: `${nom} : ${quoi(s.fichiers.length, detail(s.touches, s.ajouts) + siRien)}${retrait}` };
}

/** L1149 : le nom, en tête de ligne, de la porte rejouée après un rebase sur une cible avancée par des fichiers disjoints de ceux du lot. */
export const AVANCE = 'porte ciblée après avance disjointe de la cible (L1149)';
/**
 * L1149 : l'étape des tests de la porte rejouée après un rebase sur une cible avancée par des fichiers disjoints de ceux du lot, la porte ayant déjà jugé
 * le lot sur `jugee` (la cible d'alors) : la sélection d'`etapeTests` depuis `jugee`, donc les fichiers du lot et ceux arrivés sur la cible. Sans
 * `run.fastGate` (`cfg` null), la commande liée dérivée de `porte.test` ; elle ne se dérive pas, ou la sélection est incertaine : la suite complète.
 */
export function etapeApresAvance(racine, jugee, cfg, yaml, complete) {
  if (!complete.length) return { commandes: complete, ciblee: false };
  let c = cfg;
  try { c ??= lirePorteRapide({ fastGate: true }, yaml?.porte, 'cadence.yaml'); } catch { /* porte.test dont la commande liée ne se dérive pas */ }
  if (!c) return { commandes: complete, ciblee: false, ligne: `${AVANCE} : suite complète jouée — aucune commande liée (run.fastGate non déclarée, porte.test autre que « vitest run »)` };
  return etape(racine, jugee, c, yaml, { complete, nom: AVANCE,
    quoi: (n, d) => `tests touchés par ${n} fichier(s), ceux du lot et ceux arrivés sur la cible${d} ; la porte avait jugé le lot avant le rebase` });
}

/**
 * L1149 : ce que le run retient d'un rebase sur une cible avancée par des fichiers disjoints, la porte venant de juger le lot : `jugee` (la cible d'alors),
 * `tete` (le sha rebasé) et `sur` (la cible sur laquelle il est rebasé). Tant que HEAD est ce sha, l'étape des tests de la porte rejouée est ciblée
 * (`etapeApresAvance` depuis `jugee`) ; HEAD a bougé (correction, passe de revue, rebase sur une cible qui recouvre le lot, conflit résolu, commit de
 * régénération) : l'étape de la porte du run, comme avant (`etapeTests`).
 */
export function suiviCible() {
  const tetede = (racine) => gitSpawnSync(['rev-parse', 'HEAD'], { cwd: racine, encoding: 'utf8' }).stdout.trim();
  let jugee, tete, epingle, vue;
  return {
    /** Après le rebase disjoint du `worktree` sur `sur`, dont la porte verte avait jugé `cible` ; vrai : la porte est à rejouer. */
    rebase(worktree, cible, sur) { jugee ??= cible; tete = tetede(worktree); epingle = sur; return true; },
    /**
     * La cible du tour qui commence. Juste après un rebase disjoint, c'est la cible sur laquelle le lot vient d'être rebasé, pas la branche relue
     * (`lire(...args)`) : si elle a encore avancé entre-temps, un rebase fait ici changerait HEAD et la porte complète serait rejouée ; la porte ciblée
     * juge donc le sha rebasé, et l'avance de plus est vue à l'intégration, par le même chemin que la première. Une seule fois par rebase : le tour
     * suivant (recouvrement, rebase de L723) relit la branche.
     */
    cible(worktree, lire, ...args) { const c = epingle; epingle = undefined; return c && tete === tetede(worktree) ? c : lire(...args); },
    /** L'étape des tests de la prochaine porte (mêmes arguments qu'etapeTests, `depart` : le départ du lot sur la cible). */
    etape(racine, depart, cfg, yaml, complete) {
      vue = tetede(racine);
      const perdue = jugee !== undefined && tete !== vue;
      if (perdue) jugee = undefined;
      if (jugee) return etapeApresAvance(racine, jugee, cfg, yaml, complete);
      const t = etapeTests(racine, depart, cfg, yaml, complete); // revue passe 3 : la ligne « porte ciblée » dite plus tôt est corrigée, une fois
      return perdue && !t.ligne && complete.length ? { ...t, ligne: `${AVANCE} : suite complète jouée — le lot a changé depuis le rebase (correction, régénération, reprise)` } : t;
    },
    /**
     * Les commandes à jouer : `cmds`, choisies par `etape`, tant que HEAD est le commit qu'elle a vu ; sinon (un commit de régénération fait depuis :
     * ses fichiers n'étaient pas dans la sélection) elles sont relues au commit que la porte va juger, par `relire(e, out, ce suivi)`.
     */
    aJouer(cmds, relire, e, out) { return tetede(e.worktree) === vue ? cmds : relire(e, out, this); },
  };
}

/** L'inverse de la commande d'`etapeTests` : `{ liee, complete }` d'un `--jouer` de ce script (mots relus comme les écrit argShell), null pour toute autre
 * commande. Le rejeu seul des rouges (scripts/rejeu-rouges.mjs) retrouve ainsi la suite dont la porte rapide tient lieu. */
export function lirePorteJouee(commande) {
  const mots = [...commande.matchAll(/(?:'[^']*'|\\.|[^\s'\\])+/g)].map((m) => m[0].replace(/'([^']*)'|\\(.)/g, (_, q, e) => q ?? e));
  const forme = mots.length >= 6 && mots.length % 2 === 0 && mots.slice(6).every((m, i) => i % 2 === 1 || m === '--reprise' || m === '--repli');
  return forme && mots[1] === SCRIPT && mots[2] === '--jouer' && mots[4] === '--sinon' ? { liee: mots[3], complete: mots[5] } : null;
}

/** `--jouer <commande liée> --sinon <suite complète> [--reprise <commande>] [--repli <fichier>]` : la commande liée ; si son lanceur n'a trouvé aucun
 * test, `reprise` (la même, avec les tests écartés par citation), puis, s'il n'en trouve toujours aucun, la suite complète, et `repli` est posé (la porte
 * du run ne compte pas ce passage comme ciblé). Code : celui de la dernière jouée. */
const SORTIES = { out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) };
export function jouer(liee, complete, io = SORTIES, repli = undefined, reprise = undefined) {
  /** Le code de la commande, ou null quand son lanceur dit n'avoir trouvé aucun test. */
  const lancer = (commande) => {
    const r = spawnSync('bash', ['-c', commande], { encoding: 'utf8', maxBuffer: 256 << 20 });
    io.out(r.stdout ?? ''); io.err(r.stderr ?? '');
    return aucunTest(`${r.stdout}\n${r.stderr}`) ? null : r.status ?? 1;
  };
  const rien = 'porte rapide : aucun test touché trouvé par la commande liée — ';
  let code = lancer(liee);
  if (code === null && reprise) { io.out(`${rien}tests écartés par citation repris\n`); code = lancer(reprise); }
  if (code !== null) return code;
  io.out(`${rien}suite complète jouée\n`);
  if (repli) writeFileSync(repli, '');
  return spawnSync('bash', ['-c', complete], { stdio: 'inherit' }).status ?? 1;
}

if (process.argv[1] === SCRIPT) {
  const [quoi, liee, sinon, complete, ...reste] = process.argv.slice(2), options = {};
  for (let i = 0; i < reste.length; i += 2) if (['--reprise', '--repli'].includes(reste[i]) && reste[i + 1]) options[reste[i]] = reste[i + 1];
  if (quoi !== '--jouer' || !liee || sinon !== '--sinon' || !complete || Object.keys(options).length * 2 !== reste.length) {
    console.error('usage : porte-rapide.mjs --jouer <commande liée> --sinon <suite complète> [--reprise <commande>] [--repli <fichier>]'); process.exitCode = 2;
  } else process.exitCode = jouer(liee, complete, undefined, options['--repli'], options['--reprise']);
}
