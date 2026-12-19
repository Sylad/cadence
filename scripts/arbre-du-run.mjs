// L1236 (issue #93 du compte pro) : ce que la session d'un run laisse sans le commiter. Vécu L300 : la session rend un rapport « non fini » et laisse
// son travail non commité ; le run lançait le rebase sur cet arbre sale, git le refusait (« cannot rebase: You have unstaged changes ») sans aucun
// fichier en conflit, et la session était relancée pour résoudre un conflit « sur : » (liste vide) ; elle commitait le patch partiel, la porte le jugeait
// rouge : 14 min perdues. Désormais, après chaque passage de session (travail, reprise, correction), un arbre qui n'est pas son commit rend le run
// « sans-commit » avec le dernier mot de la session : ni rebase, ni porte. Et un rebase refusé sans fichier en conflit n'est plus rendu à la session.
// JavaScript sans dépendance, comme scripts/arbre-non-commite.mjs ; sa déclaration est arbre-du-run.d.mts.
import { lstatSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { PLAN_EN_ATTENTE, nommerFichiers } from './arbre-non-commite.mjs';
import { SUJET_CONTRAT } from './contrat-run.mjs';
import { SUJET_REVUE } from './etapes-du-run.mjs';
import { abandonnerRebase, BASE_FORMAT } from './gel-du-run.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

/**
 * L'état de chaque fichier que `worktree` ne commite pas : modifié (indexé ou non), supprimé, ou non suivi et non ignoré, chacun nommé (même quand
 * `status.showUntrackedFiles` les cache), avec ce que git status en dit et l'empreinte de son contenu (`absent` s'il est supprimé). Hors du plan en
 * attente, et hors de la base de formatage NON SUIVIE que la porte écrit elle-même quand son commit de gel est refusé (scripts/gel-du-run.mjs) ;
 * la même base suivie et modifiée compte. null si git ne répond pas.
 * Revue de L1236 (second avis, défaut 2) : le statut est lu en porcelain v2, qui donne les modes (HEAD, index, arbre) et le blob indexé : un script
 * rendu exécutable sans être commité, ou indexé dans une autre version, change d'empreinte ; le bit x de l'arbre aussi pour un fichier non suivi.
 */
export function etatArbre(worktree) {
  const git = (args, input) => gitSpawnSync(['-c', 'core.quotePath=false', ...args], { cwd: worktree, encoding: 'utf8', ...(input === undefined ? {} : { input }) });
  const r = git(['status', '--porcelain=v2', '--no-renames', '-z', '--untracked-files=all']);
  if (r.status !== 0 || r.error) return null;
  const gardees = entreesV2(r.stdout).filter(([f, xy]) => f !== PLAN_EN_ATTENTE && !(xy === '??' && BASE_FORMAT.test(f)));
  const empreintes = new Map(gardees.map(([f]) => [f, natureDe(worktree, f)]));
  if (!hacherFichiers(git, empreintes)) return null;
  // Seconde revue (défaut 1) : un fichier commité puis désindexé (git rm --cached) a DEUX entrées, « D » (index) et « ?? » (arbre) ; elles sont gardées
  // toutes les deux : la dernière écrasait la première, et l'arbre se lisait comme le « ?? » de la référence.
  const statuts = new Map();
  for (const [f, xy] of gardees) statuts.set(f, statuts.has(f) ? `${statuts.get(f)} + ${xy}` : xy);
  return new Map([...statuts].map(([f, xy]) => [f, `${xy}:${empreintes.get(f) ?? 'absent'}`]));
}

// Les entrées [chemin, champs] d'un `git status --porcelain=v2 -z`. 1 XY sub mH mI mW hH hI chemin ; u XY sub m1 m2 m3 mW h1 h2 h3 chemin ;
// ? chemin ; 2 … (renommé, exclu par --no-renames : son chemin d'origine suit) ; « ! » (ignoré) n'est pas demandé.
function entreesV2(sortie) {
  const entrees = [], champs = sortie.split('\0');
  for (let i = 0; i < champs.length; i++) {
    const c = champs[i], n = c ? { 1: 8, u: 10, 2: 9, '?': 1 }[c[0]] : undefined;
    if (n === undefined) continue;
    const p = c.split(' ');
    if (c[0] === '2') i++;
    entrees.push([p.slice(n).join(' '), p.slice(1, n).join(' ') || '??']);
  }
  return entrees;
}

// Un lien : sa cible ; un dossier (sous-module) : son HEAD ; un fichier ordinaire : son bit x, à compléter par son empreinte (`fichier:` le marque) ;
// absent : undefined.
function natureDe(worktree, f) {
  let n;
  try { n = lstatSync(join(worktree, f)); } catch { return undefined; }
  if (n.isSymbolicLink()) return `lien:${readlinkSync(join(worktree, f))}`;
  if (n.isDirectory()) return `dossier:${gitSpawnSync(['rev-parse', 'HEAD'], { cwd: join(worktree, f), encoding: 'utf8' }).stdout.trim()}`;
  return `fichier:${(n.mode & 0o100) ? 'x' : '-'}`;
}

// Complète l'empreinte des fichiers ordinaires par celle de git (en un lot ; un par un, les chemins que `--stdin-paths` lirait autrement : saut de
// ligne, retour chariot en fin de ligne, guillemet en tête qu'il prend pour un nom cité — git mourait, l'arbre devenait illisible et un run aux
// commits faits continuait). false si git ne répond pas.
const HORS_LOT = /[\n\r]|^"/;
function hacherFichiers(git, empreintes) {
  const fichiers = [...empreintes].filter(([, v]) => v?.startsWith('fichier:')).map(([f]) => f);
  const lot = fichiers.filter((f) => !HORS_LOT.test(f)), seuls = fichiers.filter((f) => HORS_LOT.test(f));
  const hashs = [];
  if (lot.length) {
    const h = git(['hash-object', '--no-filters', '--stdin-paths'], `${lot.join('\n')}\n`);
    if (h.status !== 0 || h.error) return false;
    hashs.push(...lot.map((f, i) => [f, h.stdout.split('\n')[i]]));
  }
  for (const f of seuls) {
    const u = git(['hash-object', '--no-filters', '--', f]);
    if (u.status !== 0 || u.error) return false;
    hashs.push([f, u.stdout.trim()]);
  }
  for (const [f, h] of hashs) empreintes.set(f, `${empreintes.get(f).slice('fichier:'.length)}${h}`);
  return true;
}

/**
 * Les fichiers non commités que la session a laissés : absents de `avant` (l'arbre de référence : départ du run, puis après chaque porte) ou changés
 * depuis (contenu, mode, ou indexé, désindexé, supprimé). Ce que la porte a écrit avant le passage et que la session n'a pas touché — ou qu'elle a
 * remis exactement comme il était — n'est pas à elle. `avant` null (illisible) : tout fichier non commité compte. null si git ne répond pas
 * maintenant : rien n'est affirmé.
 * Seconde revue (défaut 2) : plus de liste `deja` des fichiers rendus au passage précédent. La référence est gardée dans l'état à travers les
 * reprises : un fichier laissé puis intouché en diffère encore, et un rapport de porte indexé par erreur puis désindexé n'est plus retenu à tort.
 */
export function fichiersLaisses(worktree, avant) {
  const maintenant = etatArbre(worktree);
  if (!maintenant) return null;
  return [...maintenant].filter(([f, v]) => !avant || avant.get(f) !== v).map(([f]) => f);
}

const MOT_MAX = 600;
/** Le dernier message de la session qui ne vient pas après son rapport (issue #57), borné ; vide si elle n'a rien dit. */
export function dernierMot(messages) {
  const t = (messages ?? []).filter((m) => !m.apres).at(-1)?.texte?.trim() ?? '';
  return t.length > MOT_MAX ? `${t.slice(0, MOT_MAX)}…` : t;
}

/**
 * Le détail d'un run rendu « sans-commit » après un passage de session : `commits`, les commits de la branche depuis son départ ; `laisses`, les
 * fichiers non commités (fichiersLaisses, null : illisibles) ; `mot`, le dernier mot de la session ; `quoi`, la passe (« la session », « la correction »).
 * null quand le run peut continuer : au moins un commit et un arbre égal à HEAD, ou un arbre illisible (le rebase dira ce qui bloque).
 */
export function detailSansCommit({ commits, laisses, mot, quoi = 'la session' }) {
  const sales = laisses ?? [];
  if (commits > 0 && !sales.length) return null;
  const cause = !sales.length ? `${quoi} n'a rien commité`
    : `${quoi} ${commits > 0 ? 'laisse' : 'n\'a rien commité et laisse'} ${sales.length} fichier(s) non commité(s) : ${nommerFichiers(sales)} — ni rebase ni porte sur un arbre qui n'est pas son commit`
      + ' (ils restent dans le worktree, à commiter ou retirer)';
  return `${cause} ; ${mot ? `son dernier mot : « ${mot} »` : 'elle n\'a rien dit'}`;
}

/**
 * Le rebase a échoué sans aucun fichier en conflit (`git diff --diff-filter=U` vide) : git l'a refusé avant de commencer (arbre sale, fichier non suivi
 * qu'il écraserait…). Rien à résoudre pour la session : le détail du run rendu « conflit », avec ce que git a dit.
 */
export function detailRebaseRefuse(cible, sortie) {
  // Ce que git dit de son refus : ses lignes error:/fatal: et les fichiers qu'il nomme (indentés), sinon ses trois dernières lignes ; borné.
  const lignes = `${sortie ?? ''}`.split('\n').map((x) => x.trimEnd()).filter((x) => x.trim());
  const dites = lignes.filter((x) => /^(error|fatal):|^\s+\S/.test(x)).map((x) => x.trim());
  const git = (dites.length ? dites : lignes.slice(-3)).slice(0, 8).join(' ⏎ ');
  return `rebase sur ${cible} refusé par git sans aucun fichier en conflit (${git ? `« ${git} »` : 'sans message'}) : rien à résoudre pour la session, `
    + 'elle n\'est pas relancée ; rebase annulé';
}

// L'arbre de référence d'un run (revue de L1236) : ce qui y est, inchangé, n'est pas mis sur la session. Pris au début de la première session du run,
// puis après chaque porte (sa sortie), et GARDÉ dans l'état (`e.arbre_reference`, des paires [fichier, empreinte], null si git ne répondait pas) :
// une question, une fin de quota, une bascule de modèle, une reprise d'API ou un --reponse ne le reprennent pas. Avant la revue, chaque session le
// reprenait : un fichier écrit avant une limite hebdo, ou renommé avant une question, entrait dans la référence et le commit partiel était intégré.
const motDuPassage = new WeakMap(); // le dernier mot de la dernière session (jamais sérialisé : chaque session le remplace)
const reference = (e) => (e.arbre_reference === undefined ? undefined : e.arbre_reference === null ? null : new Map(e.arbre_reference));
const prendreReference = (e) => { const a = etatArbre(e.worktree); e.arbre_reference = a ? [...a] : null; };
/** Au début de chaque session : aucun mot encore ; l'arbre de référence n'est pris que s'il n'y en a pas (la première session du run, ou un état d'avant la revue). */
export function noterDebutPassage(e) {
  motDuPassage.delete(e);
  if (e.arbre_reference === undefined) prendreReference(e);
}
/** Après chaque porte jouée, avant toute correction : l'arbre tel que la porte le laisse devient la référence (sa sortie n'est pas à la session). */
export function reprendreReference(e) { prendreReference(e); }
/** Après chaque session du passage : son dernier mot remplace celui d'avant (une session qui ne dit rien efface le mot de la précédente). */
export function noterMotDuPassage(e, messages) { motDuPassage.set(e, dernierMot(messages)); }
/**
 * Après un passage : vrai (et `e` rendu « sans-commit », avec `laisses`) si la branche n'a aucun commit depuis `e.base` ou si des fichiers non commités
 * sont nouveaux ou changés depuis l'arbre de référence ; faux sinon, et `laisses` retiré. `laisses` dit au lead ce que le passage a laissé ; il ne
 * décide plus rien (seconde revue) : au passage suivant (--reponse), ces fichiers comptent tant qu'ils diffèrent de la référence gardée, c'est-à-dire
 * tant qu'ils ne sont ni commités ni remis comme ils étaient.
 */
export function sansCommit(e, quoi) {
  const n = gitSpawnSync(['rev-list', '--count', `${e.base}..HEAD`], { cwd: e.worktree, encoding: 'utf8' });
  if (n.status !== 0 || n.error) throw new Error(`git rev-list ${e.base}..HEAD illisible : ${(n.stderr || n.error?.message || '').trim()}`); // comme avant L1236 : jamais « rien commité » sans l'avoir lu
  const commits = Number(n.stdout.trim());
  const laisses = fichiersLaisses(e.worktree, reference(e) ?? null);
  const d = detailSansCommit({ commits, laisses, mot: motDuPassage.get(e) ?? '', quoi });
  if (d === null || !laisses?.length) delete e.laisses; else e.laisses = laisses;
  if (d === null) return false;
  e.etat = 'sans-commit'; e.detail = d; return true;
}

/** Seconde revue : le nom du passage d'une session de ce sujet, pour celles que le run contrôle hors du travail et de la correction (la passe de
 * revue de la boucle run.loop, la reprise d'un contrat incomplet) ; undefined pour les autres (la QA suit l'intégration : pas de contrôle). */
export const quoiDuPassage = (sujet) => ({ [SUJET_REVUE]: 'la passe de revue', [SUJET_CONTRAT]: 'la reprise du contrat' })[sujet];

/**
 * Revue de L1236 (défaut 1) : ce que la salle et l'inspection disent d'un run « sans-commit », lu dans son détail. `laisse` : la branche a des commits
 * mais le passage a laissé des fichiers hors d'eux ; `raison` : la cause du détail, sans le dernier mot (« la session laisse 1 fichier(s) non
 * commité(s) : reste.txt ») ; un détail d'avant L1236, ou absent : « la session n'a rien commité ».
 */
export function causeSansCommit(detail) {
  const d = `${detail ?? ''}`, coupes = [' — ', ' ; '].map((x) => d.indexOf(x)).filter((i) => i >= 0);
  const raison = (coupes.length ? d.slice(0, Math.min(...coupes)) : d).trim();
  return { laisse: /^la (?:session|correction|passe de revue|reprise du contrat) laisse /.test(d), raison: raison || 'la session n\'a rien commité' };
}

/** Le rebase a échoué sans aucun fichier en conflit (`fichiers` vide) : vrai, le rebase annulé (bases mises de côté rendues, dites par `out`) et `e` rendu
 * « conflit » avec ce que git a dit (`rb`, la sortie du rebase) ; faux s'il y a des fichiers en conflit, que la session résout. */
export function refusSansConflit(e, rb, fichiers, out) {
  if (fichiers.length) return false;
  abandonnerRebase(e.worktree).forEach((l) => out(l));
  e.etat = 'conflit'; e.detail = detailRebaseRefuse(e.cible, `${rb.stdout ?? ''}\n${rb.stderr ?? ''}`); return true;
}
