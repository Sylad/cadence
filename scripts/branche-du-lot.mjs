// L1114 : un run rendu « refus-integration » (la cible a bougé à chaque porte, arbre principal sale…) a un travail fini et vert que personne ne relit :
// vécu 08-12, L939 sur dark-blue, 1 h 40 et 6,32 $, commits retrouvés à la main dans un worktree gardé ; le moteur l'aurait relancé de zéro.
// Ses commits sont posés sur une branche nommée d'après le lot (run/<lot>), que la ligne de fin nomme avec la commande pour les relire et les reprendre.
// Chaque écriture de la branche est un compare-and-swap (`git update-ref <ref> <nouveau> <attendu>`) : deux runs du même lot qui finissent ensemble,
// ou un lead qui a déplacé la branche entre la lecture et l'écriture, ne s'écrasent jamais ; le perdant prend le nom suffixé de son id, unique.
// L'état du run garde `branche_lot` ({ nom, sha } : ce que ce run y a écrit) pour la remettre à jour à une reprise et la retirer à l'intégration.
import { gitSpawnSync } from './git-tampon.mjs';

/** @typedef {import('./branche-du-lot.d.mts').RunGarde} RunGarde */
/** @typedef {import('./branche-du-lot.d.mts').BrancheLot} BrancheLot */
const essai = (cwd, ...a) => gitSpawnSync(a, { cwd, encoding: 'utf8' });
const lire = (repo, ref) => {
  const r = essai(repo, 'rev-parse', '--verify', '-q', `${ref}^{commit}`);
  return r.status === 0 ? r.stdout.trim() : '';
};
const ancetre = (repo, a, b) => essai(repo, 'merge-base', '--is-ancestor', a, b).status === 0;
/** Écrit `refs/heads/<nom>` sur `sha` seulement s'il vaut encore `attendu` ('' : seulement s'il n'existe pas). */
const cas = (repo, nom, sha, attendu) =>
  essai(repo, 'update-ref', '-m', 'cadence run (L1114)', `refs/heads/${nom}`, sha, attendu).status === 0;
/** Retire la branche du lot seulement si elle est encore sur le commit que ce run y a écrit. */
const retirer = (repo, b) => b && essai(repo, 'update-ref', '-d', `refs/heads/${b.nom}`, b.sha);

/** `run/<lot>`, le lot réduit à [A-Za-z0-9_.-] (un `/` de sous-tâche ferait un conflit dossier/fichier avec `run/<lot>`), vérifié par git ;
 * null quand git le refuse. Deux lots qui se réduisent au même nom ne s'écrasent pas : voir poserBrancheLot(). */
export function nomBrancheLot(repo, lot) {
  const nom = `run/${lot.replace(/[^\w.-]+/g, '-')}`;
  return essai(repo, 'check-ref-format', '--branch', nom).status === 0 ? nom : null;
}

/** Pose `tete` sur `run/<lot>`, sinon `run/<lot>-<id>`. Un nom est pris quand il n'existe pas, qu'il est déjà sur `tete`, que ce run l'a posé et que
 * personne ne l'a déplacé depuis (une reprise rebasée le remet à jour), ou qu'il est un ancêtre de `tete` (rien n'y est perdu). Une branche qui porte
 * un autre travail (un autre run du lot, un lot qui se réduit au même nom, le lead) n'est jamais déplacée. null : aucun nom posé. */
export function poserBrancheLot(e, tete) {
  const nom = e.lot ? nomBrancheLot(e.repo, e.lot) : null;
  for (const n of nom ? [nom, `${nom}-${e.id}`] : []) {
    const vu = lire(e.repo, `refs/heads/${n}`), mien = e.branche_lot?.nom === n && e.branche_lot.sha === vu;
    if (vu === tete) return { nom: n, sha: tete };
    if ((!vu || mien || ancetre(e.repo, vu, tete)) && cas(e.repo, n, tete, vu)) return { nom: n, sha: tete }; // refusé s'il a bougé depuis la lecture
  }
  return null;
}

