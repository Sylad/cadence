import type { EngineSeen } from '../types'

// L1329 (D-143) : les places du moteur de lots, par machine, dites par la ligne des créneaux de la bande et par `/hud panneau`. Vécu 31-12 à 09 h 35 : 7 runs
// sur trois machines, places 3/3/2, et la bande disait « 2 sur 5 » de cette seule machine.

/**
 * « places du moteur : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2 » quand un moteur de lots vit ; null sans moteur vivant, ou sans relevé
 * lisible (placesUnknown le dit). Les places sont celles que le moteur remplit ; les prises, les runs que la bande montre : ceux du moteur et des relevés,
 * plus, sur cette machine, ses runs de `cadence run`. État du moteur illisible : « ? », on ne sait pas.
 */
export const enginePlacesText = (engine: EngineSeen | null | undefined, localRuns: number): string | null => {
  if (!engine?.actif || !engine.places?.length) return null
  const taken = (m: string) => engine.runs.filter(r => r.machine.toLowerCase() === m).length + (m === engine.ici ? localRuns : 0)
  return `places du moteur : ${engine.places.map(p => `${p.machine} ${engine.illisible ? '?' : taken(p.machine.toLowerCase())} sur ${p.places}`).join(' · ')}`
}

/** Ce qui accompagne les créneaux d'ici quand un moteur vit sans relevé lisible de ses places : ils ne valent que pour cette machine ; vide sinon. */
export const placesUnknown = (engine: EngineSeen | null | undefined): string =>
  engine?.actif && !engine.places?.length ? 'cette machine seule ; pas de relevé des places du moteur' : ''

/** Ce qui suit « N sur M » : L802 (D-30), le plafond du lead quand il s'est borné sous le réglage ; L1329, des places du moteur inconnues. */
export const capNote = (cap: number, setting: number, engine: EngineSeen | null | undefined): string => {
  const unknown = placesUnknown(engine)
  return `${setting > cap ? ` (plafond du lead, réglage ${setting})` : ''}${unknown && ` (${unknown})`}`
}

/** La ligne des créneaux quand un moteur vit : ses places, puis les runs d'ici si le relevé ne nomme pas cette machine, puis les sessions du lead. */
export const engineSlotsLine = (engine: EngineSeen | null | undefined, localRuns: number, held: number): string | null => {
  const places = enginePlacesText(engine, localRuns)
  if (!places) return null
  const counted = engine?.places?.some(p => p.machine.toLowerCase() === engine.ici)
  return [places, ...(localRuns > 0 && !counted ? [`runs cadence run : ${localRuns}`] : []), ...(held > 0 ? [`sessions du lead : ${held}`] : [])].join(' · ')
}
