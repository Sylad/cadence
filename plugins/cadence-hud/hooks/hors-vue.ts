import type { Panel } from './lots'

type Hors = Pick<Panel, 'more' | 'enCours'> & Partial<Pick<Panel, 'closHors' | 'projetsHors' | 'dossierHors'>>

const s = (n: number) => (n > 1 ? 's' : '')

/**
 * Ce que le panneau ne montre pas, du plus long au plus court (revue L1119, second avis Codex : à 86 colonnes, le compte des projets ouverts poussait celui des
 * projets tous clos hors de la ligne, coupé par `truncate-end`). Chaque forme garde les lots en cours en tête (l'alarme de L712) et dit chaque compte avec son état :
 * aucune ne fusionne deux états en un total (2e revue, Codex 1 : à 60 colonnes, 5 ouverts et 7 clos se lisaient comme 6 et 6, « 12 projets »). Deux entrées
 * différentes ne donnent donc jamais la même forme ; un compte nul ne s'écrit pas.
 */
export const formesHors = (p: Hors): string[] => {
  const reste = Math.max(0, p.more - p.enCours)
  const clos = p.closHors ?? 0 // L1171 : les projets sans lot non clos dont la ligne n'a pas tenu
  const { ouverts = 0, illisibles = 0 } = p.projetsHors ?? {} // L1119 : les projets à lots non clos (« ouverts », jamais « en cours », l'alarme des lots en cours de L712) ou illisibles dont la ligne n'a pas tenu
  const dossier = (p.dossierHors ?? 0) > 0 // la ligne d'erreur du cadence.yaml du dossier, qui n'est pas un projet (2e revue, Claude 2)
  const projets = ouverts + illisibles + clos
  const liste = (xs: string[], sep = ' · ') => xs.filter(Boolean).join(sep)
  const etats = (ouvMot: string, illMot: string, closMot: string) =>
    liste([ouverts > 0 ? `${ouverts} ${ouvMot}` : '', illisibles > 0 ? `${illisibles} ${illMot}` : '', clos > 0 ? `${clos} ${closMot}` : ''], ', ')
  const mots = (closMot: string) => etats(`ouvert${s(ouverts)}`, `illisible${s(illisibles)}`, closMot)
  const lots = (enCours: string, autres: boolean) =>
    liste([
      p.enCours > 0 ? `${p.enCours} ${enCours}` : '',
      reste > 0 ? `${reste} ${autres && p.enCours > 0 ? `autre${s(reste)} ` : ''}lot${s(reste)}` : '',
      dossier ? 'cadence.yaml illisible' : '',
    ])
  // « hors vue : 2 lots en cours · 4 autres lots · projets : 6 ouverts, 6 tous clos », ou sans lot « projets hors vue : 6 ouverts, 6 tous clos »
  const court = (l: string, e: string) => (l ? `hors vue : ${liste([l, e && `projet${s(projets)} : ${e}`])}` : `projet${s(projets)} hors vue : ${e}`)
  const brefs = lots('en cours', false)
  return [
    liste([
      p.enCours > 0 ? `+${p.enCours} lot${s(p.enCours)} en cours non affiché${s(p.enCours)}` : '',
      reste > 0 ? `+${reste} lot${s(reste)} de plus` : '',
      dossier ? '+1 erreur de cadence.yaml non affichée' : '',
      ouverts > 0 ? `+${ouverts} projet${s(ouverts)} ouvert${s(ouverts)} non affiché${s(ouverts)}` : '',
      illisibles > 0 ? `+${illisibles} projet${s(illisibles)} illisible${s(illisibles)} non affiché${s(illisibles)}` : '',
      clos > 0 ? `+${clos} projet${s(clos)} tous clos non affiché${s(clos)}` : '',
    ]),
    court(lots(`lot${s(p.enCours)} en cours`, true), mots('tous clos')),
    court(brefs, mots('clos')),
    // sans « hors vue » (le « … » ou « Pas la place » le dit), puis en abrégé : les états restent, chacun avec son compte
    liste([brefs, projets > 0 ? `projet${s(projets)} : ${mots('clos')}` : '']),
    liste([brefs, projets > 0 ? `proj. ${etats('ouv.', 'ill.', 'clos')}` : '']),
  ]
}

/** La plus longue forme qui tient dans `largeur` caractères (la plus courte sinon, que `truncate-end` coupe en fin, jamais au début où sont les lots en cours). */
export const compteHors = (p: Hors, largeur = Infinity): string => {
  const f = formesHors(p)
  return f.find(x => x.length <= largeur) ?? f.reduce((a, b) => (b.length < a.length ? b : a))
}

/**
 * La ligne qui dit ce que le panneau ne montre pas (L712) : « … +2 lots en cours non affichés · +5 lots de plus », ou « … +5 lots de plus » quand tous les lots en cours
 * sont là. `columns` : la largeur du panneau ; la ligne prend alors une forme plus courte plutôt que de perdre un compte (revue L1119).
 */
export const horsVue = (p: Hors, columns = Infinity): string => `… ${compteHors(p, columns - 2)}`
