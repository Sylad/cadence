// L787 : une session de cadence run ne change jamais l'état d'une demande du registre (.cadence/demandes/D-<n>.json : livrée, vérifiée, abandonnée) —
// c'est le geste du lead après la livraison (raf demande D-n etat livrée "preuve"). Vécu 3 fois le 19-11 : maritime D-7 et D-3, codex D-2 passées
// « livrée » avant la revue, sans rien en ligne. À l'intégration (v2/src/registre.ts, registreAIntegrer), l'état changé est remis en un commit du run.
// JavaScript sans dépendance, comme scripts/verrou-git-orphelin.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DOSSIER = '.cadence/demandes';
/** Les champs d'état d'une entrée (`raf demande D-n etat …`, src/cli/demande-commands.ts) : la session n'en change aucun. */
const CHAMPS_ETAT = ['etat', 'raison', 'abandon', 'etat_avant_abandon'];

const lireJson = (t) => {
  try {
    const j = JSON.parse(t);
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
};

/** La preuve que la session a écrite avec l'état va en précision datée (rien n'est perdu, le lead la reprend avec l'état) ; la preuve d'avant reste. */
function garderPreuve(apres, vieux, commitee, run) {
  const preuve = typeof vieux.preuve === 'string' ? vieux.preuve : '';
  const ecrite = typeof apres.preuve === 'string' ? apres.preuve : '';
  if (!ecrite || ecrite === preuve) return;
  const neuve = preuve && ecrite.startsWith(preuve) ? ecrite.slice(preuve.length).replace(/^ · /, '') : ecrite;
  const texte = `preuve écrite par la session (cadence run ${run}), état non changé (L787) : ${neuve}`;
  apres.precisions = [...(Array.isArray(apres.precisions) ? apres.precisions : []), { date: new Date().toISOString().slice(0, 10), texte }];
  apres.preuve = vieux.preuve ?? (commitee ? null : '');
}

/** Remet l'état de l'entrée `f` tel qu'il était à `depuis` (une entrée neuve : « ouverte ») ; rend « D-n livrée → ouverte », ou null si l'état n'a pas changé. */
function remettreUne(wt, f, depuis, run) {
  const avant = spawnSync('git', ['show', `${depuis}:${f}`], { cwd: wt, encoding: 'utf8' });
  const apres = lireJson(readFileSync(join(wt, f), 'utf8'));
  const vieux = avant.status === 0 ? lireJson(avant.stdout) : { etat: 'ouverte' };
  if (!apres || !vieux || CHAMPS_ETAT.every((k) => apres[k] === vieux[k])) return null;
  const dit = `${apres.id || f} ${String(apres.etat)} → ${String(vieux.etat)}`;
  for (const k of CHAMPS_ETAT) {
    if (vieux[k] === undefined) delete apres[k];
    else apres[k] = vieux[k];
  }
  garderPreuve(apres, vieux, avant.status === 0, run);
  writeFileSync(join(wt, f), `${JSON.stringify(apres, null, 1)}\n`);
  return dit;
}

/**
 * Avec --registre D-n ou --demande-humaine (`e.registre`), chaque entrée dont la session a changé l'état depuis `depuis` (une entrée neuve : depuis
 * « ouverte ») est remise comme avant, la preuve qu'elle y a ajoutée gardée en précision datée, en un commit du run ; la ligne va au rapport
 * (`e.etats_remis`) et au journal. Sans option, registreTouche refuse déjà tout le registre. Rend null, ou la raison d'un refus (le commit de remise
 * refusé par un hook du dépôt, fichiers remis à HEAD) au format d'une porte rouge.
 */
export function remettreEtats(e, depuis, out) {
  if (!e.registre) return null;
  const changes = execFileSync('git', ['diff', '--name-only', '--diff-filter=AM', depuis, 'HEAD', '--', DOSSIER], { cwd: e.worktree, encoding: 'utf8' })
    .trim().split('\n').filter((f) => /\/D-\d+\.json$/.test(f));
  const remises = changes.flatMap((f) => {
    const dit = remettreUne(e.worktree, f, depuis, e.id);
    return dit ? [{ f, dit }] : [];
  });
  if (!remises.length) return null;
  const dits = remises.map((r) => r.dit).join(', '), fichiers = remises.map((r) => r.f);
  const message = `chore${e.lot ? `(${e.lot})` : ''}: remet l'état de ${remises.map((r) => r.dit.split(' ')[0]).join(', ')} au registre des demandes `
    + `(cadence run ${e.id})\n\nL787 : une session ne change pas l'état d'une demande ; le lead la passe à « livrée » après la livraison.`;
  const add = spawnSync('git', ['add', '--', ...fichiers], { cwd: e.worktree, encoding: 'utf8' });
  const commit = add.status === 0 ? spawnSync('git', ['commit', '-q', '-m', message], { cwd: e.worktree, encoding: 'utf8' }) : add;
  if (commit.status !== 0) {
    spawnSync('git', ['checkout', 'HEAD', '--', ...fichiers], { cwd: e.worktree });
    return `état changé au registre des demandes : ${dits} ; une session ne change pas l'état d'une demande, c'est le geste du lead après la livraison `
      + `(L787). cadence run n'a pas pu le remettre (git commit : ${`${commit.stdout}${commit.stderr}`.trim().slice(-2000)}) : remets l'état d'avant, `
      + 'la preuve en précision datée, et commite';
  }
  const ligne = `état remis au registre des demandes : ${dits} — la session l'avait changé ; c'est le geste du lead après la livraison `
    + '(raf demande D-n etat livrée "preuve", L787)';
  e.etats_remis = [...(e.etats_remis ?? []), ligne];
  out(ligne);
  return null;
}
