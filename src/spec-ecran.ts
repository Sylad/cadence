// L1327, critère 1 : ce qu'une fiche d'écran dit en plus pour qu'une autre session code l'écran sans poser de question — les gestes, la source
// exacte de chaque champ, les états des données et ce que le lot ne fait pas. Hors de checkFiche : une fiche d'avant la règle est avertie, pas refusée
// (src/spec-montee.ts), et `spec qa`, qui refuse tout écart de checkFiche, n'en dépend pas.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const texte = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Un manque de la fiche : la clé de premier niveau, le message, et si la clé entière est absente (seul cas averti sur une fiche ancienne). */
export interface Exigence { cle: string; message: string; absente: boolean }

const SANS_OBJET = /^(?:sans objet|not applicable)(?![\p{L}\p{N}])/iu;
/** « sans objet » : `raison` quand le texte la donne (« sans objet : écran en lecture seule »), `nu` quand il manque, null pour tout autre texte. */
function sansObjet(v: unknown): 'raison' | 'nu' | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!SANS_OBJET.test(t)) return null;
  return /[\p{L}\p{N}]/u.test(t.replace(SANS_OBJET, '')) ? 'raison' : 'nu';
}
const RAISON = '« sans objet : <raison> » accepté, avec sa raison';

/** Une valeur attendue : un texte, ou « sans objet » avec sa raison. Rend le défaut, ou null. */
function defautValeur(v: unknown): string | null {
  if (!texte(v)) return `texte attendu (${RAISON})`;
  return sansObjet(v) === 'nu' ? `« sans objet » sans raison — écrire « sans objet : <raison> »` : null;
}

const idsDesChamps = (doc: Obj): string[] => (Array.isArray(doc.champs) ? doc.champs : []).filter(isObj).map((c) => c.id).filter(texte);

const INTERACTION = ['geste', 'souris', 'clavier', 'tactile', 'effet', 'retour'] as const;
function interactions(v: unknown, champs: string[]): string[] {
  if (!Array.isArray(v) || v.length === 0) return [`interactions : liste non vide attendue, une entrée { ${INTERACTION.join(', ')} } par geste, ou un texte (${RAISON})`];
  return v.flatMap((x, i) => {
    const ou = `interactions[${i + 1}]`;
    if (!isObj(x)) return [`${ou} : objet { ${INTERACTION.join(', ')} } attendu`];
    const p = INTERACTION.flatMap((k) => { const d = defautValeur(x[k]); return d ? [`${ou}.${k} : ${d}`] : []; });
    if (x.champ !== undefined && !champs.includes(String(x.champ))) p.push(`${ou} : champ « ${String(x.champ)} » absent de champs`);
    return p;
  });
}

const DONNEE = ['source', 'unite', 'format', 'absente'] as const;
/** Les défauts d'une entrée de `donnees` dont le champ est connu : quatre valeurs, ou `sans_objet: <raison>` pour un champ sans donnée. */
function donnee(x: Obj): string[] {
  const ou = `donnees « ${String(x.champ)} »`;
  if (x.sans_objet !== undefined) return texte(x.sans_objet) ? [] : [`${ou} : sans_objet attend sa raison`];
  return DONNEE.flatMap((k) => { const d = defautValeur(x[k]); return d ? [`${ou} : ${k} : ${d}`] : []; });
}
/** Les entrées `champ:` de `donnees` (celles d'un écran) : dans une fiche mixte, la même liste porte aussi les données `D1…` du back. */
export const estDonneeDeChamp = (d: unknown): d is Obj => isObj(d) && 'champ' in d && !('id' in d);

