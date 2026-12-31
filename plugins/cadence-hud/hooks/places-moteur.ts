import type { EngineSeen } from '../types'

// L1329 (D-143) : les places du moteur de lots, par machine, dites par la ligne des créneaux de la bande et par `/hud panneau`. Vécu 31-12 à 09 h 35 : 7 runs
// sur trois machines, places 3/3/2, et la bande disait « 2 sur 5 » de cette seule machine.

type Place = NonNullable<EngineSeen['places']>[number]
/** Au-delà, une machine que le dernier passage n'a pas relevée porte sa propre heure. */
const PASS_MS = 10 * 60_000

const clockOf = (at: number): string => `${new Date(at).getHours()} h ${String(new Date(at).getMinutes()).padStart(2, '0')}`
const dayOf = (at: number): string => `${String(new Date(at).getDate()).padStart(2, '0')}-${String(new Date(at).getMonth() + 1).padStart(2, '0')}`

/** « mini-blue 2 sur 2 », avec son heure quand son relevé est plus vieux que le dernier passage (et son jour s'il a changé). */
const placeText = (p: Place, last: number): string => {
  const day = dayOf(p.at) === dayOf(last) ? '' : `le ${dayOf(p.at)} `
  return `${p.machine} ${p.prises} sur ${p.places}${last - p.at > PASS_MS ? ` (${day}à ${clockOf(p.at)})` : ''}`
}

/**
 * « places du moteur à 9 h 33 : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2 » quand un moteur de lots vit ; null sans moteur vivant, ou sans
 * relevé lisible (placesUnknown le dit). Prises et places sont ce que le moteur a noté à son passage, à cette heure : relecture de L1329, compter les runs
 * du journal disait « 4 sur 3 » d'une machine à qui le moteur en comptait 2 (un run répondu puis fini sans ligne qui le ferme).
 */
const enginePlacesText = (engine: EngineSeen | null | undefined): string | null => {
  if (!engine?.actif || !engine.places?.length) return null
  const last = Math.max(...engine.places.map(p => p.at))
  return `places du moteur à ${clockOf(last)} : ${engine.places.map(p => placeText(p, last)).join(' · ')}`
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
export const engineSlotsLine = (engine: EngineSeen | null | undefined, localRuns: number, held: number): string | null => {
  const places = enginePlacesText(engine)
  if (!places) return null
  return [places, ...(localRuns > 0 ? [`runs cadence run : ${localRuns}`] : []), ...(held > 0 ? [`sessions du lead : ${held}`] : [])].join(' · ')
}
