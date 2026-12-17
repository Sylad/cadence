// L1089 : témoins de calibrage du juge des sorties attendues d'une séquence (veille #79 : Vrdoljak et al., arXiv 2612.05127).
// Pour chaque sortie, la base (rien fait) doit obtenir « non » et la solution de référence « oui » ; sinon la sortie ne mesure
// aucun bras : elle est « non mesurable ». Lu par v2 (juges.ts, sequence.ts, verdict.ts) ; JavaScript sans dépendance,
// comme scripts/verrou-banc.mjs ; déclaration : temoins-calibrage.d.mts.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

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
  // YAML lit `reference: 1234567` comme un nombre (et 12e4567 comme Infinity) : le champ est là, mais pas en texte (revue L1089).
  // Le message dit la valeur LUE, et qu'elle l'est : `0123456` se lit 123456 et `00e1234` se lit 0, ce n'est pas ce qui est écrit.
  if (typeof brut !== 'string') {
    const lu = typeof brut === 'number' ? `le nombre ${String(brut)}` : `un ${Array.isArray(brut) ? 'tableau' : typeof brut} (${JSON.stringify(brut)})`;
    return { refus: `YAML lit la valeur écrite comme ${lu}, pas comme un texte : la mettre entre guillemets (reference: "…")` };
  }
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
 * donnée par git (dépôt illisible, commit absent) après (revue L1089) ; bornée pour le rapport à MAX_CAUSE caractères. Trop longue,
 * elle garde son début et sa FIN (« début … fin ») : la cause de git est à la fin, et une commande aux chemins profonds remplissait
 * seule la borne (seconde revue L1089). */
export const MAX_CAUSE = 600;
export const causeEchec = (message) => {
  const s = message.split('\n').map((l) => l.trim()).filter(Boolean).join(' — '), tete = 200, lien = ' … ';
  return s.length <= MAX_CAUSE ? s : `${s.slice(0, tete)}${lien}${s.slice(s.length - (MAX_CAUSE - tete - lien.length))}`;
};

/** Ce contre quoi les témoins d'un passage ont été jugés, en un texte comparable : la solution de référence ET la base (deux sha,
 * donc jamais confondus avec un autre couple) ; `undefined` sans solution (séquence sans sortie, ligne d'avant les témoins). Une base
 * qui avance sous la même solution change le témoin « sans changement » : le vert d'avant ne vaut plus (seconde revue L1089). */
const jugeContre = (solution, base) => (solution ? `${solution} sur ${base ?? 'base inconnue'}` : undefined);

/** Ce qu'une ligne d'historique d'une séquence retient de son passage : l'id, le run, la solution de référence contre laquelle ses
 * témoins ont été jugés et la base de ces témoins (absentes sans sortie) ; la garde et la reprise du banc complet comparent ces deux
 * sha à ceux de la séquence courante. */
export const ligneDuPassage = (r) => ({ sequence: r.sequence, run: r.run,
  ...(r.reference ? { solution: r.reference, ...(r.base_temoin ? { base_temoin: r.base_temoin } : {}) } : {}) });

/** Ce contre quoi chaque séquence `ids` de `racine` serait jugée maintenant (`charger` : chargerSequence) : sa solution de référence
 * et sa base (`jugeContre`), `undefined` pour une séquence sans sortie, `null` pour une séquence qui ne se charge plus. Les deux ne se
 * confondent pas (seconde revue L1089) : sans sortie, un vert sans solution compte ; illisible, AUCUN vert ne compte, puisque rien
 * ne dit si elle déclare des sorties. */
export const solutionsCourantes = (racine, ids, charger) => Object.fromEntries(ids.map((id) => {
  try { const s = charger(racine, id); return [id, jugeContre(s.reference, s.baseTemoin)]; } catch { return [id, null]; }
}));

/** Une ligne d'historique jugée contre la solution et la base courantes de sa séquence : vrai hors séquence, sans `solutions` (aucune
 * exigence), ou pour une séquence qui n'est plus à la racine ; sinon ses deux sha doivent être ceux de la séquence courante. */
export const memeSolution = (solutions, l) => l.type !== 'sequence' || !solutions || !Object.hasOwn(solutions, l.sequence ?? '')
  || solutions[l.sequence ?? ''] === jugeContre(l.solution, l.base_temoin);

/** Ce que la garde exige, sans la comparaison des solutions : pour LEVER une alerte (règle 2), un rejeu vert compte quelle que soit la
 * solution contre laquelle il a été jugé ; sinon l'alerte levée reviendrait dès que `reference:` change ou que la séquence ne se
 * charge plus (seconde revue L1089). Seule la publication (règle 4) et la reprise comparent la solution. */
