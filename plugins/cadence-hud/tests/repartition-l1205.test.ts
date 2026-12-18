import { expect } from 'claude-code/testing'
import { test } from './kit'

import { besoinArbre, buildPanel } from '../hooks/lots'
import type { Panel, PanelInput } from '../hooks/lots'
import { pasLaPlace, repartition } from '../hooks/repartition'
import type { LotsRow, TourLot } from '../types'

// ── L1205 : suite de L1171 (second avis Codex) — l'ordre des projets ne fait pas disparaître un projet déplié, les barres des projets finis ne cèdent pas à « Pas la place » ──

const SANS_BLOC = { banc: 0, decisions: 0, livraisons: 0 }
const lot = (id: string, status: 'todo' | 'doing' = 'todo'): TourLot => ({ id, title: 'T', status, after: [] }) as TourLot
const projet = (name: string, n: number, doing = 0): LotsRow =>
  ({ project: name, lots: Array.from({ length: n }, (_, k) => lot(`${name}L${k}`, k < doing ? 'doing' : 'todo')), progress: { done: 1, doing, todo: n - doing, added7: 0 } }) as LotsRow
const fini = (name: string): LotsRow => ({ project: name, lots: [], progress: { done: 3, doing: 0, todo: 0, added7: 0 } }) as LotsRow

/** Ce que dessine le panneau pour `corps` lignes, comme register.tsx : la répartition, puis l'arbre (sans l'ordre : chaque projet fini a sa ligne). */
const dessin = (corps: number, input: Omit<PanelInput, 'height'>, client = true): { ordered: boolean; panel: Panel; manque: string | undefined } => {
  const r = repartition(corps, input, SANS_BLOC, client)
  const panel = buildPanel({ ...input, height: corps - (r.ordered ? r.orderNeed : 0), finis: !r.ordered })
  return { ordered: r.ordered, panel, manque: pasLaPlace(panel, input.rows) }
}
/** Les projets de l'arbre qui montrent au moins un de leurs lots. */
const avecUnLot = (panel: Panel): string[] => {
  const out = new Set<string>()
  let courant = ''
  for (const l of panel.lines) {
    if (l.kind === 'project') courant = l.name
    else if (l.kind === 'lot') out.add(courant)
  }
  return [...out]
}
const projets = (panel: Panel): string[] => panel.lines.flatMap(l => (l.kind === 'project' ? [l.name] : []))

const SIX = Array.from({ length: 6 }, (_, i) => projet(`p${i}`, 21))

