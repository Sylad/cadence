// `cadence run --reponse <id> "…" --fond` : --fond se lit où qu'il soit, jamais dans le texte de la réponse, et la reprise se détache
// de la session lanceuse au lieu de vivre et mourir avec elle.
// Ici : la lecture de la commande de reprise et le détachement sous un veilleur, partagé avec un
// lancement --fond (un journal par run, fond-<id>.log).
// JavaScript sans dépendance, comme scripts/attente-fin-run.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { refusReponse } from './environnement-run.mjs';

/** ../.cadence-run à côté de la racine du dépôt qui contient `cwd` : états, verrous et journaux des runs. */
const dossierRuns = (cwd) => join(dirname(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim()), '.cadence-run');

/** `cadence run --reponse <id> "<texte>"` avec ou sans --fond (avant --reponse ou n'importe où après) ; null pour une autre commande de run. */
export function lireReponse(a) {
  if (a[0] !== '--reponse' && !(a[0] === '--fond' && a[1] === '--reponse')) return null;
  const r = a.filter((x) => x !== '--fond');
  return { id: r[1] ?? '', texte: r.slice(2).join(' '), fond: r.length < a.length, args: r };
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
  const env = { ...process.env, CADENCE_RUN_JOURNAL: journal, CADENCE_RUN_ID: id };
  spawn(process.execPath, [...process.execArgv, process.argv[1], 'run', '--veilleur', ...args], { cwd, detached: true, stdio: ['ignore', fd, fd], env }).unref();
  closeSync(fd);
  return journal;
}

/**
 * L1060 (revue de L1058, 04-12) : les refus de repondreRun (v2/src/run/run.ts), lus ici avant de se détacher, sans verrou ni session ; un détail qui
 * refuse, null pour reprendre. Avant, un run intégré, clos ou refusé au lancement (L1057) répondait « repris en arrière-plan », code 0, et le refus
 * n'allait qu'au journal. Un run rendu environnement-perime à la porte est relu (et remis à niveau, npm ci) ici, au premier plan, par refusReponse :
 * toujours périmé, il est refusé sans « repris ». `e` : l'état du run sur disque.
 */
function refusAvantDetacher(e, rep, fichier, out) {
  if (e.etat === 'integre') return `cadence run : ${rep.id} est déjà intégré : rien à reprendre, aucune reprise lancée ; une suite : cadence run "<demande>"`;
  if (e.clos) return `cadence run : ${rep.id} est clos (--clore) le ${e.clos.date.slice(0, 10)} : sa branche est retirée, son travail archivé (cadence run --archives), `
    + 'rien à reprendre, aucune reprise lancée ; une suite : cadence run "<demande>"';
  try {
    refusReponse(e, { out, texte: rep.texte, fond: true, sauver: (x) => { ecrire(fichier, x); return x; } });
    return null;
  } catch (err) { return err.message; }
}

/** Même écriture atomique que sauver (v2/src/run/run.ts) ; aucun processus ne tient le run quand elle a lieu. */
function ecrire(fichier, e) {
  const t = `${fichier}.${process.pid}.tmp`;
  writeFileSync(t, JSON.stringify(e, null, 1)); renameSync(t, fichier);
}

/**
 * Une reprise --fond : refusée avant de se détacher (code 1, avec l'état du run) quand le run est inconnu, tenu par un processus vivant (`occupant` :
 * session en cours, ou attente du quota), intégré, clos, refusé au lancement ou toujours périmé (L1060) ; sinon elle ne le dirait que dans son journal.
 * « repris en arrière-plan » n'est dit que d'une reprise qui part. Rend le code et la ligne à écrire (erreur si code 1) ;
 * `out` : la sortie de la remise à niveau d'un run périmé (npm ci).
 */
export function reprendreAuFond(cwd, rep, fichier, occupant, out) {
  if (!existsSync(fichier)) return { code: 1, ligne: `cadence run : run inconnu : ${rep.id} (${fichier})` };
  if (occupant) {
    return { code: 1, ligne: occupant.role === 'attente'
      ? `cadence run : le processus ${occupant.pid} attend la remise à zéro du quota de ${rep.id} et reprendra seul la session : aucune reprise lancée ; pour reprendre maintenant : kill ${occupant.pid}, puis relance cette commande`
      : `cadence run : une session de ${rep.id} tourne déjà (processus ${occupant.pid}) : aucune reprise lancée ; attends sa fin, ou kill ${occupant.pid}` };
  }
  const e = JSON.parse(readFileSync(fichier, 'utf8')), refus = refusAvantDetacher(e, rep, fichier, out);
  if (refus) return { code: 1, ligne: refus };
  // L'état cite le journal de la reprise (un run lancé au premier plan n'en avait pas) : --liste y lit la cause d'un arrêt, --purger le retire avec le run.
  const journal = join(dossierRuns(cwd), `fond-${rep.id}.log`), lu = JSON.parse(readFileSync(fichier, 'utf8'));
  if (lu.journal !== journal) ecrire(fichier, { ...lu, journal });
  detacher(cwd, rep.args, rep.id, 'a');
  return { code: 0, ligne: `cadence run ${rep.id} repris en arrière-plan ; journal : ${journal} ; état : cadence run --liste` };
}
