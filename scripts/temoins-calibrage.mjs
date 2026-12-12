// L1089 : témoins de calibrage du juge des sorties attendues d'une séquence (veille #79 : Vrdoljak et al., arXiv 2612.05127).
// Pour chaque sortie, la base (rien fait) doit obtenir « non » et la solution de référence « oui » ; sinon la sortie ne mesure
// aucun bras : elle est « non mesurable ». Lu par v2 (juges.ts, sequence.ts, verdict.ts) ; JavaScript sans dépendance,
// comme scripts/verrou-banc.mjs ; déclaration : temoins-calibrage.d.mts.
import { spawnSync } from 'node:child_process';

/** Ce que chaque témoin dit au rapport, et le verdict qu'il doit obtenir. */
export const LIBELLE_TEMOIN = { vide: 'sans changement (la base)', reference: 'solution de référence' };
export const ATTENDU_TEMOIN = { vide: 'non', reference: 'oui' };

/** La raison pour laquelle la sortie `i` n'est pas calibrée par `temoins`, ou '' quand les deux témoins tiennent. */
function raison(temoins, i) {
  if (!temoins) return 'témoins non jugés';
  return ['vide', 'reference'].flatMap((t) => {
    const x = (temoins[t] ?? []).find((s) => s.i === i);
    if (x?.verdict === ATTENDU_TEMOIN[t]) return [];
    return [`${LIBELLE_TEMOIN[t]} : ${x ? `${x.verdict} (${x.preuve})` : 'absent'}, attendu ${ATTENDU_TEMOIN[t]}`];
  }).join(' ; ');
}

/** Les sorties 1..n qu'un témoin ne tient pas, avec leur raison ; toutes quand les témoins n'ont pas été jugés. */
export function temoinsEnDefaut(temoins, n) {
  const m = new Map();
  for (let i = 1; i <= n; i++) {
    const r = raison(temoins, i);
    if (r) m.set(i, r);
  }
  return m;
}

/**
 * Le commit complet de la solution de référence dans le dépôt `source` : `brut` (sha, branche ou tag) résolu UNE fois par passage
 * (le parent d'un passage en parallèle l'épingle pour ses répétitions), pour qu'une branche qui avance ne change pas le témoin d'une
 * répétition à l'autre. Il doit descendre strictement de `base` et ne pas avoir son arbre : un commit vide ou un aller-retour donnerait
 * deux témoins identiques, et toutes les sorties seraient non mesurables après des heures de bras. Une panne de git (dépôt illisible,
 * git absent) est dite comme telle, jamais comme un commit inconnu. Sinon la raison du refus.
 */
export function solutionDeReference(source, base, brut) {
  if (typeof brut !== 'string' || !brut) return { refus: 'manquant' };
  let panne = null;
  const git = (...a) => {
    const r = spawnSync('git', a, { cwd: source, encoding: 'utf8' });
    if (!panne && (r.error || (r.status !== 0 && r.stderr?.trim()))) panne = `git ${a[0]} dans ${source} en échec : ${(r.error?.message ?? r.stderr).trim().split('\n')[0]}`;
    return r;
  };
  const objet = (x) => git('rev-parse', '--verify', '-q', x).stdout?.trim() ?? '';
  const sha = objet(`${brut}^{commit}`), b = sha && objet(`${base}^{commit}`);
  if (panne) return { refus: panne };
  if (!sha) return { refus: `« ${brut} » n'est pas un commit de ${source}` };
  if (!b) return { refus: `la base « ${base} » n'est pas un commit de ${source}` };
  if (b === sha) return { refus: `${sha} est la base elle-même` };
  const descend = git('merge-base', '--is-ancestor', b, sha).status, arbres = [objet(`${b}^{tree}`), objet(`${sha}^{tree}`)];
  if (panne) return { refus: panne };
  if (descend !== 0) return { refus: `${sha} ne descend pas de la base ${base}` };
  if (arbres[0] === arbres[1]) return { refus: `${sha} a le même arbre que la base : les deux témoins seraient la même copie` };
  return { sha };
}

/** Le champ `reference` d'une séquence qui déclare `nSorties` sorties (rien sans sortie), ou le refus complet de son chargement ; `epingle`,
 * la référence déjà résolue par le parent d'un passage en parallèle, prime sur `brut` (celle du fichier, qui a pu bouger depuis). */
export function referenceDeclaree(nSorties, source, base, brut, epingle) {
  if (!nSorties) return {};
  const r = solutionDeReference(source, base, epingle ?? brut), quoi = 'commit de la solution de référence dans la source, L1089';
  return 'sha' in r ? { reference: r.sha } : { refus: `sorties déclarées : « reference » de sequence-secrets.yaml (${quoi}) : ${r.refus}` };
}
