import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// L277 : le skill lead dit de livrer un lot fini par son sha, sans attendre les autres.
// L856 : la livraison « pendant la vague » est partie avec les vagues ; reste le geste : pousser le sha du lot seul, jamais un
// HEAD au-dessus d'un travail non revu, puis cadence deliver --sha. Les cas sur la vague (2b, orchestrate-cycle.md) sont retirés.
const root = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(root, f), 'utf8')
const skill = read('skills/lead/SKILL.md')
const delivery = skill.slice(skill.indexOf('## 4. Delivery'), skill.indexOf('## 5. Close'))

describe('livrer un lot par son sha — skill lead et documentation (L277, L856)', () => {
  it('R8 — le skill dit de pousser le sha du lot seul, jamais HEAD, puis cadence deliver --sha', () => {
    expect(delivery).toContain('git push origin <sha>:main')
    expect(delivery).toContain('cadence deliver --sha <sha>')
    expect(delivery).toMatch(/never push or deliver HEAD/)
  })

  it('R8 — un cadence run vivant ne bloque pas un livreur (il travaille dans son worktree)', () => {
    expect(skill).toMatch(/a live `cadence run` does not/)
    expect(skill).not.toMatch(/while the wave runs/)
  })

  it('R9 — docs/lead.md dit de ne jamais pousser un HEAD au-dessus d\'un travail non revu', () => {
    expect(read('docs/lead.md')).toMatch(/never a HEAD above unreviewed work/)
  })
})
