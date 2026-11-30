import { expect } from 'claude-code/testing'
import { test } from './kit'

import { estClos } from '../hooks/lots'
import type { LotsRow } from '../types'

test('R4 probe — estClos : absent, vide, id inconnu', () => {
  expect(estClos(undefined, 'L1')).toBe(false)
  expect(estClos([], 'L1')).toBe(false)
  expect(estClos([{ id: 'L10', finished: 'x' }] as LotsRow['closed'], 'L1')).toBe(false)
})
