import type { EnCours, PublicationTenue } from '../types'
import { lotLabel, lotsOf } from './format'

// L956 (D-49) : ce qui tient un dépôt hors des cadence run — une publication ouverte ou le banc —, dit par la bande et par « Bloquants » du panneau
// cadence dans les mots du tour (`tenueTexte` de src/repo/tenue.ts, recopiée : le mod ne dépend pas de cadence) : « cadence tenu par la publication 2.0.21
// (depuis 15:19, porte a1b2c3d) · bloqué : aucun run neuf · en cours : … ». Les publications viennent du collecteur (COLLECTOR, collect.ts), le banc de
// `en-cours.json` (BANC_READER), que seul un passage vivant fait lire.

const PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** « 15:19 », l'heure de Paris d'une date ISO ; « ? » si elle est illisible. */
const heureParis = (iso: string): string => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? PARIS.format(t) : '?'
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Les publications ouvertes rendues par le collecteur ; une entrée de forme étrange est écartée. */
export const parsePublications = (raw: unknown): PublicationTenue[] =>
  (Array.isArray(raw) ? raw : []).flatMap(p => {
    if (!isRecord(p) || !['projet', 'version', 'since', 'etape'].every(k => typeof p[k] === 'string')) return []
    const runs = (Array.isArray(p.runs) ? p.runs : [])
      .filter(isRecord)
      .flatMap(r => (typeof r.id === 'string' ? [{ id: r.id, lot: typeof r.lot === 'string' ? r.lot : null, ...lotsOf(r.lots) }] : []))
    const portes = (Array.isArray(p.portes) ? p.portes : []).filter((x): x is string => typeof x === 'string')
    return [{ projet: p.projet as string, version: p.version as string, since: p.since as string, etape: p.etape as string, runs, portes }]
  })

/**
 * Un dépôt tenu : le projet, le titre (« cadence tenu par la publication 2.0.21 (depuis 15:19, porte a1b2c3d) »), ce qui reste bloqué et ce qui
 * tourne ; `text`, la ligne entière.
 */
export type Tenue = { projet: string; titre: string; detail: string; text: string }

const tenue = (projet: string, titre: string, enCours: string[]): Tenue => {
  const detail = `bloqué : aucun run neuf${enCours.length ? ` · en cours : ${enCours.join(', ')}` : ''}`
  return { projet, titre, detail, text: `${titre} · ${detail}` }
}

/** Les dépôts tenus : chaque publication ouverte, puis le banc en cours (il tient le dépôt de cadence, celui que mesure `cadence2 bench`). */
export const tenues = (publications: readonly PublicationTenue[], banc: EnCours | null): Tenue[] => [
  ...publications.map(p =>
    tenue(p.projet, `${p.projet} tenu par la publication ${p.version} (depuis ${heureParis(p.since)}, ${p.etape})`, [
      ...p.runs.map(r => `run ${r.id}${r.lot ? ` (${lotLabel(r)})` : ''}`),
      ...p.portes,
    ]),
  ),
  ...(banc ? [tenue('cadence', `cadence tenu par le banc ${banc.run} (depuis ${heureParis(banc.debut)}, ${banc.phase})`, [])] : []),
]
