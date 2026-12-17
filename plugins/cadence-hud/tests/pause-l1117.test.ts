import { expect } from 'claude-code/testing'
import { test } from './kit'

import { parseLotsBoard, projectDetail } from '../hooks/lots'
import { ligneDetail } from '../hooks/repartition'
import type { LotsRow, TourLot } from '../types'

// ── L1117 : un projet en pause dans priority: (« - projet: pause ») le dit au panneau — avant, seul son repli le montrait, et le moteur y lançait des runs ──

const lot = (id: string): TourLot => ({ id, title: `Titre ${id}`, status: 'todo', after: [] }) as TourLot
const progress = { done: 1, doing: 0, todo: 2, added7: 0 }

test('L1117 — parseLotsBoard garde paused (vrai seulement) ; absent d’un cadence plus ancien', () => {
  const b = parseLotsBoard(JSON.stringify([
    { project: 'disco', paused: true, lots: [] },
    { project: 'alpha', lots: [] },
    { project: 'beta', paused: 'oui', lots: [] },
  ]))
  expect(b.rows.map(r => r.paused ?? false)).toEqual([true, false, false])
})

test('L1117 — l’ordre des projets et la ligne de l’arbre disent « en pause » en tête ; un projet actif ne change pas', () => {
  const pause: LotsRow = { project: 'disco', paused: true, lots: [lot('L8'), lot('L11')], progress }
  const actif: LotsRow = { project: 'alpha', lots: [lot('L1')], progress }
  expect(projectDetail(pause)).toBe('en pause · 2 lots non clos')
  expect(projectDetail(actif)).toBe('1 lot non clos')
  expect(projectDetail({ project: 'x', paused: true, error: 'plan illisible' })).toBe('en pause · illisible')
  expect(ligneDetail({ count: 2, doing: 0, folded: true }, pause)).toBe('en pause · 2 lots non clos · 0 en cours')
  expect(ligneDetail({ count: 1, doing: 0 }, actif)).toBe('1 lot non clos')
})
