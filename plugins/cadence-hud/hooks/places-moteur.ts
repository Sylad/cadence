import type { EngineSeen } from '../types'

// L1329 (D-143) : les places du moteur de lots, par machine, dites par la ligne des créneaux de la bande et par `/hud panneau`. Vécu 31-12 à 09 h 35 : 7 runs
// sur trois machines, places 3/3/2, et la bande disait « 2 sur 5 » de cette seule machine.

type Place = NonNullable<EngineSeen['places']>[number]

const clockOf = (at: number): string => `${new Date(at).getHours()} h ${String(new Date(at).getMinutes()).padStart(2, '0')}`
const dayOf = (at: number): string => `${String(new Date(at).getDate()).padStart(2, '0')}-${String(new Date(at).getMonth() + 1).padStart(2, '0')}`

/** « à 9 h 33 », précédé de son jour (« le 30-12 à 9 h 33 ») quand ce n'est pas celui de `ref`. */
const whenOf = (at: number, ref: number): string => `${dayOf(at) === dayOf(ref) ? '' : `le ${dayOf(at)} `}à ${clockOf(at)}`

/** « mini-blue 2 sur 2 », avec l'heure de son relevé dès que ce n'est pas celle de l'en-tête : sous l'heure d'une autre machine, un chiffre plus vieux passait pour actuel. */
const placeText = (p: Place, last: number): string => {
  const own = whenOf(p.at, last)
  return `${p.machine} ${p.prises} sur ${p.places}${own === whenOf(last, last) ? '' : ` (${own})`}`
}

/**
 * « places du moteur relevées à 9 h 33, avant ses lancements : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2 » quand un moteur de lots vit ; null
 * sans moteur vivant, ou sans relevé lisible (placesUnknown le dit). Prises et places sont ce que le moteur a noté à son passage, à cette heure, avant d'y
 * lancer ses runs : la ligne le dit, la bande nomme des runs plus récents que le relevé. Relecture de L1329 : compter les runs du journal disait « 4 sur 3 »
 * d'une machine à qui le moteur en comptait 2 (un run répondu puis fini sans ligne qui le ferme).
 */
const enginePlacesText = (engine: EngineSeen | null | undefined, now?: number): string | null => {
  if (!engine?.actif || !engine.places?.length) return null
  const last = Math.max(...engine.places.map(p => p.at))
  // moteur suspendu ou hors fenêtre : sa boucle vit, plus aucun relevé n'est écrit ; celui d'un autre jour dit son jour
  return `places du moteur relevées ${whenOf(last, now ?? last)}, avant ses lancements : ${engine.places.map(p => placeText(p, last)).join(' · ')}`
}

/** Ce qui accompagne les créneaux d'ici quand un moteur vit sans relevé lisible de ses places : ils ne valent que pour cette machine ; vide sinon. */
export const placesUnknown = (engine: EngineSeen | null | undefined): string =>
  engine?.actif && !engine.places?.length ? 'cette machine seule ; pas de relevé des places du moteur' : ''

/** Ce qui suit « N sur M » : L802 (D-30), le plafond du lead quand il s'est borné sous le réglage ; L1329, des places du moteur inconnues. */
export const capNote = (cap: number, setting: number, engine: EngineSeen | null | undefined): string => {
  const unknown = placesUnknown(engine)
  return `${setting > cap ? ` (plafond du lead, réglage ${setting})` : ''}${unknown && ` (${unknown})`}`
}

/** La ligne des créneaux quand un moteur vit, dans la bande comme dans `/hud panneau` : ses places, puis les runs d'ici et les sessions du lead. */
export const engineSlotsLine = (engine: EngineSeen | null | undefined, localRuns: number, held: number, now?: number): string | null => {
  const places = enginePlacesText(engine, now)
  if (!places) return null
  return [places, ...(localRuns > 0 ? [`runs cadence run : ${localRuns}`] : []), ...(held > 0 ? [`sessions du lead : ${held}`] : [])].join(' · ')
}
