// `cadence run --reponse <id> "…" --fond` : --fond se lit où qu'il soit, jamais dans le texte de la réponse, et la reprise se détache
// de la session lanceuse au lieu de vivre et mourir avec elle.
// Ici : la lecture de la commande de reprise et le détachement sous un veilleur, partagé avec un
// lancement --fond (un journal par run, fond-<id>.log).
// JavaScript sans dépendance, comme scripts/attente-fin-run.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { spawn } from 'node:child_process';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { refusReponse, refusTenuSansSession } from './environnement-run.mjs';
import { ecrireEtat } from './cause-du-run.mjs'; // L1137
import { gitSync } from './git-tampon.mjs';
import { lirePieces } from './reponse-revue.mjs';

/** ../.cadence-run à côté de la racine du dépôt qui contient `cwd` : états, verrous et journaux des runs. */
const dossierRuns = (cwd) => join(dirname(gitSync(['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim()), '.cadence-run');

/** `cadence run --reponse <id> "<texte>"` avec ou sans --fond (avant --reponse ou n'importe où après), avec ses --piece (L1307, jamais dans le texte) ;
 * null pour une autre commande de run. */
export function lireReponse(a) {
  if (a[0] !== '--reponse' && !(a[0] === '--fond' && a[1] === '--reponse')) return null;
  const r = a.filter((x) => x !== '--fond');
  const { pieces, reste } = lirePieces(r);
  return { id: reste[1] ?? '', texte: reste.slice(2).join(' '), pieces, fond: r.length < a.length, args: r };
}

/**
 * Relance `cadence run <args>` détaché (nouvelle session, nouveau groupe) sous un veilleur, sortie dans ../.cadence-run/fond-<id>.log ; rend le journal.
 * `mode` : 'wx' pour un lancement (issue #64 : deux runs de la même seconde mêlent leurs lignes dans un journal nommé à l'heure ; le journal porte l'id
 * du run, choisi par le lanceur, et un journal déjà là n'est jamais repris), 'a' pour une reprise (le journal du run, complété).
 */
export function detacher(cwd, args, id, mode) {
  const d = dossierRuns(cwd);
  mkdirSync(d, { recursive: true });
  const journal = join(d, `fond-${id}.log`), fd = openSync(journal, mode);
  // CADENCE_RUN_RELAIS : le run détaché reprend le verrou de ce processus sans attendre qu'il le rende (prendreVerrou de v2/src/verrou.ts)
  const env = { ...process.env, CADENCE_RUN_JOURNAL: journal, CADENCE_RUN_ID: id, CADENCE_RUN_RELAIS: String(process.pid) };
  spawn(process.execPath, [...process.execArgv, process.argv[1], 'run', '--veilleur', ...args], { cwd, detached: true, stdio: ['ignore', fd, fd], env }).unref();
  closeSync(fd);
  return journal;
}

/**
 * L1060 (revue de L1058, 04-12) : les refus de repondreRun (v2/src/run/run.ts), lus ici avant de se détacher, sans verrou ni session ; `{ ligne, code }`
 * du refus, null pour reprendre (code 3 : session ou worktree disparu, L1307). Avant, un run intégré, clos ou refusé au lancement (L1057) répondait « repris en arrière-plan », code 0, et le refus
 * n'allait qu'au journal. Un run rendu environnement-perime à la porte est relu (et remis à niveau, npm ci) ici, au premier plan, par refusReponse :
 * toujours périmé, il est refusé sans « repris ». `e` : l'état du run sur disque.
 */
function refusAvantDetacher(e, rep, fichier, out) {
  if (e.etat === 'integre') return { code: 1, ligne: `cadence run : ${rep.id} est déjà intégré : rien à reprendre, aucune reprise lancée ; une suite : cadence run "<demande>"` };
  if (e.clos) return { code: 1, ligne: `cadence run : ${rep.id} est clos (--clore) le ${e.clos.date.slice(0, 10)} : sa branche est retirée, son travail archivé (cadence run --archives), `
    + 'rien à reprendre, aucune reprise lancée ; une suite : cadence run "<demande>"' };
  try {
    refusReponse(e, { out, texte: rep.texte, pieces: rep.pieces, transcripts: process.env, fond: true, sauver: (x) => { ecrire(fichier, x); return x; } });
    return null;
  } catch (err) { return { code: err.codeSortie ?? 1, ligne: err.message }; }
}

/** Même écriture atomique que sauver (v2/src/run/run.ts) ; faite sous le verrou du run, pris par reprendreAuFond. */
function ecrire(fichier, e) {
  ecrireEtat(e, fichier); // L1137 : comme sauver, la cause suit l'état écrit
}

/**
 * Une reprise --fond : refusée avant de se détacher (code 1, ou 3 si sa session ou son worktree n'existe plus, avec l'état du run) quand le run est inconnu, tenu par un processus vivant (session en
 * cours, attente du quota, lancement), intégré, clos, refusé au lancement ou toujours périmé (L1060) ; sinon elle ne le dirait que dans son journal.
 * « repris en arrière-plan » n'est dit que d'une reprise qui part. Rend le code et la ligne à écrire (erreur si code 1) ;
 * `out` : la sortie de la remise à niveau d'un run périmé (npm ci). `verrou` : le verrou du run, pris (rôle `reprise`) le temps de la relecture
 * (revue du 10-12 : sans lui, un --reponse au premier plan jouait npm ci dans le même worktree pendant celui-ci, et l'état relu avant ce npm ci,
 * réécrit après, effaçait ce que l'autre avait écrit entre-temps). Revue du 11-12 : le verrou n'est plus rendu avant de se détacher (le run détaché
 * ne le reprenait qu'après deux démarrages de node : deux reprises à la suite répondaient toutes deux « repris en arrière-plan », l'une refusée dans
 * le seul journal) ; il est tenu jusqu'à ce que le run détaché l'ait repris à ce processus (CADENCE_RUN_RELAIS), et « repris » n'est dit qu'alors.
 * `prendre` rend le porteur vivant qui le tient, null quand il est pris ; `tenu` : ce processus le tient encore ; `delaiMs` : ce qu'on attend du relais.
 */
function reprendre(cwd, rep, fichier, verrou, out) {
  if (!existsSync(fichier)) return { code: 1, ligne: `cadence run : run inconnu : ${rep.id} (${fichier})` };
  const occupant = verrou.prendre();
  if (occupant) {
    const sansSession = refusTenuSansSession(rep.id, occupant);
    return { code: 1, ligne: sansSession ? `cadence run : ${sansSession} ; aucune reprise lancée` : occupant.role === 'attente'
      ? `cadence run : le processus ${occupant.pid} attend la remise à zéro du quota de ${rep.id} et reprendra seul la session : aucune reprise lancée ; pour reprendre maintenant : kill ${occupant.pid}, puis relance cette commande`
      : `cadence run : une session de ${rep.id} tourne déjà (processus ${occupant.pid}) : aucune reprise lancée ; attends sa fin, ou kill ${occupant.pid}` };
  }
  try {
    const e = JSON.parse(readFileSync(fichier, 'utf8')), refus = refusAvantDetacher(e, rep, fichier, out);
    if (refus) return refus;
    // L'état cite le journal de la reprise (un run lancé au premier plan n'en avait pas) : --liste y lit la cause d'un arrêt, --purger le retire avec le run.
    const journal = join(dossierRuns(cwd), `fond-${rep.id}.log`), lu = JSON.parse(readFileSync(fichier, 'utf8'));
    if (lu.journal !== journal) ecrire(fichier, { ...lu, journal });
    detacher(cwd, rep.args, rep.id, 'a');
    // 3e revue de L1061 : l'attente bloque (jusqu'à delaiMs) ; un Ctrl-C n'y arrête que ce processus, le run détaché reprend quand même : dit avant
    out(`cadence run ${rep.id} : reprise lancée en arrière-plan, attente qu'elle prenne le run (${verrou.delaiMs / 1000} s au plus) ; un Ctrl-C n'arrête que `
      + `cette attente, pas la reprise ; journal : ${journal} ; état : cadence run --liste`);
    if (!passe(verrou)) {
      return { code: 1, ligne: `cadence run : la reprise de ${rep.id} est lancée en arrière-plan mais n'a pas encore pris le run après ${verrou.delaiMs / 1000} s : `
        + `elle démarre peut-être encore, ou n'a pas pu démarrer ; avant de la relancer, lire son journal : ${journal} ; état : cadence run --liste` };
    }
    return { code: 0, ligne: `cadence run ${rep.id} repris en arrière-plan ; journal : ${journal} ; état : cadence run --liste` };
  } finally {
    verrou.rendre(); // seulement s'il est encore à ce processus (le run détaché l'a repris)
  }
}

/** Ce qu'on attend du run détaché pour reprendre le verrou : deux démarrages de node (veilleur, run), larges sous charge. */
const DELAI_RELAIS_MS = 20_000;

/** Attend que le run détaché ait repris le verrou à ce processus ; faux si ce n'est pas fait au bout de `delaiMs`. */
function passe(verrou) {
  const fin = Date.now() + verrou.delaiMs;
  while (verrou.tenu()) {
    if (Date.now() > fin) return false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  return true;
}

/**
 * `cadence run --reponse <id> "…" --fond` (v2/src/run/cli.ts) : la reprise ou son refus, dit sur `io.out` ou `io.err` ; rend le code. `v` : prendreVerrou
 * rendreVerrou et occupantVivant de v2/src/verrou.ts, appliqués au verrou du run (`<run>.verrou`, comme fichierVerrou de run.ts), pris au rôle `reprise`.
 * `delaiMs` (tests) : ce qu'on attend du run détaché pour reprendre le verrou.
 */
export function reprendreAuFond(io, rep, fichier, v, delaiMs = DELAI_RELAIS_MS) {
  const f = fichier.replace(/\.json$/, '.verrou'), tenu = () => v.occupantVivant(f)?.pid === process.pid;
  const r = reprendre(io.cwd, rep, fichier, { prendre: () => v.prendreVerrou(f, 'reprise'), rendre: () => v.rendreVerrou(f), tenu, delaiMs }, io.out);
  (r.code ? io.err : io.out)(r.ligne);
  return r.code;
}

// --- Le verrou du run (`<run>.verrou`, v2/src/verrou.ts), pour ce que v2/src ne porte pas (budget de lignes R29) ---

const lireVerrou = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

/** Remplace le verrou d'un coup (fichier complet puis rename) : un lecteur ne voit jamais un verrou tronqué, qu'il écarterait comme celui d'un mort. */
function remplacerVerrou(f, v) {
  const t = `${f}.${process.pid}.r.tmp`;
  writeFileSync(t, JSON.stringify(v)); renameSync(t, f);
}

/**
 * Change le rôle du verrou s'il est à ce processus. Revue du 11-12 : l'écriture en place tronquait le fichier avant de le réécrire ; une reprise qui le
 * lisait à cet instant (passage de `lancement` à `session`) le tenait pour illisible, l'écartait et lançait une seconde session.
 */
export function roleVerrou(f, role) {
  const v = lireVerrou(f);
  if (v?.pid === process.pid) remplacerVerrou(f, { ...v, role });
}

/**
 * Retire le verrou s'il est à ce processus. 3e revue de L1061 : lu puis supprimé, il effaçait le verrou qu'un run détaché venait de reprendre entre
 * les deux (prendreAuRelais, par rename). Le fichier est maintenant mis de côté d'un rename, qui saisit d'un coup celui qui est en place ; pas le
 * nôtre, il est remis aussitôt. Reste un instant sans verrou entre les deux renames, où un tiers peut poser le sien (alors le sien reste).
 * `apresLecture` (tests) : joué entre la lecture et la mise de côté.
 */
export function rendreVerrou(f, apresLecture) {
  if (lireVerrou(f)?.pid !== process.pid) return;
  apresLecture?.();
  const aside = `${f}.rendu.${process.pid}`;
  try { renameSync(f, aside); } catch { return; }
  if (lireVerrou(aside)?.pid !== process.pid) try { linkSync(aside, f); } catch { /* un tiers a posé le sien entre-temps */ }
  rmSync(aside, { force: true });
}

/**
 * prendreVerrou devant un porteur vivant `p` : quand `p` est la reprise --fond qui a détaché ce processus (rôle `reprise`, son pid dans
 * CADENCE_RUN_RELAIS, posé par detacher), le verrou passe d'elle à lui (`moi`) d'un coup, sans instant libre, et rend null ; sinon rend `p`, qui le garde.
 */
export function prendreAuRelais(f, p, moi, env = process.env) {
  if (p.role !== 'reprise' || !env.CADENCE_RUN_RELAIS || String(p.pid) !== env.CADENCE_RUN_RELAIS) return p;
  remplacerVerrou(f, moi);
  return null;
}

/**
 * `f(p)` joué sous le verrou du run d'état `fichier`, pris au rôle `role` et rendu ensuite ; `p` : le porteur vivant qui le tient déjà (rien n'est
 * pris), null quand il est à ce processus. Revue du 11-12 : --clore lisait le verrou sans le prendre ; une reprise partie juste après ce contrôle
 * voyait son worktree retiré pendant son npm ci. `v` : prendreVerrou et rendreVerrou de v2/src/verrou.ts.
 */
export function sousVerrou(fichier, role, v, f) {
  const verrou = fichier.replace(/\.json$/, '.verrou');
  try {
    return f(v.prendreVerrou(verrou, role));
  } finally {
    v.rendreVerrou(verrou); // seulement s'il est à ce processus
  }
}