/** La ligne de fin : où sont les commits, comment les relire, comment reprendre le run sans refaire le travail. Une branche absente (la branche du run
 * retirée à la main) n'est pas nommée : la ligne nomme alors le commit de tête, que rien ne porte. */
function ligne(e, nom, sha) {
  const tete = lire(e.repo, `refs/heads/${nom}`), ref = tete ? nom : sha, n = essai(e.repo, 'rev-list', '--count', `${e.cible}..${tete || sha}`).stdout.trim();
  const ou = tete ? `sur la branche ${nom}` : `au commit ${sha.slice(0, 7)}, qu'aucune branche ne porte`;
  const dit = [...(n ? [`${n} commit${n === '1' ? '' : 's'} hors de ${e.cible}`] : []), ...(tete ? [`tête ${tete.slice(0, 7)}`] : [])];
  return `commits gardés ${ou}${dit.length ? ` (${dit.join(', ')})` : ''} : à relire par git log ${e.cible}..${ref} ; `
    + `à intégrer sans refaire le travail : cadence run --reponse ${e.id} "intègre"`;
}

/** À la fin d'un run rendu refus-integration : pose (ou remet à jour) `e.branche_lot` et rend la ligne qui la nomme — la branche du run quand aucune
 * branche du lot n'est posée (sans lot, nom refusé, noms pris) ; null quand le run n'a aucun commit hors de la cible. Une branche posée à une fin
 * précédente du même run, que ce nom ne reprend plus, est retirée si personne ne l'a déplacée (sinon elle reste à qui l'a prise). */
export function garderCommits(e, tete) {
  const cible = lire(e.repo, `refs/heads/${e.cible}`) || e.base, rien = !tete || ancetre(e.repo, tete, cible), b = rien ? null : poserBrancheLot(e, tete);
  if (e.branche_lot && b?.nom !== e.branche_lot.nom) retirer(e.repo, e.branche_lot);
  if (b) e.branche_lot = b;
  else delete e.branche_lot;
  return rien ? null : ligne(e, b?.nom ?? e.branche, tete);
}

/** Les lignes de fin d'un run non intégré (fin() de run.ts) : la branche qui garde les commits d'un refus d'intégration, puis le worktree gardé. */
export function lignesNonIntegre(e) {
  if (e.etat === 'integre') return [];
  const garde = e.etat === 'refus-integration' ? garderCommits(e, e.tete ?? '') : null;
  return [...(garde ? [garde] : []), `worktree gardé : ${e.worktree} (état : ${e.fichier})`];
}

/** Les références d'un run intégré (retirerRun de run.ts) : worktrees morts oubliés, sa branche, et la branche du lot si elle est encore la sienne. */
/** L1235 : `f()`, et sur un refus `defaire()` avant de relever (cadence run : l'aiguillage du worktree refusé ne laisse ni worktree ni branche). */
export function ouDefaire(f, defaire) {
  try { return f(); } catch (x) { defaire(); throw x; }
}

export function retirerRefs(e) {
  essai(e.repo, 'worktree', 'prune');
  essai(e.repo, 'branch', '-D', e.branche);
  retirer(e.repo, e.branche_lot);
}

const idsDonnes = new Set();
/** L'id d'un nouveau run : `idA(t)` à partir de maintenant, la seconde suivante tant que l'id est déjà donné par ce processus ou que sa branche
 * `cadence/run-<id>` existe. L'id est l'heure à la seconde et le pid : deux runs lancés par un même processus dans la même seconde (un lanceur,
 * les tests) prendraient sinon la même branche, et `git worktree add -b` refuserait le second. */
export function idRunLibre(repo, idA, t = Date.now()) {
  for (;; t += 1000) {
    const id = idA(t);
    if (!idsDonnes.has(id) && !lire(repo, `refs/heads/cadence/run-${id}`)) { idsDonnes.add(id); return id; }
  }
}
