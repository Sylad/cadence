// Rejeu seul des tests rouges de la porte d'un `cadence run`, avant toute correction. D'après l'étude
// docs/etudes/2026-11-25-temps-lot-prod-et-tests.md (§5 P3), 22 des 54 corrections « porte rouge » venaient de tests sensibles à la charge de la
// machine. Chaque test rouge est rejoué SEUL (la même commande, filtrée sur ce test) ; vert seul, il est « sensible à la charge » et ne coûte aucune passe.
// La façon de filtrer se déclare (porte.testReplay, le replay d'une partie : {files}, comme les vagues) ou se déduit du lanceur
// (vitest, jest, pytest, dotnet test, directement ou par un script npm) ; sinon rien n'est rejoué et la porte le dit.
// JavaScript sans dépendance, comme scripts/etapes-porte.mjs : v2 l'importe hors de son rootDir.
import { jouerSousPlafond, lignePlafondAtteint } from './plafond-memoire.mjs'; // le rejeu sous le plafond de la porte
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandeDePartie, lirePorteTest } from './etapes-porte.mjs';
import { lirePorteJouee } from './porte-rapide.mjs';
import { coeursPosesOuLus, workersSelonCharge } from './workers-charge.mjs';
import {
  envSansAgent, failedTests, hasUnnamedFailure, isComposedGate, jestTestFiles, NO_TEST_RAN, nodeTestFiles, nodeTestRan, replayFile, replayRanFile, shellArg, stripAnsi,
} from './rouges-porte.mjs';

/** Au-delà de ce nombre de rouges dans une commande, rien n'est rejoué : la charge fait rougir quelques tests, pas une suite entière. */
export const REJEUX_MAX = 10;
/** Délai d'un rejeu seul (le test seul, pas la suite). */
export const REJEU_MS = 5 * 60_000;

const LANCEURS = [['vitest', /\bvitest\b/], ['jest', /\bjest\b/], ['pytest', /\bpy\.?test\b/], ['dotnet', /\bdotnet\s+test\b/]];
const SCRIPT_NPM = /^npm\s+(?:t|test|run(?:-script)?\s+(\S+))(\s.*)?$/;

/** Le conseil pour une porte composée (&&, ||, sous-shell), où porte.testReplay est refusé à la lecture de cadence.yaml (L1027). */
const EN_PARTIES = 'déclarer porte.test en parties, une par lanceur : [{ dir, run, replay }], replay avec {files} (porte.testReplay y est refusé)';

/** Une commande qui enchaîne plusieurs commandes (&&, ||, ;, tube, sous-shell) : rejouer un de ses tests ne dirait rien du reste. */
const composee = (c) => isComposedGate(c) || c.includes(';') || c.includes('|');

const echapperRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Le lanceur d'une commande seule, ou celui du script npm qu'elle lance (`npm test`, `npm run x`, lu dans le package.json de `dossier`). */
function lanceur(commande, dossier) {
  const direct = LANCEURS.find(([, re]) => re.test(commande));
  if (direct) return { nom: direct[0], args: (a) => `${commande} ${a}` };
  const npm = SCRIPT_NPM.exec(commande.trim());
  if (!npm || !existsSync(join(dossier, 'package.json'))) return null;
  let scripts;
  try { scripts = JSON.parse(readFileSync(join(dossier, 'package.json'), 'utf8')).scripts ?? {}; } catch { return null; }
  const script = scripts[npm[1] ?? 'test'];
  if (typeof script !== 'string' || composee(script)) return null;
  const vise = LANCEURS.find(([, re]) => re.test(script));
  if (!vise) return null;
  return { nom: vise[0], args: (a) => `${commande}${/\s--(\s|$)/.test(commande) ? '' : ' --'} ${a}` };
}

/** Le dernier segment d'un nom de test (« fichier > suite > cas », « Suite › cas ») : ce que `-t` de vitest et de jest retrouve dans le nom complet. */
const feuille = (nom) => nom.split(/ > | › /).pop().trim();

