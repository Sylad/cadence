export function lotEtTache<L extends { tasks?: readonly { id: string }[] }>(
  lire: (id: string) => L | undefined, id: string,
): { lot: L; tache?: NonNullable<L['tasks']>[number] } | undefined;
