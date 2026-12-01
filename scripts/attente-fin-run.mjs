// L982 : la fin d'un cadence run et le plan en attente. Vécu 01-12 10 h 30 : le run L608 rend main, « raf done L972 » mis en attente échoue (sous-tâche
// L972/t1 encore ouverte, alors que le run de correction de L972 l'avait faite) ; les quatre écritures suivantes restent en attente et la fin du run ne le
// dit qu'au milieu du journal, avant « rapport marqué » : le lead découvre le plan non à jour au moment de pousser.
// Deux choses ici : un run qui traite une sous-tâche la clôt en s'intégrant (lue au lancement, close par `raf attente appliquer --sous-taches`), et ce
// que l'attente laisse est dit APRÈS la ligne de fin, gardé dans l'état (`attente_restee`) et rappelé par `cadence run --liste`.
// JavaScript sans dépendance, comme scripts/plafond-escalade.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLAN_EN_ATTENTE } from './arbre-non-commite.mjs';

// Le raf du paquet, comme v2/src/run/run.ts (un test passe le sien).
const RAF = fileURLToPath(new URL('../bin/raf.js', import.meta.url));
const ouverte = (status) => status === 'todo' || status === 'doing';
const echappe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Les sous-tâches ouvertes du lot dans le plan (`raf list --json`), en `<lot>/<tâche>` ; [] quand le plan ne se lit pas (le run part quand même). */
export function sousTachesOuvertes(repo, lot, raf = RAF) {
  const r = spawnSync(process.execPath, [raf, 'list', '--json'], { cwd: repo, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 });
  if (r.status !== 0) return [];
  try {
    const l = JSON.parse(r.stdout).find((x) => x.id === lot);
    return (l?.tasks ?? []).filter((t) => ouverte(t.status)).map((t) => `${lot}/${t.id}`);
  } catch {
    return [];
  }
}

/**
 * Les sous-tâches que le run traite, parmi les ouvertes au lancement : celles que la demande cite (`L972/t1`) ; sans citation, toutes pour un run de
 * correction après revue (les sous-tâches ouvertes d'un lot revu non conforme sont les écarts de la revue, que la correction règle), aucune sinon.
 */
export function sousTachesTraitees(ouvertes, demande, correctionRevue) {
  const citees = ouvertes.filter((id) => new RegExp(`(?<![\\w/])${echappe(id)}(?![\\w/])`).test(demande));
  if (citees.length) return citees;
  return correctionRevue ? ouvertes : [];
}

/** Au lancement d'un run du lot `lot` : les champs d'état (`sous_taches`) et la ligne qui les nomme, vides quand le run n'en traite aucune. */
export function sousTachesDuRun(a) {
  const ids = a.lot ? sousTachesTraitees(sousTachesOuvertes(a.repo, a.lot, a.raf), a.demande, a.correctionRevue) : [];
  if (!ids.length) return { champs: {}, lignes: [] };
  return { champs: { sous_taches: ids }, lignes: [`cadence run ${a.id} : sous-tâche(s) traitée(s), closes quand le run s'intègre (L982) : ${ids.join(', ')}`] };
}

/**
 * Le dépôt rendu : `raf attente appliquer`, avec `--sous-taches` pour un run intégré qui en traite. Rend les lignes à dire après la ligne de fin ; quand
 * des écritures restent en attente (refusées, dépôt encore tenu), les précède d'une alerte, les termine par la commande qui les rejoue et pose
 * `e.attente_restee`.
 */
export function appliquerAttente(e, raf = RAF) {
  const clore = e.etat === 'integre' ? e.sous_taches ?? [] : [];
  if (!clore.length && !existsSync(join(e.repo, PLAN_EN_ATTENTE))) return [];
  const args = [raf, 'attente', 'appliquer', ...(clore.length ? ['--sous-taches', clore.join(',')] : [])];
  const r = spawnSync(process.execPath, args, { cwd: e.repo, encoding: 'utf8' });
  const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status === 0) return sortie ? [sortie] : [];
  return attenteRestee(e, sortie, sortie || r.error?.message || `code ${r.status}`, r.status);
}

/** Des écritures restées en attente : l'alerte, la sortie de raf, la commande qui les rejoue ; `e.attente_restee` posé pour l'état et --liste. */
function attenteRestee(e, sortie, brut, code) {
  e.attente_restee = brut.split('\n').find((l) => /restée\(s\) en attente|refusé/.test(l))?.replace(/^raf: /, '').trim() || `raf attente appliquer : code ${code}`;
  const suite = /à régler, puis raf attente appliquer/.test(sortie) ? [] : ['  puis : raf attente appliquer (raf attente les liste)'];
  return ['⚠ plan en attente : des écritures restent en attente à la fin du run, le plan n\'est pas à jour — à régler avant de pousser :',
    ...brut.split('\n').map((l) => `  ${l.trim()}`), ...suite];
}

/** La note de `cadence run --liste` : ce que l'attente a laissé à la fin du run, tant que le plan en attente est là ; '' sinon. */
export function noteAttente(e) {
  if (!e.attente_restee || !existsSync(join(e.repo, PLAN_EN_ATTENTE))) return '';
  return `plan en attente non appliqué à la fin : ${e.attente_restee} (raf attente)`;
}