/** Ce que la porte déduite rejoue pour un rouge : le fichier, et le filtre sur le test quand le nom le désigne dans le fichier. */
function cibleDeduite(nom, sortie, lance) {
  if (lance.nom === 'dotnet') {
    const sansParam = nom.includes('(') ? nom.slice(0, nom.indexOf('(')) : nom;
    return { fichier: null, commande: lance.args(`--filter ${shellArg(`FullyQualifiedName${sansParam === nom ? '=' : '~'}${sansParam}`)}`) };
  }
  if (lance.nom === 'pytest') {
    const fichier = replayFile(nom);
    return fichier ? { fichier, commande: lance.args(shellArg(nom.includes('::') ? nom : fichier)) } : null;
  }
  const fichier = lance.nom === 'jest' ? jestTestFiles(sortie).get(nom) ?? replayFile(nom) : replayFile(nom);
  if (!fichier) return null;
  // Vitest rejoue le fichier ENTIER, jamais `-t` : un rouge qui dépend d'un test précédent du même fichier (cache, singleton, mock non
  // restauré) passerait vert seul. Jest garde `-t` : sa ligne « FAIL fichier » est aussi un rouge nommé, qui rejoue le fichier entier.
  const seul = lance.nom === 'vitest' || nom === fichier || nom.endsWith(` ${fichier}`); // « FAIL fichier » : le fichier entier est rouge
  // `filtre` : la preuve exige un test réussi ; vitest aussi sur un fichier entier (un fichier dont tout est sauté sort en 0 et s'affiche)
  return { fichier, commande: lance.args(`${shellArg(fichier)}${seul ? '' : ` -t ${shellArg(echapperRegex(feuille(nom)))}`}`), filtre: !seul || lance.nom === 'vitest' };
}

/** Ce que le replay déclaré ({files}) rejoue pour un rouge : son fichier, lu comme les vagues (node --test, puis le nom, puis jest). */
function cibleDeclaree(nom, sortie, gabarit) {
  const titreNode = nodeTestFiles(sortie).get(nom);
  const fichier = titreNode ?? replayFile(nom) ?? jestTestFiles(sortie).get(nom) ?? null;
  return fichier ? { fichier, commande: gabarit.replaceAll('{files}', () => shellArg(fichier)), titreNode: !!titreNode } : null;
}

/**
 * Comment rejouer seul un rouge de la commande de test `run` (jouée dans `dossier`) : `declare` (testReplay, replay d'une partie, avec {files}) d'abord, sinon
 * la déduction du lanceur. `{ forme, cible(nom, sortie) }`, ou `{ raison }` quand rien ne peut être rejoué. `partie` : la commande est jouée depuis ce dossier.
 */
export function rejeuDeLaCommande(run, declare, dossier, partie) {
  const dans = (c) => (partie ? commandeDePartie(partie, c) : c);
  if (declare) {
    // Même règle que la lecture de cadence.yaml (checkTestReplay, verify --gate) : seule une porte composée au sens d'isComposedGate refuse testReplay ;
    // un `;` ou un tube, acceptés à la lecture, ne rendent pas la clé muette à la porte du run (L1027).
    if (!partie && isComposedGate(run)) return { raison: `porte.test est une commande composée : testReplay ne vaut que pour un lanceur unique (L354) ; ${EN_PARTIES}` };
    return { forme: `${declare} (déclaré)`, cible: (nom, sortie) => { const c = cibleDeclaree(nom, sortie, declare); return c && { ...c, commande: dans(c.commande) }; } };
  }
  // La clé conseillée est celle que la lecture accepte : le replay de la partie en mode parties (testReplay y est refusé, checkTestReplay), testReplay sinon.
  const aDeclarer = partie ? `déclarer le replay de la partie « ${partie.dir} » avec {files}` : 'déclarer porte.testReplay avec {files}';
  if (composee(run)) return { raison: `« ${run} » enchaîne plusieurs commandes : ${partie || !isComposedGate(run) ? aDeclarer : EN_PARTIES}` };
  const lance = lanceur(run, dossier);
  if (!lance) return { raison: `« ${run} » : lanceur non reconnu (vitest, jest, pytest, dotnet test, ou un script npm qui en lance un) ; ${aDeclarer}` };
  return { forme: `${lance.nom}, déduit de « ${run} »`, cible: (nom, sortie) => { const c = cibleDeduite(nom, sortie, lance); return c && { ...c, commande: dans(c.commande), filtre: c.filtre ?? true }; } };
}

/**
 * Le rejeu de chaque commande de test de la porte (clé `orchestrate` de cadence.yaml, au commit du run) : une Map de la commande jouée par la porte
 * (scripts/etapes-porte.mjs) vers son rejeu. Vide sans `porte.test` lisible.
 */
export function rejeuxDesTests(orchestrate, racine) {
  const o = orchestrate ?? {}, t = lirePorteTest(o.test), rejeux = new Map();
  if (t.refus) return rejeux;
  if (!Array.isArray(t.porte)) rejeux.set(t.porte, rejeuDeLaCommande(t.porte, typeof o.testReplay === 'string' ? o.testReplay.trim() : undefined, racine));
  else for (const p of t.porte) rejeux.set(commandeDePartie(p), rejeuDeLaCommande(p.run, p.replay, join(racine, p.dir), p));
  return rejeux;
}

