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
 * git absent) est dite comme telle, jamais comme un commit inconnu. Rend aussi `base`, le sha de la base validée : le témoin « sans
 * changement » est cloné à ce commit, pas au nom symbolique, qu'une branche qui avance pendant les bras ferait pointer sur la solution
 * (revue L1089). Sinon la raison du refus.
 */
export function solutionDeReference(source, base, brut) {
  if (brut === undefined || brut === null || brut === '') return { refus: 'manquant' };
  // YAML lit `reference: 1234567` comme un nombre (et 12e4567 comme Infinity) : le champ est là, mais pas en texte (revue L1089)
  if (typeof brut !== 'string') return { refus: `écrit ${String(brut)}, que YAML lit comme un ${typeof brut} et non comme un texte : le mettre entre guillemets (reference: "…")` };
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
  return { sha, base: b };
}

/** Le champ `reference` d'une séquence qui déclare `nSorties` sorties (rien sans sortie), avec `baseTemoin`, le sha de la base validée,
 * ou le refus complet de son chargement. `epingle`, ce que le parent d'un passage en parallèle a déjà résolu (référence ET base), prime sur
 * `brut` et `base` (ceux du fichier et de la branche, qui ont pu bouger depuis). */
export function referenceDeclaree(nSorties, source, base, brut, epingle) {
  if (!nSorties) return {};
  const r = epingle?.reference ? solutionDeReference(source, epingle.baseTemoin ?? base, epingle.reference) : solutionDeReference(source, base, brut);
  const quoi = 'commit de la solution de référence dans la source, L1089';
  return 'sha' in r ? { reference: r.sha, baseTemoin: r.base } : { refus: `sorties déclarées : « reference » de sequence-secrets.yaml (${quoi}) : ${r.refus}` };
}

/** Les sorties d'un jugement et, si elles ont des témoins, leur attribution au hasard à T et U (le brief ne dit pas lequel est la base). */
export function calibrage(a, tirage) {
  const { liste, temoins } = Array.isArray(a) ? { liste: a, temoins: undefined } : a;
  if (!liste.length || !temoins) return { sorties: liste, at: null };
  return { sorties: liste, temoins, at: tirage() < 0.5 ? { T: 'vide', U: 'reference' } : { T: 'reference', U: 'vide' } };
}

/** La cause d'un échec à poser un témoin, toutes ses lignes : execFileSync met « Command failed: git clone … » en ligne 1 et la cause
 * donnée par git (dépôt illisible, commit absent) après (revue L1089) ; bornée pour le rapport. */
export const causeEchec = (message) => message.split('\n').map((l) => l.trim()).filter(Boolean).join(' — ').slice(0, 600);

/** Ce qu'une ligne d'historique d'une séquence retient de son passage : l'id, le run et la solution de référence contre laquelle ses
 * témoins ont été jugés (absente sans sortie) ; la garde et la reprise du banc complet comparent ce sha à la référence courante. */
export const ligneDuPassage = (r) => ({ sequence: r.sequence, run: r.run, ...(r.reference ? { solution: r.reference } : {}) });

/** La solution de référence courante de chaque séquence `ids` de `racine` (`charger` : chargerSequence), `undefined` pour une séquence
 * sans sortie ou qui ne se charge plus : un vert jugé contre une autre solution, ou avant les témoins, ne compte plus (revue L1089). */
export const solutionsCourantes = (racine, ids, charger) => Object.fromEntries(ids.map((id) => {
  try { return [id, charger(racine, id).reference]; } catch { return [id, undefined]; }
}));

/** Une ligne d'historique jugée contre la solution courante de sa séquence : vrai hors séquence, sans `solutions` (aucune exigence),
 * ou pour une séquence qui n'est plus à la racine ; sinon le sha de la ligne doit être celui de la référence courante. */
export const memeSolution = (solutions, l) => l.type !== 'sequence' || !solutions || !Object.hasOwn(solutions, l.sequence ?? '')
  || solutions[l.sequence ?? ''] === l.solution;

/** Une preuve telle que la relecture la lit et la rapproche : blancs ramenés à une espace, bouts retirés (revue L1089 : « A B » et
 * « A  B » sont la même preuve ; rapprochées sur leur texte d'origine, deux verdicts contraires validaient les deux témoins). */
export const preuveLue = (p) => p.replace(/\s+/g, ' ').trim();