export const sansSolutions = (publie) => publie && { ...publie, solutions: undefined };

/** Le dossier des tâches d'UN lancement en parallèle, neuf à chaque appel, sous `taches` (celui du run et de la séquence). Dans la
 * même minute (même run), ni le résultat laissé par un passage d'avant, ni celui qu'écrit en retard l'enfant détaché d'un parent tué
 * (SIGKILL) ne sont lus par le lancement suivant : chacun écrit à côté de SA tâche (seconde revue L1089). */
export const dossierDuLancement = (taches) => {
  mkdirSync(taches, { recursive: true });
  return mkdtempSync(join(taches, 'lancement-'));
};

/** Les parties reprises comme vertes au départ d'un banc complet (`repris`) qui sont de nouveau à jouer à sa fin (`encore`). */
export const reprisPerimes = (repris, encore) => repris.filter((p) => encore.includes(p));

/**
 * Le code de retour d'un banc complet qui a mesuré : 1 s'il a un rouge (`cause`), et 1 aussi quand une partie reprise comme déjà verte
 * au départ (parmi `court` et `ids`, hors de `jouees`) est redemandée par la garde à la fin (`encore()`, relu alors seulement) : la
 * référence d'une séquence, sa base, bras.yaml ou l'historique ont changé pendant le banc, et la garde refuserait la publication
 * (seconde revue L1089 : il rendait 0). La cause est dite par `err`. Sinon 0.
 */
export function codeFinal(cause, { jouees, court, ids }, encore, err) {
  if (cause) return 1;
  const repris = [court, ...ids].filter((p) => !jouees.includes(p)), perimes = repris.length ? reprisPerimes(repris, encore()) : [];
  if (!perimes.length) return 0;
  const noms = perimes.map((p) => (p === court ? 'court' : `séquence ${p}`)).join(', ');
  err(`bench complet : ${noms} repris comme déjà vert au départ, mais la garde ne l'admet plus à la fin `
    + '(référence, base, bras.yaml ou historique changés pendant le banc) : relancer le banc complet');
  return 1;
}

/** Une preuve telle que la relecture la lit et la rapproche : blancs ramenés à une espace, bouts retirés (revue L1089 : « A B » et
 * « A  B » sont la même preuve ; rapprochées sur leur texte d'origine, deux verdicts contraires validaient les deux témoins). */
export const preuveLue = (p) => p.replace(/\s+/g, ' ').trim();

// ——— L1184 (revue du 16-12) : le banc complet borné, ce qui ne dépend ni d'une session ni du banc lui-même ———
/**
 * Les bancs d'une ligne d'historique : `bancs`, ceux qui ont un résultat, et, s'il y en a, `sautes`, ceux de `ids` (bancs de base du passage) que l'arrêt sur
 * relecture aveugle perdue n'a pas joués. La garde y lit le court visé (verdict.ts, `duComplet`) : sans `sautes`, un court arrêté après les bancs 1 et 3
 * passait pour un passage de deux bancs, et son rouge ne levait aucune alerte. Un banc dont une répétition au moins a un résultat (`<banc>#k`) est joué.
 */
export function bancsDeLigne(ids, res) {
  const bancs = res.map((r) => r.banc), joues = new Set(bancs.map((b) => b.replace(/#[^#]*$/, '')));
  const sautes = ids.filter((b) => !joues.has(b));
  return sautes.length ? { bancs, sautes } : { bancs };
}
/** `--devis` ne lance rien, pas même la construction d'un v2/dist périmé : il le dit et ne rend aucune construction ; sans `--devis`, celle du banc. */
export function horsDevis(args, io, d) {
  const c = d.construction;
  if (!args.includes('--devis')) return c;
  const vieux = c?.perime(c.repo);
  if (vieux) io.out(`banc complet : ${vieux.replace(/ : lancer .*$/, '')} ; --devis ne construit rien, le banc devra construire v2 avant de mesurer`);
  return undefined;
}
/** `--devis` montre toujours un devis : quand il n'y a rien à rejouer (`parties` vide) sur un banc borné (`d.rigueur`), il le dit et rend `toutes`,
 * les parties de --tout, dont le devis suit ; sinon `parties`, telles quelles. */
export function partiesDuDevis(parties, args, io, d, toutes) {
  if (parties.length || !d.rigueur || !args.includes('--devis')) return parties;
  io.out('DEVIS — banc complet : 0 $, aucune session ne partirait (rien à rejouer) ; le devis de --tout :');
  return toutes;
}
