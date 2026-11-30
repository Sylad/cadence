import { expect } from 'claude-code/testing'
import { test } from './kit'

import { buildDecisions, decisionsOf, parseDeliveries } from '../hooks/decisions'
import type { FailedDelivery } from '../types'

// L855 (retrait des vagues R6) : les questions de session, les lots rendus et les verdicts UX venaient des états de vague, que le collecteur ne lit plus ;
// leur commande `cadence orchestrate --resume --wave … --answer` est coupée. « Ce qui attend une décision » ne porte plus que les livraisons en échec.

const failed = (project: string, reason: string, sha = 'abc1234'): FailedDelivery => ({ project, day: '2026-10-29', sha, reason })

test('L412 R4 — une livraison en échec par projet : la dernière raison et le sha court (7 caractères : deliver écrit le sha entier, 40 caractères qui ne laissaient que 6 caractères de raison à 80 colonnes)', () => {
  const all: FailedDelivery[] = [failed('maritime', 'CI en échec'), failed('cadence', 'vérification en échec : GET /healthz → 502', 'b4d4507a82121e94d3d2427dea25759c9d2fafbf')]
  expect(decisionsOf(all)).toEqual([
    { kind: 'livraison', project: 'maritime', text: 'abc1234 · CI en échec (2026-10-29)' },
    { kind: 'livraison', project: 'cadence', text: 'b4d4507 · vérification en échec : GET /healthz → 502 (2026-10-29)' },
  ])
  // à 80 colonnes, la raison se lit (avec le sha entier il n'en restait que 6 caractères) ; à 100, la ligne entière
  const { lines } = buildDecisions(decisionsOf(all.slice(1)), 80, 10)
  expect(lines[1]!.text).toMatch(/^✖ cadence  livraison : b4d4507 · vérification en échec : GET \/healthz → 502 \(20…$/)
  expect(buildDecisions(decisionsOf(all.slice(1)), 100, 10).lines[1]!.text).toBe('✖ cadence  livraison : b4d4507 · vérification en échec : GET /healthz → 502 (2026-10-29)')
})

test('L412 R6 — rien à décider : aucune décision, aucune ligne', () => {
  expect(decisionsOf([])).toEqual([])
  expect(buildDecisions([], 60, 10)).toEqual({ lines: [], more: 0 })
})

test('L412 R8 — le panneau coupe les textes à la largeur et compte les décisions qu’il ne montre pas', () => {
  const many = Array.from({ length: 6 }, (_, i) => failed(`p${i}`, 'x'.repeat(100)))
  const built = buildDecisions(decisionsOf(many), 40, 4)
  expect(built.lines.every(l => l.text.length <= 40)).toBe(true)
  expect(built.lines.length).toBe(4)
  expect(built.more).toBe(4)
  expect(built.lines[3]!.text).toMatch(/\+4 décisions/)
  // deux lignes : le titre et le compte ; tout tient : le titre et une ligne par décision, sans « … »
  const two = decisionsOf([failed('a', 'r'), failed('b', 'r')])
  expect(buildDecisions(two, 80, 2).lines.map(l => [l.text, l.tone])).toEqual([['Ce qui attend une décision (2)', 'title'], ['… +2 décisions de plus', 'subtle']])
  expect(buildDecisions(two, 80, 3).lines.map(l => [l.text, l.tone])).toEqual([
    ['Ce qui attend une décision (2)', 'title'],
    ['✖ a  livraison : abc1234 · r (2026-10-29)', 'error'],
    ['✖ b  livraison : abc1234 · r (2026-10-29)', 'error'],
  ])
  const three = decisionsOf([failed('a', 'r'), failed('b', 'r'), failed('c', 'r')])
  expect(buildDecisions(three, 80, 3)).toMatchObject({ more: 2 })
  expect(buildDecisions(three, 80, 3).lines.map(l => l.text)).toEqual(['Ce qui attend une décision (3)', '✖ a  livraison : abc1234 · r (2026-10-29)', '… +2 décisions de plus'])
})

test('L412 R10 — journal des livraisons : lu de la sortie du script, une sortie étrangère ou illisible ne donne rien', () => {
  expect(parseDeliveries('[{"project":"a","day":"2026-10-29","sha":"s","reason":"r"},{"project":3},"x"]')).toEqual([{ project: 'a', day: '2026-10-29', sha: 's', reason: 'r' }])
  expect(parseDeliveries('{"waves":[]}')).toEqual([])
  expect(parseDeliveries('pas du json')).toEqual([])
})

test('L855 — decisionsOf ne lit que les livraisons en échec : une seule entrée, chaque décision est une livraison, aucune ligne du panneau ne porte « orchestrate » ni commande de vague', () => {
  // l'ancienne signature lisait (vagues, livraisons, vagues finies, tableau) : il n'en reste qu'un argument
  expect(decisionsOf.length).toBe(1)
  const d = decisionsOf([failed('ol', 'CI en échec'), failed('cadence', 'porte rouge')])
  expect(d.map(x => x.kind)).toEqual(['livraison', 'livraison'])
  expect(d.every(x => Object.keys(x).sort().join() === 'kind,project,text')).toBe(true)
  for (const columns of [40, 80, 160]) {
    const text = buildDecisions(d, columns, 10).lines.map(l => l.text).join('\n')
    expect(text).not.toMatch(/orchestrate|--answer|--wave|raf ux/)
    expect(text).not.toMatch(/^\?|^ {3}/m) // ni ligne de question (« ? »), ni commande à copier en retrait
  }
})
