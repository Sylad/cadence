// La clé de la porte dans cadence.yaml (L855, D-51 : retrait des vagues R6, Q5 du compte pro). Elle s'appelait `orchestrate:` ; elle s'appelle `porte:`.
// Partagé par src/porte-config.ts (verify --gate, spec green, pre-push, cadence suivant…), la porte de cadence run (v2/src/run/run.ts, qui ne lit pas src/) et
// `cadence migrate` (src/migrate.ts), qui renomme la clé dans le texte et retire les clés qui ne servaient qu'aux vagues, commentaires du fichier gardés.
import { parse } from 'yaml';

/** Les clés connues de `porte:` ; `spec` n'y garde que `dir`. Le reste de l'ancienne `orchestrate:` ne servait qu'aux vagues : inconnu, ignoré, dit. */
export const PORTE_KEYS = ['test', 'build', 'testReplay', 'testRelated', 'worktreeDeps', 'gate', 'accept', 'prodAccess', 'verdict', 'spec', 'continue'];

const estObjet = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * La clé de la porte d'un cadence.yaml lu (`doc`, le document parsé) : `porte` quand elle est là (ou qu'aucune des deux n'y est), sinon l'ancien nom
 * `orchestrate`. `valeur` : ce qu'elle porte ; `deux` : les deux clés sont là (la lecture de la porte le refuse, REFUS_DEUX_CLES ; `cle` dit alors `porte`).
 */
export function clePorte(doc) {
  const d = estObjet(doc) ? doc : {};
  if (d.porte != null || d.orchestrate == null) return { cle: 'porte', valeur: d.porte ?? undefined, deux: d.porte != null && d.orchestrate != null };
  return { cle: 'orchestrate', valeur: d.orchestrate, deux: false };
}

/**
 * Revue L855 r1 (M1) : `porte:` et `orchestrate:` ensemble. Choisir l'une perdait en silence ce que l'autre portait (le cas du rapport : `porte: { prodAccess }`
 * posé à côté d'`orchestrate: { test, build }` laissait la porte sans test ni build) : la lecture refuse, verify --gate comme la porte de cadence run.
 */
export const REFUS_DEUX_CLES = 'porte: et orchestrate: (son ancien nom) sont là toutes deux : la porte est refusée plutôt que de perdre en silence les clés de l\'une '
  + '(test, build…) — fusionner à la main sous porte:, puis retirer orchestrate:';

/** La porte d'un cadence.yaml donné en texte (`porte:`, sinon `orchestrate:`) ; cadence run la lit ainsi (v2/src/run/rejeu.ts). Texte illisible : lève. */
export const cleDuTexte = (texte) => clePorte(parse(texte));

/** Les clés inconnues d'une porte (objet) : `precheck`, `review`…, et `spec.<clé>` hors `dir` ; vide quand tout est connu. */
export function inconnuesDePorte(o) {
  if (!estObjet(o)) return [];
  const out = Object.keys(o).filter((k) => !PORTE_KEYS.includes(k));
  if (estObjet(o.spec)) out.push(...Object.keys(o.spec).filter((k) => k !== 'dir').map((k) => `spec.${k}`));
  return out;
}

const retrait = (l) => l.length - l.trimStart().length;
const vide = (l) => l.trim() === '';
const commentaire = (l) => l.trimStart().startsWith('#');

/**
 * Les entrées d'un bloc de lignes [de, a[ dont les clés sont au même retrait : `{ cle, debut, ligne, fin }` — `debut` remonte sur les commentaires collés au-dessus
 * de la clé (ils la décrivent, ils partent avec elle), `fin` exclue. Sans clé lisible, aucune entrée.
 */
function entrees(lignes, de, a) {
  const premiere = lignes.slice(de, a).find((l) => !vide(l) && !commentaire(l));
  if (premiere === undefined) return [];
  const r = retrait(premiere), cles = [];
  for (let i = de; i < a; i++) {
    const l = lignes[i];
    if (vide(l) || commentaire(l) || retrait(l) !== r) continue;
    const m = /^(?:"([^"]+)"|'([^']+)'|([\w.-]+)) ?:(?:\s|$)/.exec(l.trim());
    if (m) cles.push({ cle: m[1] ?? m[2] ?? m[3], ligne: i });
  }
  const avecDebut = cles.map((c) => {
    let debut = c.ligne;
    while (debut - 1 >= de && commentaire(lignes[debut - 1]) && !vide(lignes[debut - 1])) debut--;
    return { ...c, debut };
  });
  return avecDebut.map((e, k) => {
    // la fin : le début de l'entrée suivante, sans les lignes vides d'avant (elles séparent, elles restent)
    let fin = k + 1 < avecDebut.length ? avecDebut[k + 1].debut : a;
    while (fin - 1 > e.ligne && vide(lignes[fin - 1])) fin--;
    return { ...e, fin };
  });
}

