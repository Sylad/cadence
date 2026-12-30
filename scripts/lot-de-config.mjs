// La règle des lots « config: true », commune aux cliquets de scripts/qualite.mjs et de scripts/analyse.mjs : un seuil, une exclusion ou
// l'identité d'un outil ne se change pas dans un lot jugé par eux ; seul un lot que le plan du départ déclare `config: true` le peut, et il ne touche alors
// que les configs. Chaque cliquet dit ce qu'il juge par un `jeu` (configChangee) ; la lecture du plan, des commits et des fichiers est ici, une seule fois.
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';

// Les plans que cadence lit par défaut (un plan tenu par un autre outil, `plan:` de cadence.yaml, n'est pas cherché : le lot n'y est pas de config).
const PLANS = ['.cadence/raf.yaml', 'docs/plan/raf.yaml'];

// la ligne qui ouvre le bloc d'un lot dans un plan natif
const LIGNE_ID = /^  - id:\s*["']?([^"'\s#]+)["']?\s*(#.*)?$/;

/** Vrai si le départ a un plan natif (l'un de PLANS) : sans lui aucun lot ne peut être `config: true`, et scripts/analyse.mjs ouvre sa voie déclarée. */
export const planNatif = (config) => PLANS.some((f) => config(f) !== null);

/**
 * Les ids des lots que le plan du point de départ déclare `config: true`. Lu au départ, pas dans l'arbre : un lot ne se déclare pas lui-même
 * exempté. Vide sans plan.
 */
export function lotsDeConfig(config) {
  const texte = PLANS.map((f) => config(f)).find((t) => t !== null);
  const lots = new Set();
  if (!texte) return lots;
  // le bloc d'un lot : de sa ligne « - id: » (LIGNE_ID) à la suivante ; ses clés sont indentées de 4 espaces
  let courant = null;
  for (const l of texte.split('\n')) {
    const id = LIGNE_ID.exec(l);
    if (id) courant = id[1];
    else if (courant && /^    config:\s*true\s*(#.*)?$/.test(l)) lots.add(courant);
  }
  return lots;
}

// Ce qu'un lot de config peut toucher : les configs comparées (`jeu.estConfig`, qui dit aussi la base de son cliquet), leurs tests, et ce que tout lot touche
// (plan, CHANGELOG, docs) ; dans changelog.d/, SON fragment seulement : changelog.d/<id>.md, ou changelog.d/<id en « __ »>.md pour un id à « / »
const estTest = (f) => /^tests?\//.test(f) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);
const estComptabilite = (f) => f === 'CHANGELOG.md' || f.startsWith('.cadence/') || f.startsWith('docs/');
// Monter un outil est un lot de config : son package.json et son package-lock.json bougent avec lui, à la racine comme dans un sous-dossier (v2/).
// Un lot de code reste jugé par le jeu de chaque cliquet (package.json#scripts… pour scripts/qualite.mjs) : cette exemption ne vaut que pour un lot de config.
const estPaquet = (f) => /(^|\/)package(-lock)?\.json$/.test(f);
const fragmentDe = (ids, f) => ids.some((id) => f === `changelog.d/${id}.md` || f === `changelog.d/${id.split('/').join('__')}.md`);
const horsConfig = (ids, config) => (f) => !config(f) && !estPaquet(f) && !estTest(f) && !estComptabilite(f) && !fragmentDe(ids, f);

/** Les ids de tous les lots du plan natif de l'arbre `racine` ; vide sans plan natif. */
export const idsDuPlan = (racine) => (PLANS.map((f) => lireSiPresent(racine, f)).find((t) => t !== null) ?? '').split('\n')
  .flatMap((l) => LIGNE_ID.exec(l)?.[1] ?? []);

export const lireSiPresent = (racine, f) => (existsSync(join(racine, f)) ? readFileSync(join(racine, f), 'utf8') : null);
const etat = (depart, actuel) => (depart === null ? 'nouveau' : actuel === null ? 'supprimé' : 'modifié');

// les libellés « fichier (nouveau|supprimé|modifié) » des couples (nom, départ, actuel) qui diffèrent
export const differences = (couples) => couples.filter(([, depart, actuel]) => depart !== actuel).map(([nom, depart, actuel]) => `${nom} (${etat(depart, actuel)})`);

// Les commits dont le scope (`feat(L1,L2): …`) ne cite que des lots déclarés de config au plan d'avant eux : à la porte d'intégration, qui ne porte pas le nom d'un lot, c'est eux qui portent la config
const lotsCites = (c) => /^[^(:]*\(([^)]+)\)/.exec(c.sujet)?.[1].split(',').map((i) => i.trim()) ?? [];
const estDeConfig = (c, ref) => lotsCites(c).length > 0 && lotsCites(c).every((id) => (c.lotsConfig ?? ref.lotsConfig)?.has(id));

/**
 * Les lots `config: true` que voit chaque commit de l'intervalle (`c.lotsConfig`), du plus ancien au plus récent. Le premier voit le plan du départ ;
 * un commit qui ne cite aucun lot (`plan: …`, celui du lead) et touche un plan fait voir aux suivants le plan de SON arbre (`planA(sha, fichier)`). Un commit
 * qui cite un lot ne change rien à ce qu'il voit : un lot ne se déclare toujours pas exempté. À la porte d'un lot, l'intervalle ne porte que ses commits et
 * chacun voit le plan du départ ; à la CI, qui juge une plage poussée où le lead déclare puis intègre un lot de config, chaque commit est jugé avec le plan
 * qu'avait la porte de son lot. `commits` est dans l'ordre de `git log` (récents d'abord) ; rendu annoté, dans le même ordre.
 */
export function declarationsEnChemin(commits, depart, planA) {
  let vus = depart, planLu;
  for (const c of [...commits].reverse()) {
    c.lotsConfig = vus;
    if (planLu) c.planLu = planLu; // le commit de plan dont il voit le plan (absent : celui du départ), que le refus nomme (L928)
    if (c.sha && !lotsCites(c).length && c.fichiers.some((f) => PLANS.includes(f))) {
      vus = lotsDeConfig((f) => planA(c.sha, f));
      planLu = `${c.sha.slice(0, 7)} (commit de plan de la plage)`;
    }
  }
  return commits;
}

// Les fichiers qui diffèrent réellement du départ : `ref.touches()` (git diff du départ à l'arbre, et fichiers neufs non ignorés). Un fichier qu'un
// commit a changé puis qu'un autre a ramené à son état de départ n'y est pas : un lot se juge à ce qu'il laisse, pas à son chemin.
// Lu à la demande, une seule fois : rien n'est lancé (git diff, ls-files) quand aucun commit n'a besoin d'être pesé.
function diffNet(ref) {
  let net = null;
  return (f) => {
    if (!net) net = new Set(ref.touches?.() ?? []);
    return net.has(f);
  };
}

// Ce que le lot d'un commit laisse dans un fichier, quand la plage porte aussi d'autres lots (la CI juge une plage poussée, pas un lot) : le diff net
// de la plage y garde un fichier que le lot a changé puis rendu tel quel, si un autre lot l'a changé ailleurs dans la plage. Le lot le laisse quand son
// contenu d'avant le premier commit du lot qui le touche diffère de celui de son dernier (`ref.contenuA`). Seul dans la plage (sa porte), le diff net suffit.
function laisseParSonLot(c, commits, ref) {
  const cle = lotsCites(c).join(',');
  const siens = commits.filter((d) => lotsCites(d).join(',') === cle);
  const seul = commits.every((d) => siens.includes(d) || d.fichiers.every((f) => f.startsWith('.cadence/')));
  if (!ref.plage || seul || !ref.contenuA || siens.some((d) => !d.sha)) return () => true;
  return (f) => {
    const touchants = siens.filter((d) => d.fichiers.includes(f)); // récents d'abord
    return ref.contenuA(`${touchants.at(-1).sha}^`, f) !== ref.contenuA(touchants[0].sha, f);
  };
}

// Vrai si le libellé « fichier (état) » d'une config changée n'est dû qu'à des commits de lots de config (au moins un) : un commit de code qui y touche, ou un arbre sale, la laisse refusée
function deLotsDeConfig(libelle, commits, ref) {
  const fichier = /^(.*?)(#\S*)? \([^()]*\)$/.exec(libelle)[1];
  const touchants = commits.filter((c) => c.fichiers.includes(fichier));
  return touchants.length > 0 && touchants.every((c) => estDeConfig(c, ref));
}

// L928 (L929) : où le refus a lu le plan. Vécu 27-11 : un lot passé de config: true à ordinaire dans la plage restait jugé config: true (plan lu au
// départ, `--contre <base>`), et rien ne le disait ; trois poussées pour comprendre.
const TOUCHE_CONFIG = 'un lot déclaré « config: true » au plan ne touche que les fichiers de config et leurs tests (le reste est du code : un autre lot)';
const PAS_DANS_L_ARBRE = "pas dans l'arbre : un lot qui a gagné ou perdu « config: true » depuis y est jugé comme là, "
  + "jusqu'à ce que ce changement du plan y soit (le pousser seul, avant le lot)";
const planLuA = (sources) => ` — plan lu à ${[...new Set(sources)].join(' et ')}, ${PAS_DANS_L_ARBRE}`;

/**
 * Refus (code 1) si une config que les outils lisent diffère de celle du point de départ du lot (apparue, disparue ou modifiée), null sinon. `jeu` dit ce
 * qu'un cliquet juge (scripts/qualite.mjs et scripts/analyse.mjs ont chacun le leur) : `actif`, `changees()` (les libellés « fichier[#clé] (état) » qui diffèrent du départ),
 * `estConfig(f)` (ce qu'un lot « config: true » peut toucher, avec les tests et la comptabilité) et `raison` (la fin du refus).
 */
export function configChangee(racine, ref, jeu) {
  if (!ref?.config || !jeu.actif) return null;
  // un lot déclaré de config au plan peut changer les configs, à condition de ne rien toucher d'autre ; les autres mesures le jugent toujours
  if (ref.lotConfig) {
    const hors = (ref.touches?.() ?? []).filter(horsConfig([ref.lotConfig], jeu.estConfig));
    return hors.length ? { code: 1, texte: `${hors.join(', ')} : ${TOUCHE_CONFIG}${planLuA([ref.nom])}.` } : null;
  }
  const commits = ref.commits?.() ?? [];
  const changees = jeu.changees().filter((libelle) => !deLotsDeConfig(libelle, commits, ref));
  // jugé sur le diff NET depuis le départ : un fichier hors config qu'un commit de correction a ramené à son état de départ ne compte plus
  const net = diffNet(ref);
  const horsDe = (c) => c.fichiers.filter(horsConfig(lotsCites(c), jeu.estConfig)).filter(net).filter(laisseParSonLot(c, commits, ref));
  const fautifs = commits.filter((c) => estDeConfig(c, ref)).map((c) => ({ c, hors: horsDe(c) })).filter((x) => x.hors.length);
  const hors = fautifs.flatMap((x) => x.hors);
  if (hors.length) return { code: 1, texte: `${[...new Set(hors)].join(', ')} : ${TOUCHE_CONFIG}${planLuA(fautifs.map((x) => x.c.planLu ?? ref.nom))}.` };
  if (!changees.length) return null;
  // sans plan natif au départ aucun lot n'y est config: true (scripts/analyse.mjs ouvre alors sa voie déclarée) : rien à dire du plan
  return { code: 1, texte: `${changees.join(', ')} diffère(nt) de ${ref.nom} : ${jeu.raison}${planNatif(ref.config) ? planLuA([ref.nom]) : ''}.` };
}

/** Les libellés « fichier (nouveau|supprimé|modifié) » des fichiers qui diffèrent du départ (`ref.config`), pour un `jeu` de configChangee. */
export const fichiersDifferents = (racine, ref, fichiers) => differences(fichiers.map((f) => [f, ref.config(f), lireSiPresent(racine, f)]));

/**
 * Le lot de config qui peut faire monter la base, null sinon : sur sa branche, le lot que le plan du départ déclare `config: true` (`ref.lotConfig`) ;
 * sans nom de lot (porte d'un run, porte d'intégration), quand CHAQUE commit depuis le départ, hors ceux qui ne touchent que le plan (`.cadence/`) et ceux
 * dont aucun fichier ne diffère plus du départ (défaits par un retour arrière), ne cite que des lots `config: true` et que rien d'autre que la base
 * (`baseline`) n'est hors commit. Un commit de code dans l'intervalle ferme la voie : la mesure du sommet
 * porterait son code, et la base « exacte » le figerait. Un commit sans fichier listé (une fusion, que `git log --name-only` ne détaille pas, ou un commit vide)
 * la ferme aussi : sa résolution peut porter du code que personne ne voit.
 */
export function lotDeConfigQuiMonte(ref, baseline) {
  if (!ref?.base) return null;
  if (ref.lotConfig) return ref.lotConfig;
  const tous = ref.commits?.() ?? [];
  if (tous.some((c) => !c.fichiers.length)) return null;
  // un commit qui ne cite pas un lot de config ne ferme la voie que s'il laisse une trace dans le diff NET : un commit de code entièrement défait
  // par un retour arrière ne porte plus rien au sommet mesuré
  const net = diffNet(ref);
  const pese = (c) => estDeConfig(c, ref) || c.fichiers.some(net);
  const commits = tous.filter((c) => !c.fichiers.every((f) => f.startsWith('.cadence/'))).filter(pese);
  if (!commits.length || !commits.every((c) => estDeConfig(c, ref))) return null;
  if (!ref.nonCommites || ref.nonCommites().some((f) => f !== baseline)) return null;
  return [...new Set(commits.flatMap(lotsCites))].join(', ');
}

/**
 * Ce que les lots de config d'une plage mêlée (la CI juge une plage poussée, lots de code compris) ont monté dans la base `baseline`. Chaque suite
 * de commits consécutifs de lots `config: true` (hors commits de plan) est un passage : sa hausse, clé par clé, est la base de son dernier commit moins celle
 * d'avant son premier. Rend `{ depart, avant, ecarts }` : la base du départ créditée de ces hausses, les commits d'avant chaque passage (un fichier qui y
 * était « existait » pour la hausse que le passage lui donne), et les clés créditées dont la base n'est pas la mesure EXACTE de l'arbre au sommet du passage
 * (même règle qu'à la porte du lot : la CI la rejoue, `ref.mesureA` mesure l'arbre de ce commit ; une hausse écrite à la main sans code ne passe plus).
 * Sans `ref.mesureA`, ou si la mesure échoue, l'erreur remonte (code 2) : une hausse jamais vérifiée n'est jamais créditée. Null quand rien ne monte ainsi,
 * ou quand la plage n'est pas mêlée (lotDeConfigQuiMonte la juge). Une clé que `libre(cle)` dit libre de monter (L1308) n'est ni créditée ni mesurée.
 */
export function haussesDeConfig(ref, baseline, libre = () => false) {
  if (!ref?.plage || !ref.base || ref.lotConfig || !ref.contenuA || lotDeConfigQuiMonte(ref, baseline)) return null;
  const depart = { ...ref.base };
  const avant = [];
  const ecarts = [];
  for (const passage of passagesDeConfig(ref).filter((p) => p.some((c) => c.fichiers.includes(baseline)))) {
    const a = baseA(ref, `${passage[0].sha}^`, baseline);
    const sommet = passage.at(-1).sha;
    const b = baseA(ref, sommet, baseline);
    const creditees = Object.keys(b).filter((cle) => !libre(cle) && b[cle] > (a[cle] ?? 0));
    for (const cle of creditees) depart[cle] = (depart[cle] ?? 0) + b[cle] - (a[cle] ?? 0);
    avant.push(`${passage[0].sha}^`);
    if (!creditees.length) continue;
    if (!ref.mesureA) throw new Error(`${baseline} : la hausse du lot de config ${lotsDuPassage(passage)} (${sommet.slice(0, 7)}) ne peut pas être comparée à la mesure de son sommet (aucun moyen de mesurer un commit) : elle n'est pas créditée.`);
    const mesure = ref.mesureA(sommet);
    const note = `lot de config ${lotsDuPassage(passage)} (${sommet.slice(0, 7)})`;
    ecarts.push(...ecartsALaMesure(Object.fromEntries(creditees.map((c) => [c, b[c]])), Object.fromEntries(creditees.map((c) => [c, mesure[c]]).filter(([, n]) => n !== undefined))).map((e) => ({ ...e, note })));
  }
  return avant.length ? { depart, avant, ecarts } : null;
}

const lotsDuPassage = (passage) => [...new Set(passage.flatMap(lotsCites))].join(', ');

// la base au commit `commit` ({} si elle n'y est pas ou ne se lit pas)
function baseA(ref, commit, baseline) {
  try { return JSON.parse(ref.contenuA(commit, baseline) ?? '{}'); } catch { return {}; }
}

// les suites de commits consécutifs de lots de config (du plus ancien au plus récent, commits de plan sautés), chacune dans l'ordre
function passagesDeConfig(ref) {
  const passages = [];
  let courant = null;
  for (const c of [...(ref.commits?.() ?? [])].reverse()) {
    if (c.fichiers.every((f) => f.startsWith('.cadence/'))) continue;
    if (!c.sha || !estDeConfig(c, ref)) { courant = null; continue; }
    if (!courant) { courant = []; passages.push(courant); }
    courant.push(c);
  }
  return passages;
}

/** Les clés où la base diffère de la mesure (présente d'un seul côté, ou d'une autre valeur) : vide quand la base EST la mesure, clé par clé. */
export const ecartsALaMesure = (base, mesure) => [...new Set([...Object.keys(base), ...Object.keys(mesure)])].sort()
  .filter((cle) => base[cle] !== mesure[cle]).map((cle) => ({ cle, avant: base[cle] ?? 'absente', apres: mesure[cle] ?? 'absente' }));

/**
 * La mesure de l'arbre du commit `commit` : un worktree jetable détaché sur ce commit, les outils de `racine` (son node_modules, lien symbolique),
 * puis `mesurer` (celle de scripts/qualite.mjs, passée par lireRef). Les outils sont ceux du sommet jugé, pas ceux du commit : une montée d'outil plus loin dans la plage peut faire différer la mesure (docs/qualite.md).
 */
export function mesurerAuCommit(racine, commit, mesurer) {
  const dossier = mkdtempSync(join(tmpdir(), 'qualite-commit-'));
  const arbre = join(dossier, 'arbre');
  const git = (...args) => gitSpawnSync(['-c', 'core.hooksPath=/dev/null', ...args], { cwd: racine, encoding: 'utf8' });
  try {
    const ajout = git('worktree', 'add', '--detach', arbre, commit);
    if (ajout.status !== 0) throw new Error(`Qualité : l'arbre du commit ${commit} ne s'extrait pas (git worktree add) : ${ajout.stderr?.trim() || ajout.error?.message}`);
    if (existsSync(join(racine, 'node_modules'))) symlinkSync(join(racine, 'node_modules'), join(arbre, 'node_modules'), 'dir');
    return mesurer(arbre);
  } finally {
    git('worktree', 'remove', '--force', arbre);
    rmSync(dossier, { recursive: true, force: true });
    git('worktree', 'prune');
  }
}