/**
 * Le rejeu d'une commande jouée par la porte (`rejeux` : rejeuxDesTests). La porte rapide (run.fastGate) joue `porte-rapide.mjs --jouer
 * <liée> --sinon <suite>` ; ses rouges se rejouent seuls par le rejeu de la suite qu'elle remplace — porte.test, ou la partie dont le dossier est celui
 * de la commande liée (« cd <dir> && … ») — comme ceux de la porte complète. undefined : commande inconnue de la porte.
 */
export function rejeuDeCommandeJouee(rejeux, commande) {
  if (rejeux.has(commande)) return rejeux.get(commande);
  const rapide = lirePorteJouee(commande);
  if (!rapide) return undefined;
  const suite = [...rejeux.keys()], dans = /^cd \S+ && /.exec(rapide.liee)?.[0];
  if (suite.length === 1 && suite[0] === rapide.complete) return rejeux.get(suite[0]);
  const partie = dans && suite.length > 1 && suite.join(' && ') === rapide.complete ? suite.find((c) => c.startsWith(dans)) : undefined;
  if (partie) return rejeux.get(partie);
  return { raison: `porte rapide (run.fastGate) : sa suite (« ${rapide.complete} ») ne désigne pas une commande de test de la porte dont rejouer les rouges seuls` };
}

/** Le nombre écrit juste avant `mot` dans la ligne `t` (« 1 passed »), ou juste après (« Passed: 1 ») ; null sans nombre. */
function nombre(t, mot, apres = false) {
  const i = t.indexOf(mot);
  if (i < 0) return null;
  const mots = (apres ? t.slice(i + mot.length) : t.slice(0, i)).replaceAll(',', ' ').split(' ').filter(Boolean);
  const n = apres ? mots[0] : mots.at(-1);
  return /^\d+$/.test(n ?? '') ? Number(n) : null;
}

/** Le nombre de tests réussis que la ligne de fin du lanceur annonce (vitest, jest, pytest, dotnet, node --test) ; 0 sans ligne lisible. */
export function testsReussis(sortie) {
  let n = 0;
  for (const l of stripAnsi(sortie).split('\n')) {
    const t = l.trim();
    // vitest « Tests  1 passed | 3 skipped (4) », jest « Tests:       1 passed, 1 total », pytest « ==== 1 passed, 3 deselected in 0.1s ==== » et -q « 1 passed in 0.1s »
    const m = t.startsWith('Tests') || t.startsWith('=') || /^\d+ passed/.test(t) ? nombre(t, ' passed')
      : t.startsWith('Passed!') || t.startsWith('Failed!') ? nombre(t, 'Passed:', true) // dotnet « Passed!  - Failed: 0, Passed: 1, … »
        : t.startsWith('# pass ') ? nombre(t, '# pass', true) : null; // node --test
    n = Math.max(n, m ?? 0);
  }
  return n;
}

/** dotnet test : « Failed Espace.Classe.Methode [12 ms] » (le lanceur ne dit pas le fichier ; le nom complet suffit à filtrer). */
export function rougesDotnet(sortie) {
  const noms = new Set();
  for (const l of stripAnsi(sortie).split('\n')) {
    const [mot, nom, duree] = l.trim().split(' ');
    if (mot === 'Failed' && nom && duree?.startsWith('[')) noms.add(nom);
  }
  return [...noms].sort();
}

/**
 * Le rejeu a-t-il prouvé le test vert ? Code 0, au moins un test joué, et : un titre node --test, sa ligne « ok » ; un fichier, son nom sur une ligne du
 * lanceur (hors écho de npm) ; un filtre sur le test ou un fichier vitest, au moins un test RÉUSSI (vitest -t sans correspondance, ou un fichier tout sauté, sort en 0).
 */
function prouveVert(r, nom, c) {
  const sortie = stripAnsi(r.sortie); // un lanceur coloré (CI=true force la couleur de vitest) se lit comme sans couleur
  if (r.code !== 0 || NO_TEST_RAN.test(sortie)) return false;
  if (c.titreNode) return nodeTestRan(sortie, nom);
  if (c.filtre && testsReussis(sortie) < 1) return false;
  return c.fichier ? replayRanFile(sortie, c.fichier) : true;
}

