import { expect } from 'claude-code/testing'
import { test } from './kit'

import { decisionsOf } from '../hooks/decisions'

// L855 (retrait des vagues R6) : le filtre des lots retirés d'une vague (--drop) est parti avec les décisions de vague ; reste ce qu'il ne devait pas toucher.

test('L545 probe — le retrait ne touche pas les livraisons en échec', () => {
  const d = decisionsOf([{ project: 'ol', day: '2026-10-27', sha: 'abc1234', reason: 'CI' }])
  expect(d.map(x => x.kind)).toEqual(['livraison'])
})