function donnees(entrees: Obj[], champs: string[]): string[] {
  const vus = new Set<string>();
  const p = entrees.flatMap((x) => {
    const id = String(x.champ);
    if (!champs.includes(id)) return [`donnees : champ « ${id} » absent de champs`];
    if (vus.has(id)) return [`donnees : champ « ${id} » en double`];
    vus.add(id);
    return donnee(x);
  });
  const manquants = champs.filter((c) => !vus.has(c));
  if (manquants.length) p.push(`donnees : sans entrée pour ${manquants.join(', ')} — une entrée { champ, ${DONNEE.join(', ')} } ou { champ, sans_objet: <raison> } par champ`);
  return p;
}

const ETATS_DONNEES = ['perimee', 'panne', 'partielle', 'changement_de_jour'] as const;
function etatsDonnees(v: unknown): string[] {
  if (!isObj(v)) return [`etats_donnees : objet { ${ETATS_DONNEES.join(', ')} } attendu, ou un texte (${RAISON})`];
  const p = ETATS_DONNEES.flatMap((k) => { const d = defautValeur(v[k]); return d ? [`etats_donnees.${k} : ${d}`] : []; });
  const inconnues = Object.keys(v).filter((k) => !(ETATS_DONNEES as readonly string[]).includes(k));
  return inconnues.length ? [...p, `etats_donnees : clé inconnue ${inconnues.join(', ')} (attendu : ${ETATS_DONNEES.join(', ')})`] : p;
}

const horsPerimetre = (v: unknown): string[] => (Array.isArray(v) && v.length > 0 && v.every(texte)
  ? []
  : [`hors_perimetre : liste non vide de textes attendue (ce que le lot ne fait pas), ou un texte (${RAISON})`]);

const QUOI: Record<string, string> = {
  interactions: 'chaque geste, son effet et son retour visible, à la souris, au clavier et au tactile',
  donnees: 'pour chaque champ affiché : source exacte, unité, format, valeur absente',
  etats_donnees: 'donnée périmée, en panne, partielle, changement de jour',
  hors_perimetre: 'ce que le lot ne fait pas',
};

/** La fiche a une partie écran : une fiche d'écran, ou une fiche mixte (`sujet` et `ecran`). */
export const aPartieEcran = (doc: unknown): boolean => isObj(doc) && (!('sujet' in doc) || 'ecran' in doc);

/** Les entrées d'écran de `donnees` ; `undefined` si la fiche n'en a aucune (fiche mixte aux seules données `D1…` : la clé d'écran manque). */
function donneesDEcran(doc: Obj): unknown {
  if (!Array.isArray(doc.donnees)) return 'sujet' in doc ? undefined : doc.donnees;
  if (!('sujet' in doc)) return doc.donnees;
  const d = doc.donnees.filter(estDonneeDeChamp);
  return d.length ? d : undefined;
}

/** Ce qu'il manque à la partie écran de la fiche pour être codée sans question ; vide pour une fiche back seule ou un document illisible. */
export function exigencesEcran(doc: unknown): Exigence[] {
  if (!isObj(doc) || !aPartieEcran(doc)) return [];
  const champs = idsDesChamps(doc);
  const lire: [string, unknown, (v: unknown) => string[]][] = [
    ['interactions', doc.interactions, (v) => interactions(v, champs)],
    ['donnees', donneesDEcran(doc), (v) => (Array.isArray(v) && v.length > 0 && v.every(estDonneeDeChamp) ? donnees(v, champs)
      : [`donnees : liste non vide d'entrées { champ, ${DONNEE.join(', ')} } attendue, ou un texte (${RAISON})`])],
    ['etats_donnees', doc.etats_donnees, etatsDonnees],
    ['hors_perimetre', doc.hors_perimetre, horsPerimetre],
  ];
  return lire.flatMap(([cle, v, juger]): Exigence[] => {
    if (v === undefined || v === null) return [{ cle, message: `${cle} : clé absente — ${QUOI[cle]} (${RAISON})`, absente: true }];
    const s = sansObjet(v);
    if (s) return s === 'raison' ? [] : [{ cle, message: `${cle} : ${defautValeur(v)}`, absente: false }];
    return juger(v).map((message) => ({ cle, message, absente: false }));
  });
}
