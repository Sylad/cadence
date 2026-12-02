// L787 : une session de cadence run ne change jamais l'état d'une demande du registre (.cadence/demandes/D-<n>.json : livrée, vérifiée, abandonnée) —
// c'est le geste du lead après la livraison (raf demande D-n etat livrée "preuve"). Vécu 3 fois le 19-11 : maritime D-7 et D-3, codex D-2 passées
// « livrée » avant la revue, sans rien en ligne. À l'intégration (v2/src/registre.ts, registreAIntegrer), l'état changé est remis en un commit du run.
// JavaScript sans dépendance, comme scripts/verrou-git-orphelin.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DOSSIER = '.cadence/demandes';
/** Les champs d'état d'une entrée (`raf demande D-n etat …`, src/cli/demande-commands.ts) et sa preuve : la session n'en change aucun (revue L787, M1 :
 *  une demande livrée repassée « ouverte », preuve vidée ou réécrite, revient avec son état et sa preuve d'avant). */
const CHAMPS_ETAT = ['etat', 'raison', 'abandon', 'etat_avant_abandon', 'preuve'];

const lireJson = (t) => {
  try {
    const j = JSON.parse(t);
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
};
const precision = (apres, texte) => {
  apres.precisions = [...(Array.isArray(apres.precisions) ? apres.precisions : []), { date: new Date().toISOString().slice(0, 10), texte }];
};

/** La preuve que la session a écrite va en précision datée (rien n'est perdu, le lead la reprend avec l'état) ; la preuve d'avant est remise avec l'état. */
function garderPreuve(apres, vieux, run) {
  const preuve = typeof vieux.preuve === 'string' ? vieux.preuve : '';
  const ecrite = typeof apres.preuve === 'string' ? apres.preuve : '';
  if (!ecrite || ecrite === preuve) return;
  const neuve = preuve && ecrite.startsWith(preuve) ? ecrite.slice(preuve.length).replace(/^ · /, '') : ecrite;
  if (neuve) precision(apres, `preuve écrite par la session (cadence run ${run}), état non changé (L787) : ${neuve}`);
}

/** Revue L787 (m1) : le texte d'origine ne se réécrit jamais ; celui de la session va en précision datée, l'origine est remise. */
function garderTexte(apres, vieux, run) {
  if (typeof vieux.texte !== 'string' || apres.texte === vieux.texte) return false;
  if (typeof apres.texte === 'string' && apres.texte) precision(apres, `texte réécrit par la session (cadence run ${run}), texte d'origine remis (L787) : ${apres.texte}`);
  apres.texte = vieux.texte;
  return true;
}

/**
 * Remet l'entrée `f` telle qu'elle était à `depuis` : état, preuve et texte d'origine ; supprimée ou illisible, la version de `depuis` (revue L787, m2 et
 * m3). Une entrée neuve se compare à l'entrée du run (« ouverte », preuve vide, le texte de la demande si `runs` porte ce run). Rend « D-n livrée →
 * ouverte » (« preuve remise », « texte d'origine remis », « supprimée → restaurée », « illisible → version de base remise »), ou null si rien n'est à remettre.
 */
function remettreUne(wt, f, statut, depuis, e) {
  const avant = spawnSync('git', ['show', `${depuis}:${f}`], { cwd: wt, encoding: 'utf8' });
  const id = f.replace(/^.*\/(D-\d+)\.json$/, '$1');
  const apres = statut === 'D' ? null : lireJson(readFileSync(join(wt, f), 'utf8'));
  if (!apres) return avant.status === 0 ? restaurer(wt, f, avant.stdout, statut === 'D' ? `${id} supprimée → restaurée` : `${id} illisible → version de base remise`) : null;
  const vieux = avant.status === 0 ? lireJson(avant.stdout) : entreeDuRun(apres, e);
  const dits = vieux ? [...remettreEtat(apres, vieux, e.id), ...(garderTexte(apres, vieux, e.id) ? ['texte d\'origine remis'] : [])] : [];
  if (!dits.length) return null;
  writeFileSync(join(wt, f), `${JSON.stringify(apres, null, 1)}\n`);
  return `${apres.id || id} ${dits.join(' et ')}`;
}

/** Revue L787 (m2, m3) : une entrée supprimée ou illisible revient telle que la base l'a commitée. */
function restaurer(wt, f, base, dit) {
  mkdirSync(join(wt, DOSSIER), { recursive: true });
  writeFileSync(join(wt, f), base);
  return dit;
}

/** Une entrée neuve se compare à l'entrée que le run a inscrite (preparerRegistre) : « ouverte », preuve vide, et le texte de la demande pour la sienne. */
const entreeDuRun = (apres, e) => {
  const duRun = e.registre === 'humaine' && typeof e.demande === 'string' && Array.isArray(apres.runs) && apres.runs.includes(e.id);
  return { etat: 'ouverte', preuve: '', ...(duRun ? { texte: e.demande } : {}) };
};

/** Une preuve absente, nulle ou vide est la même preuve vide (l'entrée du run en porte une vide, celle d'une session souvent aucune). */
const egal = (k, a, b) => (k === 'preuve' ? (a[k] || '') === (b[k] || '') : a[k] === b[k]);

/** Remet les champs d'état et la preuve de `vieux` dans `apres` ; rend ce qui est dit au rapport (« livrée → ouverte », « preuve remise »), vide sinon. */
function remettreEtat(apres, vieux, run) {
  if (CHAMPS_ETAT.every((k) => egal(k, apres, vieux))) return [];
  const dit = apres.etat !== vieux.etat ? `${String(apres.etat)} → ${String(vieux.etat)}` : (egal('preuve', apres, vieux) ? 'état remis' : 'preuve remise');
  garderPreuve(apres, vieux, run);
  for (const k of CHAMPS_ETAT) {
    if (vieux[k] === undefined) delete apres[k];
    else apres[k] = vieux[k];
  }
  return [dit];
}

/**
 * Avec --registre D-n ou --demande-humaine (`e.registre`), chaque entrée dont la session a changé l'état, la preuve ou le texte depuis `depuis` (une
 * entrée neuve : depuis « ouverte »), ou qu'elle a supprimée ou rendue illisible, est remise comme avant, la preuve qu'elle y a ajoutée gardée en précision datée, en un commit du run ; la ligne va au rapport
 * (`e.etats_remis`) et au journal. Sans option, registreTouche refuse déjà tout le registre. Rend null, ou la raison d'un refus (le commit de remise
 * refusé par un hook du dépôt, fichiers remis à HEAD) au format d'une porte rouge.
 */
export function remettreEtats(e, depuis, out) {
  if (!e.registre) return null;
  // --no-renames : une entrée renommée se lit supprimée (restaurée) et ajoutée ; D : une entrée supprimée par la session est restaurée (revue L787, m3)
  const changes = execFileSync('git', ['diff', '--name-status', '--no-renames', '--diff-filter=AMD', depuis, 'HEAD', '--', DOSSIER], { cwd: e.worktree, encoding: 'utf8' })
    .trim().split('\n').map((l) => l.split('\t')).filter(([, f]) => /\/D-\d+\.json$/.test(f ?? ''));
  const remises = changes.flatMap(([statut, f]) => {
    const dit = remettreUne(e.worktree, f, statut, depuis, e);
    return dit ? [{ f, statut, dit }] : [];
  });
  if (!remises.length) return null;
  const dits = remises.map((r) => r.dit).join(', '), fichiers = remises.map((r) => r.f);
  const message = `chore${e.lot ? `(${e.lot})` : ''}: remet l'état de ${remises.map((r) => r.dit.split(' ')[0]).join(', ')} au registre des demandes `
    + `(cadence run ${e.id})\n\nL787 : une session ne change pas l'état d'une demande ; le lead la passe à « livrée » après la livraison.`;
  const add = spawnSync('git', ['add', '--', ...fichiers], { cwd: e.worktree, encoding: 'utf8' });
  const commit = add.status === 0 ? spawnSync('git', ['commit', '-q', '-m', message], { cwd: e.worktree, encoding: 'utf8' }) : add;
  if (commit.status !== 0) {
    // fichiers remis à HEAD ; une entrée restaurée que HEAD n'a plus est retirée de l'index et de l'arbre
    const supprimees = remises.filter((r) => r.statut === 'D').map((r) => r.f), autres = fichiers.filter((f) => !supprimees.includes(f));
    if (supprimees.length) spawnSync('git', ['rm', '-q', '-f', '--ignore-unmatch', '--', ...supprimees], { cwd: e.worktree });
    if (autres.length) spawnSync('git', ['checkout', 'HEAD', '--', ...autres], { cwd: e.worktree });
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