test('L1205 (Codex 1) — 19 lignes, six projets de 21 lots : déplier p0 puis p1 ne fait pas disparaître p1 ; chacun garde un lot', () => {
  const { ordered, panel } = dessin(19, { rows: SIX, columns: 100, folds: { p0: false, p1: false } })
  expect(avecUnLot(panel)).toEqual(['p0', 'p1'])
  expect(projets(panel)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5'])
  // l'ordre des projets lui coûterait p1 (preuve Codex : « p0 L0 L1 L2 + p2 p3 p4 p5 ») : il ne vient pas
  expect(ordered).toBe(false)
})

test('L1205 (Codex 1) — l’autre côté : p1 replié, ou panneau assez haut pour les deux, l’ordre des projets garde sa place', () => {
  // p1 replié : il n'a pas de lot à perdre, l'ordre vient (preuve Codex : « true true p0 L0 L1 + p1 … »)
  const replie = dessin(19, { rows: SIX, columns: 100, folds: { p0: false, p1: true } })
  expect(replie.ordered).toBe(true)
  expect(avecUnLot(replie.panel)).toEqual(['p0'])
  expect(projets(replie.panel)).toContain('p1')
  // p0 et p1 dépliés dans 30 lignes : les deux gardent un lot avec l'ordre, il vient
  const haut = dessin(30, { rows: SIX, columns: 100, folds: { p0: false, p1: false } })
  expect(haut.ordered).toBe(true)
  expect(avecUnLot(haut.panel)).toEqual(['p0', 'p1'])
})

test('L1205 (Codex 1) — la règle tient aux projets que la personne a dépliés : déplié par défaut et coupé en fin d’arbre, il est compté sous l’ordre qui montre sa barre', () => {
  // six projets de 4 lots, dépliés par défaut (≤ FOLD_ABOVE) : l'ordre vient, l'arbre coupé compte le reste (le cas des seize projets de L1171)
  const petits = Array.from({ length: 6 }, (_, i) => projet(`q${i}`, 4))
  const defaut = dessin(19, { rows: petits, columns: 100 })
  expect(defaut.ordered).toBe(true)
  expect(defaut.panel.more).toBeGreaterThan(0)
  const coupes = petits.map(r => r.project).filter(p => !avecUnLot(defaut.panel).includes(p))
  expect(coupes.length).toBeGreaterThan(0)
  // les mêmes, dépliés par la personne : sans l'ordre, q2 montre ses lots (les autres leur ligne et leur barre) ; l'ordre les lui retirerait, il ne vient pas
  const folds = Object.fromEntries(petits.map(r => [r.project, false]))
  const deplies = dessin(19, { rows: petits, columns: 100, folds })
  const sans = buildPanel({ rows: petits, columns: 100, folds, height: 19, finis: true })
  expect(coupes.filter(p => avecUnLot(sans).includes(p))).toEqual(['q2'])
  expect(projets(sans)).toEqual(petits.map(r => r.project))
  expect(deplies.ordered).toBe(false)
  // un projet déplié par la personne qui n'a pas de lot même sans l'ordre ne le retire pas : trois de 21 lots dépliés dans 21 lignes
  const trois = { rows: SIX, columns: 100, folds: { p0: false, p1: false, p2: false } }
  const sansTrois = avecUnLot(buildPanel({ ...trois, height: 21, finis: true }))
  const { ordered, panel } = dessin(21, trois)
  if (ordered) for (const p of sansTrois) expect([p, avecUnLot(panel).includes(p)]).toEqual([p, true])
})

const QUATORZE = Array.from({ length: 14 }, (_, i) => fini(`p${i}`))

test('L1205 (Codex 2) — 18 lignes, quatorze projets clos et un projet à trois lots libres : les quatorze barres et le projet, jamais « Pas la place »', () => {
  const rows = [projet('a', 3), ...QUATORZE]
  const { ordered, panel, manque } = dessin(18, { rows, columns: 100 })
  expect(ordered).toBe(false)
  expect(manque).toBeUndefined()
  expect(projets(panel)).toEqual(['a', ...QUATORZE.map(r => r.project)])
  expect(panel.lines.filter(l => l.kind === 'project' && l.clos)).toHaveLength(14)
  expect(panel.closHors).toBe(0)
  expect(panel.more).toBe(3) // les trois lots de a, comptés dans la ligne de ce qui manque
})

test('L1205 (Codex 2) — le projet à lots après les quatorze clos, ou 15 clos de plus que la place : les barres qui tiennent restent, ce qui manque est compté', () => {
  // a en dernier : il garde aussi sa ligne
  const apres = dessin(18, { rows: [...QUATORZE, projet('a', 3)], columns: 100 })
  expect(apres.manque).toBeUndefined()
  expect(projets(apres.panel)).toEqual([...QUATORZE.map(r => r.project), 'a'])
  // 15 clos puis a : 16 lignes de projet pour 15 places ; la dernière cède et est comptée, les barres restent avec « Pas la place » sous elles
  const quinze = [...QUATORZE, fini('p14')]
  const trop = dessin(18, { rows: [...quinze, projet('a', 3)], columns: 100 })
  expect(trop.panel.lines).toHaveLength(15)
  expect(trop.panel.lines.every(l => l.kind === 'project' && l.clos)).toBe(true)
  expect(trop.manque).toBe('Pas la place de montrer un lot (+1 projet ouvert non affiché) : agrandir le panneau.')
  expect(trop.panel.more).toBe(3) // les trois lots de a, comptés une fois (pas une de plus pour sa ligne retirée)
  // a d'abord : a et quatorze barres, la quinzième comptée
  const avant = dessin(18, { rows: [projet('a', 3), ...quinze], columns: 100 })
  expect(avant.manque).toBeUndefined()
  expect(projets(avant.panel)).toEqual(['a', ...QUATORZE.map(r => r.project)])
  expect(avant.panel.closHors).toBe(1)
})

test('L1205 — assez de place (20 lignes) : le projet a montre ses lots avec les quatorze barres', () => {
  const { panel, manque } = dessin(20, { rows: [projet('a', 3), ...QUATORZE], columns: 100 })
  expect(manque).toBeUndefined()
  expect(avecUnLot(panel)).toEqual(['a'])
  expect(panel.lines.filter(l => l.kind === 'project' && l.clos)).toHaveLength(14)
})

test('L1205 — pasLaPlace compte les lots en cours et les projets clos que l’arbre ne montre pas, pas ceux qu’il montre', () => {
  const rows = [projet('a', 3, 2), ...QUATORZE]
  // trop court pour un lot : rien ne tient, tout est compté
  const vide = buildPanel({ rows, columns: 100, height: 2, finis: true })
  expect(vide.lines).toHaveLength(0)
  expect(pasLaPlace(vide, rows)).toBe('Pas la place de montrer un lot (+2 lots en cours non affichés · +1 projet ouvert non affiché · +14 projets tous clos non affichés) : agrandir le panneau.')
  // l'ordre dessiné : les projets clos n'ont pas de ligne dans l'arbre, ils ne sont pas comptés
  const ordonne = buildPanel({ rows, columns: 100, height: 2 })
  expect(pasLaPlace(ordonne, rows)).toBe('Pas la place de montrer un lot (+2 lots en cours non affichés) : agrandir le panneau.')
  // un lot montré : rien à dire
  expect(pasLaPlace(buildPanel({ rows, columns: 100, height: 30, finis: true }), rows)).toBeUndefined()
  // aucun lot non clos dans le dossier : « Aucun lot » se dit ailleurs
  expect(pasLaPlace(buildPanel({ rows: QUATORZE, columns: 100, height: 2, finis: true }), QUATORZE)).toBeUndefined()
})

test('L1205 — un lot en cours à montrer d’abord (L712) : sans l’ordre, la ligne de chaque projet passe juste après lui, avant les autres lots ; avec l’ordre, comme avant', () => {
  // b (trois lots libres) puis d (un lot en cours) : la coupe en ordre manquerait le lot en cours de d, la coupe « en cours d'abord » joue
  const rows = [projet('b', 3), projet('d', 5, 1)]
  const sans = buildPanel({ rows, columns: 100, height: 6, finis: true })
  expect(sans.lines.map(l => (l.kind === 'project' ? l.name : l.kind === 'lot' ? l.id : '+'))).toEqual(['b', 'd', 'dL0'])
  expect(sans.enCours).toBe(0)
  const avec = buildPanel({ rows, columns: 100, height: 6 })
  expect(avec.lines.map(l => (l.kind === 'project' ? l.name : l.kind === 'lot' ? l.id : '+'))).toEqual(['d', 'dL0', 'dL1'])
})

test('L1205 — besoinArbre : sans l’ordre, la ligne de chaque projet que les lots en cours n’amènent pas ; avec l’ordre, seulement eux', () => {
  const rows = [projet('d', 5, 1), projet('b', 3), projet('c', 3)]
  // d et son lot en cours (2), la ligne qui compte le reste et le cadre (3) ; sans l'ordre, b et c en plus
  expect(besoinArbre({ rows, columns: 100 }, 100)).toBe(5)
  expect(besoinArbre({ rows, columns: 100, finis: true }, 100)).toBe(7)
  // un projet fini compte des deux côtés de `finis` comme avant (L1171) : sa ligne n'existe que sans l'ordre
  expect(besoinArbre({ rows: [...rows, fini('f')], columns: 100, finis: true }, 100)).toBe(8)
  // sans lot en cours : la première ligne (b et son lot), puis c sans l'ordre
  const libres = [projet('b', 3), projet('c', 3)]
  expect(besoinArbre({ rows: libres, columns: 100 }, 100)).toBe(5)
  expect(besoinArbre({ rows: libres, columns: 100, finis: true }, 100)).toBe(6)
})
