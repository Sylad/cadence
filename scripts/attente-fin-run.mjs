// La fin d'un cadence run et le plan en attente. Un « raf done » mis en attente peut échouer sur une sous-tâche encore ouverte que le run
// a pourtant faite ; les écritures suivantes restent alors en attente, et si la fin du run ne le dit qu'au milieu du journal,
// le lead découvre le plan non à jour au moment de pousser.
// Deux choses ici : un run qui fait une sous-tâche la clôt en s'intégrant (nommée par la demande ou citée par le titre d'un commit du run, sans
// négation — L1083 —, close par `raf attente appliquer --sous-taches`), et ce que l'attente laisse est dit APRÈS la ligne de fin, gardé dans
// l'état (`attente_restee`) et rappelé par `cadence run --liste`.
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

// L1083 : une citation n'est pas une preuve. Vécu 07-12 (fonds-ecran L13, deux runs) : le commit disait « L13/t1 non faite » et la sous-tâche a été
// close. Une phrase (ligne, ou morceau entre . ; ! ?) qui porte une négation ne clôt rien de ce qu'elle cite, même une autre sous-tâche citée avec elle :
// à tort ouverte, la sous-tâche est nommée à la fin du run et se clôt d'un raf done ; à tort close, le lot est clos sur un travail non fait.
const NEGATION = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:non|pas|ni|sans|sauf|hors|aucune?|jamais|reste(?:nt)?|laissée?s?|ouverte?s?|todo|`
  + String.raw`à (?:faire|valider|reprendre|mesurer)|plus tard|revert|not|skip(?:ped)?|won't)(?![\p{L}\p{N}_])`, 'iu');
const phrases = (texte) => texte.split(/[\n.;!?]+/);
const cite = (id, phrase) => new RegExp(`(?<![\\w/])${echappe(id)}(?![\\w/])`).test(phrase);

/**
 * Ce que `texte` dit des sous-tâches de `ouvertes` (`L972/t1`, jamais lue dans `L972/t10` ni `L19/t1`) : `niees`, citées dans une phrase qui porte une
 * négation (« L13/t1 non faite », « hors L13/t1 », un revert) ; `faites`, citées et jamais dans une telle phrase.
 */
export function lectureSousTaches(ouvertes, texte) {
  const ps = phrases(texte);
  const niees = ouvertes.filter((id) => ps.some((p) => cite(id, p) && NEGATION.test(p)));
  return { faites: ouvertes.filter((id) => !niees.includes(id) && ps.some((p) => cite(id, p))), niees };
}

/** Les sous-tâches de `ouvertes` que `texte` cite comme faites (lectureSousTaches) : une citation niée ne compte pas. */
export const sousTachesCitees = (ouvertes, texte) => lectureSousTaches(ouvertes, texte).faites;

/**
 * Au lancement d'un run du lot `lot` : les sous-tâches que la demande cite (`sous_taches`, closes quand le run s'intègre), la ligne qui les nomme, et la
 * consigne du brief qui nomme les ouvertes et demande de citer dans le titre du commit celle que le run fait. Une sous-tâche ni citée comme
 * faite par la demande ni par un titre de commit du run reste ouverte, même pour une correction après revue (le run ne prouve pas l'avoir traitée).
 */
export function sousTachesDuRun(a) {
  const ouvertes = a.lot ? sousTachesOuvertes(a.repo, a.lot, a.raf) : [];
  const ids = sousTachesCitees(ouvertes, a.demande);
  const consigne = ouvertes.length ? `Sous-tâches ouvertes du lot : ${ouvertes.join(', ')}. Cite l'id de chacune que tu fais dans le titre (première ligne) du commit qui la fait `
    + `(par exemple fix(${a.lot}): … (${ouvertes[0]})) : le run la clôt en s'intégrant. Ne cite dans aucun titre de commit une sous-tâche que tu ne fais pas `
    + `(dis-le dans le corps ou dans le rapport) ; une sous-tâche que ni la demande ni un titre de commit ne cite comme faite reste ouverte, la fin du run la nomme.\n\n` : '';
  if (!ids.length) return { champs: {}, lignes: [], consigne };
  return { champs: { sous_taches: ids }, lignes: [`cadence run ${a.id} : sous-tâche(s) citée(s) par la demande, closes quand le run s'intègre (L982) : ${ids.join(', ')}`], consigne };
}

