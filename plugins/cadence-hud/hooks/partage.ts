// ── L712 (D-20) : le partage de la hauteur du panneau des lots — l'arbre des lots d'abord, les blocs secondaires ensuite ───────────

/** Les blocs secondaires du panneau, au-dessus de l'arbre des lots. */
export type Bloc = 'banc' | 'livraisons' | 'decisions'

/** L'ordre dans lequel les blocs cèdent leur place à l'arbre : le banc d'abord, les décisions en dernier. */
export const CEDENT: readonly Bloc[] = ['banc', 'livraisons', 'decisions']

/**
 * La hauteur laissée à chaque bloc dans un corps de `corps` lignes quand l'arbre en demande `arbre` : tant que l'arbre n'a pas sa part, les blocs se replient
 * en une ligne dans l'ordre CEDENT, puis cèdent leur dernière ligne dans le même ordre. `tailles` : la hauteur que chaque bloc prendrait seul (0 : absent) ;
 * `planchers` : les lignes qu'un bloc garde quoi qu'il arrive (L717 : la ligne repliée du dernier verdict du banc).
 * L980 : le bloc des dépenses (L414, lots de vague) est retiré avec les vagues ; une dépense des runs viendra avec son propre bloc.
 */
export const partage = (corps: number, arbre: number, tailles: Readonly<Record<Bloc, number>>, planchers: Readonly<Partial<Record<Bloc, number>>> = {}): Record<Bloc, number> => {
  const h = { ...tailles }
  const reste = () => corps - CEDENT.reduce((n, b) => n + h[b], 0)
  for (const b of CEDENT) {
    if (reste() >= arbre) return h
    h[b] = Math.min(h[b], Math.max(1, planchers[b] ?? 0))
  }
  for (const b of CEDENT) {
    if (reste() >= arbre) return h
    h[b] = Math.min(h[b], planchers[b] ?? 0)
  }
  return h
}

/** Les lignes d'un bloc pour la hauteur que le partage lui laisse : toutes, sa ligne repliée, ou rien. */
export const lignesDuBloc = <T>(toutes: readonly T[], repliee: T | undefined, hauteur: number): T[] =>
  hauteur >= toutes.length ? [...toutes] : hauteur >= 1 && repliee !== undefined ? [repliee] : []

/** L1171 (D-65) : la part qui fait place à l'ordre des projets (`ordre` lignes : son titre et une ligne par projet) après celle de l'arbre (L712) et avant le détail
 *  des livraisons et du banc, repliés pour lui en une ligne (jamais moins) ; les décisions restent entières. `undefined` si l'arbre et l'ordre n'y tiennent pas ensemble. */
export const partageAvecOrdre = (corps: number, arbre: number, ordre: number, tailles: Readonly<Record<Bloc, number>>): Record<Bloc, number> | undefined => {
  if (ordre <= 0) return undefined
  const planchers = { decisions: tailles.decisions, livraisons: Math.min(1, tailles.livraisons), banc: Math.min(1, tailles.banc) }
  const part = partage(corps, arbre + ordre, tailles, planchers)
  return corps - CEDENT.reduce((n, b) => n + part[b], 0) >= arbre + ordre ? part : undefined
}