/** `CADENCE_TEST_WORKERS` du rejeu, comme la porte locale : celui de l'environnement s'il est un entier positif, sinon la part de la machine
 * (cœurs ÷ CADENCE_MAX_SESSIONS, 2 par défaut) ramenée aux cœurs que la charge laisse libres — le calcul de scripts/workers-charge.mjs ; un
 * testReplay qui écrit `--maxWorkers=$CADENCE_TEST_WORKERS` (celui de cadence) ne sort pas en erreur dans un run. Sans les variables d'agent
 * (`envSansAgent`, L1002) : sous le reporter « agent » de vitest ≥ 4.1, un fichier rejoué vert ne serait pas nommé, le vert jamais prouvé. */
export function envRejeu(env, coeurs, charge, coeursMachine) {
  const w = workersSelonCharge({ env, ...coeursPosesOuLus({ coeurs, charge, coeursMachine }) }); // L1213 : sous un quota, la charge se compare à la machine
  return { ...envSansAgent(env), CADENCE_TEST_WORKERS: String(w.workers) };
}

/** Les workers du rejeu d'un fichier en cours lors d'une erreur de l'appel interne de vitest (L1024) : un seul, la charge qui l'a fait expirer en moins. */
export const WORKERS_REDUITS = 1;

/** L'appel interne (RPC) de vitest entre un worker et le processus principal qui expire sous la charge : « [birpc] timeout on calling "onTaskUpdate" »
 * (vitest 4), « [vitest-worker]: Timeout calling "onTaskUpdate" » (vitest 3). Le message, pas un test : vitest ne le rattache à aucun. */
const RPC_EXPIRE = /\[birpc\] timeout on calling "(\w+)"|\[vitest-worker\]: Timeout calling "(\w+)"/;
/** La bannière d'une erreur non gérée dans la section « Unhandled Errors » de vitest (une par erreur ; pas celle de la section, au pluriel). */
const BANNIERE = /^\s*⎯+\s+(?:Unhandled Error|Unhandled Rejection|Uncaught Exception)\s+⎯+\s*$/;
const SECTION = /^\s*⎯+\s+Unhandled Errors\s+⎯+\s*$/;
const TRAIT = /^\s*⎯+\s*$/;
const ORIGINE = /This error originated in "([^"]+)" test file/;
const COMPTE = /Vitest caught (\d+) unhandled errors?/;

/** La section « Unhandled Errors » de vitest, de sa bannière au trait qui la ferme : ses erreurs (`blocs`, une par bannière) et le reste de la sortie. */
function sectionErreurs(lignes) {
  const blocs = [], reste = [];
  let dans = false;
  for (const l of lignes) {
    if (SECTION.test(l)) dans = true;
    else if (dans && TRAIT.test(l)) dans = false;
    else if (!dans) reste.push(l);
    else if (BANNIERE.test(l)) blocs.push([]);
    else blocs.at(-1)?.push(l);
  }
  return { blocs, reste: reste.join('\n') };
}

/** Une erreur de la section : l'appel interne expiré et le fichier en cours (`{ appel, fichier }`), ou null pour toute autre erreur ou sans fichier. */
function erreurRpc(bloc) {
  const t = bloc.join('\n'), rpc = RPC_EXPIRE.exec(t), fichier = ORIGINE.exec(t)?.[1];
  return rpc && fichier ? { appel: `Timeout calling "${rpc[1] ?? rpc[2]}"`, fichier } : null;
}

/**
 * Les fichiers en cours lors d'erreurs vitest non rattachées à un test, quand TOUTES sont un appel interne expiré (RPC_EXPIRE, L1024) : `{ fichiers, appel }`
 * (sans doublon, dans l'ordre ; `appel` : celui de la première, « Timeout calling "onTaskUpdate" »), ou null. Null aussi quand une erreur ne nomme pas
 * le fichier en cours (« This error originated in ») ou qu'un autre échec sans nom reste (fichier qui ne se charge pas, seuil de couverture) : rien à rejouer.
 * `sortie` : sans couleur.
 */
export function fichiersEnCoursRpc(sortie) {
  const n = Number(COMPTE.exec(sortie)?.[1] ?? 0), { blocs, reste } = sectionErreurs(sortie.split('\n'));
  const erreurs = blocs.map(erreurRpc);
  if (!n || erreurs.length !== n || erreurs.some((e) => !e) || hasUnnamedFailure(reste)) return null;
  return { fichiers: [...new Set(erreurs.map((e) => e.fichier))], appel: erreurs[0].appel };
}

/**
 * Joue une commande de rejeu dans `cwd` ; son code, sa sortie et sa durée. Sous le plafond mémoire `memoire` (run.memoryMax du run),
 * dans un scope systemd comme la commande de la porte (un mutant grossit souvent au rejeu) ; tué au plafond : `plafond: true`, la sortie le dit.
 * `o` : la sonde et la lecture du scope, pour les tests.
 */
