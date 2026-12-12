// Revue L1093 : le cumul des sorties attendues d'une séquence sur ses répétitions — quand des répétitions ou des rapports se cumulent,
// et pourquoi un run ne peut plus être vert. Lu par v2 (sequence/verdict.ts, rejuger.ts, cli.ts) ; JavaScript sans dépendance,
// comme scripts/temoins-calibrage.mjs ; déclaration : sorties-cumul.d.mts.

/** Les sorties d'un résultat, numéro, étape et texte (une sortie déplacée d'étape n'est plus la même) ; sans juge : undefined. */
export function signatureSorties(r, ref, cand) {
  const so = r.jugement?.meca[ref]?.sorties ?? r.jugement?.meca[cand]?.sorties;
  return so && JSON.stringify(so.map((s) => [s.i, s.k, s.sortie]));
}

/** Le nombre de sorties d'une répétition pour son verdict : une répétition sans sorties (séquence relue sans elles) garde le critère du cumul. */
export const sortiesDuCumul = (r, cumul) => r.sorties_attendues || (cumul?.rs.some((x) => x.sorties_attendues) ? 1 : 0);

const NOM = 'sorties attendues vérifiées', AU_CUMUL = /au cumul des (\d+) répétitions/;
const entier = (x) => (Number.isInteger(x) && x >= 1 ? x : undefined);

/** Vrai pour un résultat dont les sorties ne sont pas celles des autres : la signature de référence est la première connue, pas celle du premier (qui peut être sans juge). */
function autresSorties(rs, ref, cand) {
  const sigs = rs.map((r) => signatureSorties(r, ref, cand)), connue = sigs.find((s) => s !== undefined), n = rs[0]?.sorties_attendues ?? 0;
  return (r, i) => (r.sorties_attendues ?? 0) !== n || (sigs[i] !== undefined && sigs[i] !== connue);
}

/** Des répétitions aux sorties différentes ne se cumulent pas (un enfant parallèle relit la séquence) : la raison, ou null. */
export function sortiesMelees(rs, ref, cand) {
  const [p] = rs, n = (r) => r.sorties_attendues ?? 0, x = rs.find(autresSorties(rs, ref, cand));
  return x ? `sorties différentes d'une répétition à l'autre (${n(p)} sorties contre ${n(x)}, ou leur texte ou leur étape)` : null;
}

/** Ce qui ne change pas quand on rejuge un passage : par bras et par étape, son début, sa fin et ses sessions. Deux passages distincts au même run id (deux racines de banc, même minute, même commit) en diffèrent. */
function passage(r) {
  const etape = (e) => [e.k, e.mesure?.debut, e.mesure?.fin, e.mesure?.sessions];
  return JSON.stringify(Object.keys(r.etapes ?? {}).sort().map((b) => [b, r.etapes[b].map(etape)]));
}

/**
 * `--rejuger` de plusieurs rapports, lus tels qu'écrits (avant toute relecture des preuves, dont le verdict peut changer d'un appel à l'autre) :
 * pourquoi ils ne se cumulent pas, ou null. Séquence, candidat ou sorties différents ; doublon : même contenu, ou même répétition du même
 * passage (run, début, fin et sessions de chaque étape).
 */
export function rapportsMeles(lus, ref) {
  const [p] = lus, autres = autresSorties(lus.map((x) => x.r), ref, p.cand);
  const autre = lus.find((x, i) => x.r.sequence !== p.r.sequence || x.cand !== p.cand || autres(x.r, i));
  if (autre) return `${autre.r.sequence} (${autre.cand}) contre ${p.r.sequence} (${p.cand}), séquences, sorties ou bras différents`;
  const vus = new Set();
  for (const x of lus) {
    const cles = [JSON.stringify(x.r), ...(x.repetition ? [`${x.r.run}#${x.repetition}#${passage(x.r)}`] : [])];
    if (cles.some((c) => vus.has(c))) return `un même rapport donné deux fois (${x.nom})`;
    cles.forEach((c) => vus.add(c));
  }
  return null;
}

/**
 * Sa répétition et le nombre de répétitions de son run : écrits dans le rapport depuis la revue L1093 (un entier ≥ 1, sinon ignoré) ; à défaut,
 * le nombre que dit le seuil de son critère des sorties écrit au passage (« au cumul des N répétitions »), puis son nom (`-r<k>.json`).
 */
