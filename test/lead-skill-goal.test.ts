import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// L258 : le skill lead et docs/lead.md disent quoi faire d'un titre périmé au lieu de déléguer à la main.
// L856 : `--goal` était une option de la vague (retirée) ; avec cadence run la demande est l'objectif, la clé goal: le garde au plan.
const root = join(import.meta.dirname, '..')
const skill = readFileSync(join(root, 'skills/lead/SKILL.md'), 'utf8')
const doc = readFileSync(join(root, 'docs/lead.md'), 'utf8')
const delegation = skill.slice(skill.indexOf('## 2. Delegation'), skill.indexOf('### A screen, a sheet'))

describe('skills/lead/SKILL.md et docs/lead.md — objectif d\'un titre périmé (L258)', () => {
  it('R1 — le skill, à la délégation, dit qu\'un titre périmé se donne en demande de cadence run et en clé goal:', () => {
    expect(delegation).toContain('goal:')
    expect(delegation).toMatch(/stale/i)
    expect(delegation).toMatch(/request of `cadence run` is the goal/)
    expect(delegation).not.toContain('--goal')
  })

  it('R1 — le skill et docs/lead.md disent comment donner un objectif sur un plan tenu par un autre outil (plan.fields.goal)', () => {
    expect(delegation).toContain('plan.fields: { goal:')
    expect(doc).toContain('plan.fields: { goal:')
  })

  it('R3 — docs/lead.md décrit la clé goal:', () => {
    expect(doc).toContain('`goal:`')
  })
})
