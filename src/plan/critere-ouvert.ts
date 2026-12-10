// L1044 : un lot à critère ouvert (« tout changement », « jamais un faux zéro ») porte une liste finie de cas d'acceptation
// (clé `cas:`) avant le code, et un lot ne couvre qu'un outil. `raf start` le signale, sans refuser (critere-ouvert-avis.ts) ; ici, la lecture de la clé.

const CAS_INVALIDE = 'cas : une liste de cas d\'acceptation attendue (textes non vides)';

/** Lit `cas:` : une liste de textes non vides ; toute autre forme est un problème du lot (remonté par `raf check`) et vaut pas de liste. */
export function readCas(raw: unknown, problems: string[]): { cas?: string[] } {
  if (raw == null) return {};
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every((c) => typeof c === 'string' && c.trim() !== '')) {
    problems.push(CAS_INVALIDE);
    return {};
  }
  return { cas: (raw as string[]).map((c) => c.trim()) };
}
