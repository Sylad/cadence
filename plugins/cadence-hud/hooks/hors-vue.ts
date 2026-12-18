import type { Panel } from './lots'

/** La ligne qui dit ce que le panneau ne montre pas (L712) : « … +2 lots en cours non affichés · +5 lots de plus », ou « … +5 lots de plus » quand tous les lots en cours sont là. */
export const horsVue = (p: Pick<Panel, 'more' | 'enCours'> & Partial<Pick<Panel, 'closHors' | 'projetsHors'>>): string => {
  const s = (n: number) => (n > 1 ? 's' : '')
  const reste = Math.max(0, p.more - p.enCours)
  const clos = p.closHors ?? 0 // L1171 : les projets sans lot non clos dont la ligne n'a pas tenu
  const { ouverts = 0, illisibles = 0 } = p.projetsHors ?? {} // L1119 : les projets à lots non clos (« ouverts », jamais « en cours », l'alarme des lots en cours de L712) ou illisibles dont la ligne n'a pas tenu
  return `… ${[
    p.enCours > 0 ? `+${p.enCours} lot${s(p.enCours)} en cours non affiché${s(p.enCours)}` : '',
    reste > 0 ? `+${reste} lot${s(reste)} de plus` : '',
    ouverts > 0 ? `+${ouverts} projet${s(ouverts)} ouvert${s(ouverts)} non affiché${s(ouverts)}` : '',
    illisibles > 0 ? `+${illisibles} projet${s(illisibles)} illisible${s(illisibles)} non affiché${s(illisibles)}` : '',
    clos > 0 ? `+${clos} projet${s(clos)} tous clos non affiché${s(clos)}` : '',
  ].filter(Boolean).join(' · ')}`
}