/**
 * À l'intégration : `e.sous_taches` (celles que la demande nomme) revu par les titres des commits du run (`depuis..HEAD` dans son worktree, rebasé sur
 * `depuis` : ses seuls commits, jamais ceux du lead ni d'un autre run), du plus ancien au plus récent ; le dernier titre qui cite une sous-tâche a le
 * dernier mot (L1083) : cité comme fait, elle est close ; cité nié (« non faite », un revert), elle reste ouverte, même nommée par la demande.
 * Le corps d'un commit ne clôt rien : il raconte (« t1 : la mesure attend mini-blue ») plus qu'il n'atteste.
 */
export function sousTachesDesCommits(e, depuis, raf = RAF) {
  if (!e.lot) return;
  const log = spawnSync('git', ['log', '--reverse', '--format=%s', `${depuis}..HEAD`], { cwd: e.worktree, encoding: 'utf8' });
  const ouvertes = log.status === 0 ? sousTachesOuvertes(e.repo, e.lot, raf) : [];
  const ids = new Set(e.sous_taches ?? []);
  for (const titre of log.status === 0 ? log.stdout.split('\n') : []) {
    const { faites, niees } = lectureSousTaches(ouvertes, titre);
    faites.forEach((id) => ids.add(id));
    niees.forEach((id) => ids.delete(id));
  }
  if (ids.size) e.sous_taches = [...ids];
  else delete e.sous_taches;
}

/**
 * Le dépôt rendu : `raf attente appliquer`, avec `--sous-taches` pour un run intégré qui en traite. Rend les lignes à dire après la ligne de fin ; quand
 * des écritures restent en attente (refusées, dépôt encore tenu), les précède d'une alerte, les termine par la commande qui les rejoue et pose
 * `e.attente_restee`.
 */
export function appliquerAttente(e, raf = RAF) {
  const clore = e.etat === 'integre' ? e.sous_taches ?? [] : [];
  if (!clore.length && !existsSync(join(e.repo, PLAN_EN_ATTENTE))) return laissees(e, clore, raf);
  const args = [raf, 'attente', 'appliquer', ...(clore.length ? ['--sous-taches', clore.join(',')] : [])];
  const r = spawnSync(process.execPath, args, { cwd: e.repo, encoding: 'utf8' });
  const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status === 0) return [...(sortie ? [sortie] : []), ...laissees(e, clore, raf)];
  return [...attenteRestee(e, sortie, sortie || r.error?.message || `code ${r.status}`, r.status), ...laissees(e, clore, raf)];
}

/**
 * L1083 : les sous-tâches du lot d'un run intégré qui restent ouvertes, relues dans le plan APRÈS l'attente (une close entre-temps par le lead n'est pas
 * nommée) ; celles que le run clôt mais que l'attente retient (dépôt encore tenu) n'en sont pas. Posées dans `e.sous_taches_ouvertes`, et la ligne qui les nomme.
 */
function laissees(e, clore, raf) {
  delete e.sous_taches_ouvertes;
  if (e.etat !== 'integre' || !e.lot) return [];
  const ids = sousTachesOuvertes(e.repo, e.lot, raf).filter((id) => !clore.includes(id));
  if (!ids.length) return [];
  e.sous_taches_ouvertes = ids;
  return [`sous-tâche(s) laissée(s) ouverte(s), ni nommée(s) par la demande ni citée(s) comme faite(s) par un titre de commit du run (L1083) : ${ids.join(', ')}`
    + ` — chacune faite : raf done <lot>/<tâche> ; ${e.lot} ne se clôt qu'ensuite`];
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