export function repetitionsDuRapport(chemin, lu) {
  const k = entier(Number(/-r(\d+)\.json$/.exec(chemin)?.[1])), seuil = lu.verdict?.criteres?.find((c) => c.nom === NOM)?.seuil ?? '';
  return { repetition: entier(lu.repetition) ?? k, repetitions: entier(lu.repetitions) ?? entier(Number(AU_CUMUL.exec(seuil)?.[1])) ?? k ?? 1 };
}

/**
 * Un rapport rejugé seul, d'un run à `n` > 1 répétitions : son verdict et la ligne qui dit comment lire ses sorties. Le rapport de la dernière
 * répétition finie porte, écrit au passage, le critère bloquant au cumul des `n` : il ne se recalcule pas sans les autres rapports, il est donc
 * repris tel quel et dit — jamais remplacé par l'indicatif de cette répétition (un run rouge au cumul se rejugerait vert).
 */
export function rejugeSeul(v, avant, n, run, sorties) {
  const ecrit = avant?.criteres?.find((c) => c.nom === NOM && c.bloquant && AU_CUMUL.test(c.seuil ?? ''));
  if (n < 2 || (!ecrit && !sorties)) return { v, lignes: [] };
  const ligne = `  sorties attendues : jugées au cumul des ${n} répétitions du run ${run} (L1093) ; pour ce critère, rejuger ses ${n} rapports ensemble`;
  if (!ecrit) return { v, lignes: [ligne] };
  const repris = { ...ecrit, valeur: `${ecrit.valeur} (cumul écrit au passage, non rejugé)` }, la = v.criteres.some((c) => c.nom === NOM);
  const criteres = la ? v.criteres.map((c) => (c.nom === NOM ? repris : c)) : [...v.criteres, repris];
  return { v: { vert: criteres.every((c) => c.ok || !c.bloquant), criteres }, lignes: [`${ligne} (ici : le cumul écrit au passage, ${ecrit.ok ? 'ok' : 'ROUGE'}, repris sans être rejugé)`] };
}

/** Les runs dont une partie seulement des répétitions est donnée à `--rejuger` : une ligne chacun (le cumul affiché n'est pas le verdict du run). */
export function cumulsPartiels(lus) {
  const runs = new Map();
  for (const x of lus) {
    const vu = runs.get(x.r.run) ?? { n: 0, ks: new Set() };
    if (x.repetitions > 1) runs.set(x.r.run, { n: Math.max(x.repetitions, vu.n), ks: vu.ks.add(x.repetition ?? x.nom) });
  }
  return [...runs].filter(([, x]) => x.ks.size < x.n).map(([run, x]) => `  cumul partiel : ${x.ks.size} des ${x.n} répétitions du run ${run} données ; le verdict du run se lit avec ses ${x.n} rapports`);
}

/** Pourquoi le run ne peut plus être vert : sa première répétition rouge (ordre de fin), ou le cumul des sorties déjà perdu ; null sinon. */
export function raisonPerdu({ parK, cumul }) {
  const rouge = parK.find((v) => !v.vert)?.k;
  if (rouge !== undefined) return `la répétition ${rouge} est rouge`;
  return cumul ? `le cumul est déjà rouge à la répétition ${cumul.k} (${cumul.raison})` : null;
}

/** La ligne « SAUTÉ — » des répétitions non jouées en série (`verts` : celles jouées), ou rien. */
export function sautees(id, n, verts, p) {
  const pourquoi = raisonPerdu(p), k = verts.length + 1;
  if (k > n || !pourquoi) return [];
  return [`SAUTÉ — séquence ${id} : ${k < n ? `répétitions ${k} à ${n}/${n} non jouées` : `répétition ${k}/${n} non jouée`}, ${pourquoi} : le run ne peut plus être vert`];
}

/** La ligne « SAUTÉ — » des répétitions `ks` arrêtées en parallèle (L902), ou rien. */
export function arretees(id, n, ks, p) {
  const pourquoi = raisonPerdu(p);
  if (!ks.length || !pourquoi) return [];
  return [`SAUTÉ — séquence ${id} : ${ks.length > 1 ? `répétitions ${ks.join(', ')}/${n} arrêtées` : `répétition ${ks[0]}/${n} arrêtée`}, ${pourquoi} : le run ne peut plus être vert`];
}
