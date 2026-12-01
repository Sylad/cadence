import { expect } from 'claude-code/testing'
import { test } from './kit'

import { cycleOf, cycleSegments, cycleText } from '../hooks/cycle'
import type { Stage } from '../hooks/cycle'
import { buildPanel } from '../hooks/lots'
import type { PanelLot } from '../hooks/lots'
import type { LotsRow, TourLot } from '../types'

const names = (c: readonly Stage[]) => c.map(s => `${s.state}:${s.label}`)

test('L413 R8 — un lot en cours au plan n’a la frise du plan que quand sa revue est posée (sans revue, rien ne s’est passé à montrer) ; un lot à faire n’en a pas', () => {
  expect(cycleOf({ reviewed: false, doing: true })).toEqual([])
  expect(names(cycleOf({ reviewed: true, doing: true }))).toEqual(['done:revue posée', 'current:clos', 'todo:livré'])
  expect(cycleOf({ reviewed: true, doing: false })).toEqual([])
  expect(cycleOf({ reviewed: false, doing: false })).toEqual([])
  expect(cycleOf(undefined)).toEqual([])
})

test('L413 R10 — le texte de la frise : glyphe et nom de chaque étape ; l’étape courante en gras', () => {
  const c = cycleOf({ reviewed: true, doing: true })
  expect(cycleText(c, 400)).toBe('✔ revue posée → ▶ clos → ○ livré')
  const segs = cycleSegments(c, 400)
  expect(segs.find(s => s.text === '▶ clos')).toMatchObject({ bold: true })
  expect(segs.find(s => s.text === '✔ revue posée')).not.toMatchObject({ bold: true })
})

test('L413 R11 — trop étroite, la frise replie les étapes faites en « ✔ n » et garde l’étape courante entière ; trop étroite encore, elle ne dépasse jamais la largeur', () => {
  const c: Stage[] = [
    { label: 'un', state: 'done' },
    { label: 'deux', state: 'done' },
    { label: 'trois', state: 'current' },
    { label: 'quatre', state: 'todo' },
  ]
  const wide = cycleText(c, 400)
  const narrow = cycleText(c, wide.length - 1)
  expect(narrow).toBe('✔ 2 → ▶ trois → ○ quatre')
  for (const w of [60, 20, 5, 1]) expect(cycleText(c, w).length, `${w} colonnes`).toBeLessThanOrEqual(w)
  expect(cycleText(c, 0)).toBe('')
  // encore trop étroite : les flèches deviennent des espaces, toutes les étapes restent
  const tight = cycleText(c, narrow.length - 1)
  expect(tight).toBe('✔ 2 ▶ trois ○ quatre')
  // une seule étape faite se replie aussi quand c'est elle qui fait tenir la frise
  const one = cycleOf({ reviewed: true, doing: true })
  expect(cycleText(one, cycleText(one, 400).length - 1)).toBe('✔ 1 → ▶ clos → ○ livré')
  // rien de fait : rien à replier, la frise est coupée à la largeur
  const fresh: Stage[] = [{ label: 'une étape au nom bien long', state: 'current' }, { label: 'la suivante', state: 'todo' }]
  expect(cycleText(fresh, 20).length).toBeLessThanOrEqual(20)
  expect(cycleText(fresh, 20).endsWith('…')).toBe(true)
})

// ── dans le panneau ────────────────────────────────────────────────────────────────────────────────────────

const lot = (id: string, status: 'todo' | 'doing', extra: Partial<TourLot> = {}): TourLot => ({ id, title: `Titre ${id}`, status, after: [], ...extra })
const rows = (lots: TourLot[]): LotsRow[] => [{ project: 'ol', lots }]
const lotLines = (panel: ReturnType<typeof buildPanel>) => panel.lines.filter((l): l is PanelLot => l.kind === 'lot')

test('L413 R12 — dans le panneau, un lot tenu en cours par le plan, revue posée, porte sa frise ; un lot à faire, une sous-tâche et un lot en cours sans revue posée n’en portent pas', () => {
  const tour = rows([lot('L1', 'doing', { reviewed: true }), lot('L2', 'todo', { reviewed: true }), lot('L1/1', 'doing', { parent: 'L1' }), lot('L9', 'doing')])
  const panel = buildPanel({ rows: tour, columns: 160, height: 40, views: { 'open:ol#L1': true } })
  const by = (id: string) => lotLines(panel).find(l => l.id === id)!
  expect(by('L1').cycle?.map(s => s.text).join(' → ')).toBe('✔ revue posée → ▶ clos → ○ livré')
  expect(by('L2').cycle).toBeUndefined()
  expect(by('L1/1').cycle).toBeUndefined()
  expect(by('L9').cycle).toBeUndefined()
})

test('L413 R13 — la ligne de frise prend une ligne de plus dans la hauteur du panneau : la coupe « … +N lots » la compte', () => {
  const tour = rows([lot('L1', 'doing', { reviewed: true }), lot('L2', 'doing', { reviewed: true }), lot('L3', 'doing', { reviewed: true })])
  // chaque lot en cours dont la revue est posée porte la frise du plan : 1 projet + 3 × 2 lignes + le pied et le titre = 9
  const tall = buildPanel({ rows: tour, columns: 120, height: 9 })
  expect(lotLines(tall).length).toBe(3)
  expect(tall.more).toBe(0)
  expect(buildPanel({ rows: tour, columns: 120, height: 8 }).more).toBeGreaterThan(0)
  // la même hauteur sans frise (lots à faire) montre les trois lots
  expect(lotLines(buildPanel({ rows: rows([lot('L1', 'todo'), lot('L2', 'todo'), lot('L3', 'todo')]), columns: 120, height: 8 })).length).toBe(3)
})

test('L413 R14 — la frise tient dans la largeur du corps moins le retrait du titre', () => {
  const tour = rows([lot('L1', 'doing', { reviewed: true })])
  for (const columns of [120, 40, 30, 20]) {
    const line = lotLines(buildPanel({ rows: tour, columns, height: 40 }))[0]!
    const width = line.cycle!.reduce((n, s) => n + s.sep.length + s.text.length, 0)
    expect(width, `${columns} colonnes`).toBeLessThanOrEqual(columns - line.idWidth - 2)
  }
})
