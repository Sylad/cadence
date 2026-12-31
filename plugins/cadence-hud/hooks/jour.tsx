import { atom, read, update } from 'claude-code'
import type { ClientElements, EngineInterface } from 'claude-code'

// L1186 (D-69) : le compteur du jour du dossier lead dans la bande — « aujourd'hui, en lots : livrés au plan N · clos au plan M · poussés sur le distant K · … »
// (+ « conformes en attente de push : P »). La ligne vient telle quelle de `cadence lead jour <dossier> --json` (champ `ligne`) : la bande ne la recompose
// pas, elle dit les mêmes chiffres que la CLI et que l'en-tête de la salle des machines. Exception voulue à D-1 (la bande ne montre que le travail en cours).

/** Une lecture par minute au plus : la commande lit le plan et deux `git log` de chaque projet. */
export const JOUR_REFRESH_MS = 60_000

/** Le dernier compteur lu : sa ligne, le jour qu'il compte, le dossier demandé et l'instant de la lecture. */
export interface JourLu {
  ligne: string
  jour: string
  dossier: string
  at: number
}

const JOUR = /^\d{4}-\d{2}-\d{2}$/

/** Lit la sortie de `cadence lead jour --json` ; toute autre forme (tableau d'un autre appel, champ absent) est une erreur, jamais un compteur faux. */
export const parseJour = (stdout: string, dossier: string, at: number): JourLu => {
  const v: unknown = JSON.parse(stdout)
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('compteur du jour illisible')
  const { ligne, jour } = v as { ligne?: unknown; jour?: unknown }
  if (typeof ligne !== 'string' || !ligne.startsWith('aujourd') || typeof jour !== 'string' || !JOUR.test(jour)) throw new Error('compteur du jour illisible')
  return { ligne: ligne.split('\n')[0]!, jour, dossier, at }
}

/** Le jour local d'un instant (AAAA-MM-JJ). */
export const jourDe = (at: number): string => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const heure = (at: number): string => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * La ligne de la bande, ou rien. Rien sans lecture réussie (cadence absent ou trop ancien : pas de ligne plutôt qu'un zéro), rien pour le compteur d'un
 * autre dossier (session rechargée ailleurs) ou d'un autre jour (passé minuit : les chiffres d'hier ne sont pas ceux d'aujourd'hui). La dernière lecture
 * a échoué : la valeur d'avant reste, avec l'heure où elle a été lue.
 */
export const texteJour = (lu: JourLu | null, echec: boolean, dossier: string | undefined, now: number): string | null => {
  if (!lu || lu.dossier !== dossier || lu.jour !== jourDe(now)) return null
  return echec ? `${lu.ligne} · lu à ${heure(lu.at)}` : lu.ligne
}

/** L'heure de relire : jamais lu, ou une minute passée depuis la dernière demande. */
export const jourDue = (lastAt: number | undefined, now: number): boolean => lastAt === undefined || now - lastAt >= JOUR_REFRESH_MS

/** Le dernier compteur lu, et si la dernière lecture a échoué (état du mod : survit à un rechargement à chaud). */
const jourLu = atom({ plugin: 'cadence-hud', key: 'jourLu' } as const, null)
const jourEchec = atom({ plugin: 'cadence-hud', key: 'jourEchec' } as const, false)

/** L'état du compteur d'une instance du mod : une lecture en vol au plus, l'instant de la dernière demande, la génération (une par session.start). */
export const jourCounter = () => ({ isCounting: false, lastAt: undefined as number | undefined, gen: 0 })
type JourCounter = ReturnType<typeof jourCounter>

/** À chaque session.start : la réponse d'une lecture lancée avant (autre dossier) n'écrira rien, elle écraserait la plus récente ; relecture tout de suite. */
export const resetJour = (c: JourCounter) => {
  c.gen++
  c.lastAt = undefined
}

/**
 * Relit le compteur, hors du rafraîchissement (un `cadence` lent ne retarde pas la bande) : à la minute, une lecture en vol au plus. Un échec garde la
 * dernière valeur (la ligne dit alors l'heure de sa lecture) ; cadence absent : jamais de valeur, pas de ligne.
 */
export async function refreshJour($: EngineInterface, c: JourCounter, folder: string | undefined, at: number): Promise<void> {
  if (!folder || c.isCounting || !jourDue(c.lastAt, at)) return
  c.isCounting = true
  c.lastAt = at
  const mine = c.gen
  try {
    const r = await $.process.run(['cadence', 'lead', 'jour', folder, '--json'], { timeoutMs: 20_000 })
    if (r.exitCode !== 0) throw new Error(`cadence lead jour : code ${r.exitCode}`)
    const lu = parseJour(r.stdout, folder, at)
    if (mine !== c.gen) return
    await update($, jourLu, () => lu)
    await update($, jourEchec, () => false)
  } catch {
    // le délai peut tomber après le déchargement du module : l'écriture est refusée, il n'y a plus rien à dire
    if (mine === c.gen) await update($, jourEchec, () => true).catch(() => undefined)
  } finally {
    c.isCounting = false
  }
}

/** Lit l'état une fois (avec les autres lectures du rendu) ; rend de quoi composer la ligne du dossier et de l'instant du rendu. */
export async function readJour($: EngineInterface): Promise<(dossier: string | undefined, now: number) => string | null> {
  const [lu, echec] = await Promise.all([read($, jourLu), read($, jourEchec)])
  return (dossier: string | undefined, now: number) => texteJour(lu, echec, dossier, now)
}

/** La ligne grise de la bande, sous les lignes « ⏸ » ; rien sans texte. Elle passe à la ligne : coupée en bout, ses derniers chiffres disparaissaient (L1329). */
export const jourRow = (Text: ClientElements['Text'], text: string | null) => (text ? (
  <Text key="jour" color="subtle" wrap="wrap">
    {text}
  </Text>
) : null)