/** Les deux valeurs sont-elles le même YAML (objets, listes, scalaires) ? */
const memes = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Le texte relu, ou undefined s'il ne se lit pas. */
function relire(texte) {
  try {
    return parse(texte);
  } catch {
    return undefined;
  }
}

/** Les plages de lignes à retirer du bloc [de, a[ de la porte et les clés retirées : les clés inconnues, et sous `spec` tout sauf `dir`. */
function aRetirer(lignes, de, a) {
  const plages = [], retirees = [];
  for (const e of entrees(lignes, de, a)) {
    if (!PORTE_KEYS.includes(e.cle)) {
      plages.push([e.debut, e.fin]);
      retirees.push(e.cle);
      continue;
    }
    if (e.cle !== 'spec') continue;
    const toutes = entrees(lignes, e.ligne + 1, e.fin), sous = toutes.filter((s) => s.cle !== 'dir');
    // une spec qui ne gardait que render part entière (une `spec:` vide se relirait null)
    if (sous.length && sous.length === toutes.length) plages.push([e.debut, e.fin]);
    else plages.push(...sous.map((s) => [s.debut, s.fin]));
    retirees.push(...sous.map((s) => `spec.${s.cle}`));
  }
  return { plages, retirees };
}

/** La porte que la relecture doit rendre : l'ancienne clé moins les clés retirées (une `spec` vidée part). */
function porteAttendue(valeur, retirees) {
  const attendu = structuredClone(valeur);
  for (const r of retirees) {
    if (r.startsWith('spec.')) delete attendu.spec[r.slice(5)];
    else delete attendu[r];
  }
  if (estObjet(attendu.spec) && Object.keys(attendu.spec).length === 0) delete attendu.spec;
  return attendu;
}

/** Le texte réécrit se relit-il comme prévu : la porte attendue sous `porte:`, plus d'`orchestrate:`, et rien d'autre de changé dans le document ? */
function relitPareil(nouveau, doc, attendu) {
  const relu = relire(nouveau);
  const autres = (d) => Object.fromEntries(Object.entries(estObjet(d) ? d : {}).filter(([k]) => k !== 'orchestrate' && k !== 'porte'));
  return estObjet(relu) && relu.orchestrate === undefined && memes(relu.porte ?? null, attendu) && memes(autres(relu), autres(doc));
}

/**
 * `cadence migrate` sur le texte d'un cadence.yaml (L855) : renomme la clé `orchestrate:` en `porte:` et retire ses clés inconnues (celles des vagues, et
 * `spec.render`), commentaires collés compris ; le reste du texte ne bouge pas. Rend `{ texte, renommee, retirees }` (`renommee` faux : rien à migrer), ou
 * `{ refus }` quand le texte ne se réécrit pas sûrement (les deux clés, `orchestrate:` écrite sur une ligne, relecture qui ne donne pas la porte attendue).
 */
export function migrerPorte(texte) {
  const doc = relire(texte);
  if (doc === undefined && texte.trim() !== '') return { refus: 'cadence.yaml illisible : rien à migrer avant de le corriger' };
  const { cle, valeur, deux } = clePorte(doc);
  if (deux) return { refus: `cadence.yaml : ${REFUS_DEUX_CLES}` };
  if (cle !== 'orchestrate') return { texte, renommee: false, retirees: [] };
  const lignes = texte.split('\n');
  const i = lignes.findIndex((l) => /^orchestrate\s*:/.test(l));
  const reste = i < 0 ? '' : lignes[i].replace(/^orchestrate\s*:/, '').trim();
  if (i < 0 || !(reste === '' || reste.startsWith('#')) || !estObjet(valeur)) return { refus: 'orchestrate: n\'est pas écrite en bloc (une clé par ligne) : la renommer porte: à la main' };
  let fin = i + 1;
  while (fin < lignes.length && (vide(lignes[fin]) || /^\s/.test(lignes[fin]))) fin++;
  const { plages, retirees } = aRetirer(lignes, i + 1, fin);
  const nouveau = lignes.map((l, k) => (k === i ? l.replace(/^orchestrate/, 'porte') : l)).filter((_, k) => !plages.some(([d, f]) => k >= d && k < f)).join('\n');
  if (!relitPareil(nouveau, doc, porteAttendue(valeur, retirees))) return { refus: 'la réécriture de cadence.yaml ne relit pas la même porte (structure inattendue) : renommer orchestrate: en porte: à la main' };
  return { texte: nouveau, renommee: true, retirees };
}
