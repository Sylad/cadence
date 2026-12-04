// L1058 (retour du compte pro du 03-12) : `cadence run --reponse <id> "…" --fond` restait au premier plan. La branche --reponse rendait avant de lire
// --fond, qui finissait collé au texte de la réponse, et la reprise vivait et mourait avec la session lanceuse ; `--fond --reponse …` était refusé.
// Ici : la lecture de la commande de reprise (--fond où qu'il soit, jamais dans le texte) et le détachement sous un veilleur (L711), partagé avec un
// lancement --fond (L709, L773 : un journal par run, fond-<id>.log).
// JavaScript sans dépendance, comme scripts/attente-fin-run.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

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
 * `mode` : 'wx' pour un lancement (L773, issue #64 : deux runs de la même seconde mêlaient leurs lignes dans fond-<heure>.log ; le journal porte l'id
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
 * Une reprise --fond : refusée avant de se détacher (code 1) quand le run est inconnu ou tenu par un processus vivant (`pid` : session en cours, attente
 * du quota), sinon elle ne le dirait que dans son journal ; les autres refus (intégré, clos) y vont. Rend le code et la ligne à écrire (erreur si code 1).
 */
export function reprendreAuFond(cwd, rep, fichier, pid) {
  if (!existsSync(fichier)) return { code: 1, ligne: `cadence run : run inconnu : ${rep.id} (${fichier})` };
  if (pid) return { code: 1, ligne: `cadence run : le processus ${pid} tient déjà ${rep.id} (session en cours ou attente du quota) : attends sa fin, ou kill ${pid}` };
  // L'état cite le journal de la reprise (un run lancé au premier plan n'en avait pas) : --liste y lit la cause d'un arrêt, --purger le retire avec le run.
  // Écrit avant le détachement, aucun processus ne tient le run ; même écriture atomique que sauver (v2/src/run/run.ts).
  const journal = join(dossierRuns(cwd), `fond-${rep.id}.log`), e = JSON.parse(readFileSync(fichier, 'utf8')), t = `${fichier}.${process.pid}.tmp`;
  if (e.journal !== journal) { writeFileSync(t, JSON.stringify({ ...e, journal }, null, 1)); renameSync(t, fichier); }
  detacher(cwd, rep.args, rep.id, 'a');
  return { code: 0, ligne: `cadence run ${rep.id} repris en arrière-plan ; journal : ${journal} ; état : cadence run --liste` };
}
