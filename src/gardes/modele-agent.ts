// L922/t6 (L8, L9) : le modèle des agents de lecture. Un agent qui lit sans écrire (Explore, lecture de page, plan) lancé sans modèle hérite de celui
// de la session, souvent Opus : le hook pose le modèle de la table `gardes.modeleAgents` (Haiku pour la lecture, Sonnet pour le plan par défaut).
// Un appel qui donne son modèle le garde ; un type absent de la table aussi.

/** L'entrée de l'outil Agent avec le modèle posé, et la raison ; null quand l'appel garde son modèle. */
export function modeleAgent(input: Record<string, unknown>, table: Readonly<Record<string, string>>): { input: typeof input; raison: string } | null {
  if (typeof input.model === 'string' && input.model) return null;
  const type = typeof input.subagent_type === 'string' ? input.subagent_type : '';
  const modele = table[type];
  if (!modele) return null;
  return {
    input: { ...input, model: modele },
    raison: `cadence (gardes.modeleAgents) : agent de lecture ${type} lancé sur ${modele}, l'appel ne donnait pas de modèle`,
  };
}
