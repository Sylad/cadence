// L1236 (issue #93 du compte pro) : ce que la session d'un run laisse sans le commiter. Vécu L300 : la session rend un rapport « non fini » et laisse
// son travail non commité ; le run lançait le rebase sur cet arbre sale, git le refusait (« cannot rebase: You have unstaged changes ») sans aucun
// fichier en conflit, et la session était relancée pour résoudre un conflit « sur : » (liste vide) ; elle commitait le patch partiel, la porte le jugeait
// rouge : 14 min perdues. Désormais, après chaque passage de session (travail, reprise, correction), un arbre qui n'est pas son commit rend le run
// « sans-commit » avec le dernier mot de la session : ni rebase, ni porte. Et un rebase refusé sans fichier en conflit n'est plus rendu à la session.
// JavaScript sans dépendance, comme scripts/arbre-non-commite.mjs ; sa déclaration est arbre-du-run.d.mts.
import { lstatSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { PLAN_EN_ATTENTE, nommerFichiers } from './arbre-non-commite.mjs';
import { abandonnerRebase, BASE_FORMAT } from './gel-du-run.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

/**
 * L'état de chaque fichier que `worktree` ne commite pas : modifié (indexé ou non), supprimé, ou non suivi et non ignoré, chacun nommé (même quand
 * `status.showUntrackedFiles` les cache), avec son code de git status et l'empreinte de son contenu (`absent` s'il est supprimé). Hors du plan en
 * attente, et hors de la base de formatage NON SUIVIE que la porte écrit elle-même quand son commit de gel est refusé (scripts/gel-du-run.mjs) ;
 * la même base suivie et modifiée compte. null si git ne répond pas.
 */
export function etatArbre(worktree) {
  const git = (args, input) => gitSpawnSync(['-c', 'core.quotePath=false', ...args], { cwd: worktree, encoding: 'utf8', ...(input === undefined ? {} : { input }) });
  const r = git(['status', '--porcelain=v1', '--no-renames', '-z', '--untracked-files=all']);
  if (r.status !== 0 || r.error) return null;
  const entrees = r.stdout.split('\0').filter(Boolean).map((e) => [e.slice(3), e.slice(0, 2)])
    .filter(([f, xy]) => f !== PLAN_EN_ATTENTE && !(xy === '??' && BASE_FORMAT.test(f)));
  // Un fichier ordinaire : l'empreinte de git (les chemins à saut de ligne, un par un) ; un lien : sa cible ; un dossier (sous-module) : son HEAD.
  const nature = (f) => { try { return lstatSync(join(worktree, f)); } catch { return null; } };
  const empreintes = new Map(), fichiers = [];
  for (const [f] of entrees) {
    const n = nature(f);
    if (n?.isSymbolicLink()) empreintes.set(f, `lien:${readlinkSync(join(worktree, f))}`);
    else if (n?.isDirectory()) empreintes.set(f, `dossier:${gitSpawnSync(['rev-parse', 'HEAD'], { cwd: join(worktree, f), encoding: 'utf8' }).stdout.trim()}`);
    else if (n) fichiers.push(f);
  }
  const lot = fichiers.filter((f) => !f.includes('\n')), h = lot.length ? git(['hash-object', '--no-filters', '--stdin-paths'], `${lot.join('\n')}\n`) : { status: 0, stdout: '' };
  if (h.status !== 0 || h.error) return null;
  lot.forEach((f, i) => empreintes.set(f, h.stdout.split('\n')[i]));
  for (const f of fichiers.filter((x) => x.includes('\n'))) {
    const u = git(['hash-object', '--no-filters', '--', f]);
    if (u.status !== 0 || u.error) return null;
    empreintes.set(f, u.stdout.trim());
  }
  return new Map(entrees.map(([f, xy]) => [f, `${xy}:${empreintes.get(f) ?? 'absent'}`]));
}

/**
 * Les fichiers non commités que la session a laissés pendant son passage : absents de `avant` (etatArbre pris au début du passage) ou changés depuis
 * (contenu, ou indexé, désindexé, supprimé), et ceux de `deja` (rendus « laissés par la session » au passage précédent) qui le sont encore. Ce que la
 * porte a écrit avant le passage et que la session n'a pas touché n'est pas à elle. `avant` null (illisible) : tout fichier non commité compte.
 * null si git ne répond pas maintenant : rien n'est affirmé.
 */
export function fichiersLaisses(worktree, avant, deja = []) {
  const maintenant = etatArbre(worktree);
  if (!maintenant) return null;
  return [...maintenant].filter(([f, v]) => !avant || deja.includes(f) || avant.get(f) !== v).map(([f]) => f);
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

// Le passage de session en cours de chaque run (l'objet d'état, jamais sérialisé) : l'arbre à son début et le dernier mot de sa dernière session.
const avantPassage = new WeakMap(), motDuPassage = new WeakMap();
/** Au début d'un passage (pas à une bascule de modèle ni à une reprise d'API, qui le continuent) : l'arbre tel qu'il est, et aucun mot encore. */
export function noterDebutPassage(e) {
  if (enSuite.delete(e)) return; // une session qui continue le passage (memePassage) : l'arbre de son début reste celui du passage
  avantPassage.set(e, etatArbre(e.worktree)); motDuPassage.delete(e);
}
const enSuite = new WeakSet();
/** Joue `session` (une bascule de modèle, une reprise d'API) comme la suite du passage en cours : son début ne reprend pas l'arbre. */
export function memePassage(e, session) { enSuite.add(e); try { return session(); } finally { enSuite.delete(e); } }
/** Après chaque session du passage : son dernier mot remplace celui d'avant (une session qui ne dit rien efface le mot de la précédente). */
export function noterMotDuPassage(e, messages) { motDuPassage.set(e, dernierMot(messages)); }
/**
 * Après un passage : vrai (et `e` rendu « sans-commit », avec `laisses`) si la branche n'a aucun commit depuis `e.base` ou si le passage laisse des
 * fichiers non commités ; faux sinon, et `laisses` retiré. `laisses` d'un passage rendu sans-commit compte encore au passage suivant (--reponse)
 * tant que ces fichiers ne sont pas commités : une reprise qui n'y touche pas ne les fait pas oublier.
 */
export function sansCommit(e, quoi) {
  const n = gitSpawnSync(['rev-list', '--count', `${e.base}..HEAD`], { cwd: e.worktree, encoding: 'utf8' });
  if (n.status !== 0 || n.error) throw new Error(`git rev-list ${e.base}..HEAD illisible : ${(n.stderr || n.error?.message || '').trim()}`); // comme avant L1236 : jamais « rien commité » sans l'avoir lu
  const commits = Number(n.stdout.trim());
  const laisses = fichiersLaisses(e.worktree, avantPassage.has(e) ? avantPassage.get(e) : null, e.laisses ?? []);
  const d = detailSansCommit({ commits, laisses, mot: motDuPassage.get(e) ?? '', quoi });
  if (d === null || !laisses?.length) delete e.laisses; else e.laisses = laisses;
  if (d === null) return false;
  e.etat = 'sans-commit'; e.detail = d; return true;
}

/** Le rebase a échoué sans aucun fichier en conflit (`fichiers` vide) : vrai, le rebase annulé (bases mises de côté rendues, dites par `out`) et `e` rendu
 * « conflit » avec ce que git a dit (`rb`, la sortie du rebase) ; faux s'il y a des fichiers en conflit, que la session résout. */
export function refusSansConflit(e, rb, fichiers, out) {
  if (fichiers.length) return false;
  abandonnerRebase(e.worktree).forEach((l) => out(l));
  e.etat = 'conflit'; e.detail = detailRebaseRefuse(e.cible, `${rb.stdout ?? ''}\n${rb.stderr ?? ''}`); return true;
}