export function jouerRejeu(commande, cwd, memoire = null, o = {}) {
  const env = { ...envRejeu(process.env), ...(o.workers ? { CADENCE_TEST_WORKERS: String(o.workers) } : {}) }; // `o.workers` : rejeu à workers réduits (L1024)
  const debut = Date.now(), { r, plafond } = jouerSousPlafond(memoire, commande, { cwd, env, encoding: 'utf8', timeout: REJEU_MS, maxBuffer: 64 << 20 }, o);
  const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}${plafond ? `\n${lignePlafondAtteint('le rejeu', memoire)}` : ''}`;
  return { code: plafond ? r.status || 137 : r.error ? r.status || 1 : r.status ?? 1, sortie, ms: Date.now() - debut, ...(plafond ? { plafond: true } : {}) }; // tué au plafond : jamais un code 0, même si le shell a survécu ; au délai (`error`) non plus (L1345)
}

/**
 * Rejoue SEUL chaque test rouge de `sortie` (la sortie entière d'une commande de test rouge de la porte), par `rejeu` (rejeuDeLaCommande) et `jouer`.
 * Rend `{ sensibles: [{ test, ms }], rouges: [noms encore rouges], raison? }` : `raison` dit pourquoi rien n'a été rejoué (la commande reste rouge) ; une sortie
 * sans test rouge nommé rend deux listes vides, sans raison : la commande reste rouge (seul un rouge nommé et vert seul l'excuse).
 * Un échec que la sortie ne rattache à aucun test (erreur non gérée, fichier qui ne se charge pas, seuil de couverture) n'est jamais rejoué, sauf
 * l'appel interne de vitest expiré sous la charge (L1024, `fichiersEnCoursRpc`) : chaque fichier en cours lors de l'erreur est rejoué une fois, entier,
 * à workers réduits (`jouer(commande, { workers: WORKERS_REDUITS })`) ; vert, il est sensible (`erreur` : l'appel expiré), sinon il reste rouge.
 * Une sortie colorée (codes ANSI) donne les mêmes rouges qu'une sortie sans couleur.
 */
export function rejouerRouges(sortieBrute, rejeu, jouer) {
  // Les codes de couleur retirés une fois, ici, pour tout ce qui lit la sortie (noms, fichiers jest, titres node --test, échec sans nom)
  const sortie = stripAnsi(sortieBrute);
  const noms = [...new Set([...failedTests(sortie), ...rougesDotnet(sortie)])];
  const sansNom = hasUnnamedFailure(sortie), rpc = sansNom ? fichiersEnCoursRpc(sortie) : null;
  const tous = [...(rpc?.fichiers ?? []), ...noms];
  const sans = (raison) => ({ sensibles: [], rouges: tous, raison });
  if (sansNom && !rpc) return sans('un échec que la sortie ne rattache à aucun test (erreur non gérée, fichier qui ne se charge pas, seuil de couverture)');
  if (!tous.length) return { sensibles: [], rouges: [] }; // aucun test nommé (build, commande introuvable) : rien à rejouer, rien à dire
  if (!rejeu) return sans('commande de test inconnue de la porte');
  if (rejeu.raison) return sans(rejeu.raison);
  if (tous.length > REJEUX_MAX) return sans(`${tous.length} tests rouges, plus de ${REJEUX_MAX} : ce n'est pas la charge`);
  return rejouerCibles(tous, rpc, rejeu, sortie, jouer);
}

/** Le rejeu de chaque nom (`rejouerRouges`) : un fichier en cours d'une erreur RPC (`rpc`) à workers réduits, noté avec l'appel expiré (L1024). */
function rejouerCibles(tous, rpc, rejeu, sortie, jouer) {
  const sensibles = [], rouges = [], joues = new Map(); // une même commande (plusieurs rouges d'un fichier rejoué entier) n'est jouée qu'une fois
  for (const nom of tous) {
    const erreur = rpc?.fichiers.includes(nom) ? { erreur: rpc.appel } : {}, c = rejeu.cible(nom, sortie);
    if (c && !joues.has(c.commande)) joues.set(c.commande, erreur.erreur ? jouer(c.commande, { workers: WORKERS_REDUITS }) : jouer(c.commande));
    const r = c ? joues.get(c.commande) : null;
    if (r && prouveVert(r, nom, c)) sensibles.push({ test: nom, ms: r.ms, ...erreur });
    else rouges.push(nom);
  }
  return { sensibles, rouges };
}
