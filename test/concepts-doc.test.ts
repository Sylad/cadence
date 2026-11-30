import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// L460 : docs/concepts.md — le guide des notions de cadence pour un humain.
// L856 (retrait des vagues R7) : les quatre schémas concepts-* (lot, vague, worktrees, livraison) sont retirés avec les vagues ; la page montre la
// figure d'un lot dans un run (cycle-run-*), et ses sections suivent le run, plus la vague ni « livrable jusqu'à ».
const root = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')

describe('docs/concepts.md (L460, L856)', () => {
  it('R1 — montre la figure d’un lot dans un run en deux variantes ; les quatre schémas des vagues sont retirés', () => {
    const md = read('docs/concepts.md')
    expect(md.match(/<picture>/g)?.length).toBe(1)
    expect(md).toContain('prefers-color-scheme: dark')
    for (const v of ['light', 'dark']) {
      expect(existsSync(join(root, `docs/cycle-run-${v}.svg`)), v).toBe(true)
      expect(md).toContain(`cycle-run-${v}.svg`)
    }
    for (const name of ['lot', 'vague', 'worktrees', 'livraison']) for (const v of ['light', 'dark'])
      expect(existsSync(join(root, `docs/concepts-${name}-${v}.svg`)), `${name}-${v}`).toBe(false)
  })

  it('R3 — explique chaque notion, dans l’ordre où on les rencontre', () => {
    const md = read('docs/concepts.md')
    const titres = ['Plan and lot', 'Verdicts', 'Session and run', 'The steps of a lot', 'The size of a lot', 'The test gate', 'One worktree per run',
      'Lead and delivery agent', 'Slots and holds', 'Escalation', 'Putting into service and release', 'Glossary']
    let at = -1
    for (const t of titres) {
      const i = md.search(new RegExp(`^## .*${t}`, 'm'))
      expect(i, t).toBeGreaterThan(at)
      at = i
    }
    expect(md).not.toMatch(/^## .*(wave|Deliverable up to)/im)
  })

  it('R4 — dit QUI fait chaque étape d’un lot', () => {
    const md = read('docs/concepts.md')
    const etapes = md.slice(md.indexOf('## The steps of a lot'), md.indexOf('## The size of a lot'))
    for (const s of ['code-reviewer', 'ux-reviewer', 'the program', 'the lead', "the human", 'fresh session', 'cadence run'])
      expect(etapes, s).toContain(s)
    expect(etapes).not.toMatch(/spec-writer|acceptance-writer/)
  })

  it('R5 — le glossaire définit chaque terme de la liste', () => {
    const md = read('docs/concepts.md')
    const glossaire = md.slice(md.indexOf('## Glossary'))
    for (const t of ['plan', 'lot', 'verdict', 'session', 'run', 'gate', 'worktree', 'integration', 'lead',
      'delivery agent', 'slot', 'hold', 'escalation', 'service', 'release', 'readsPlan'])
      expect(glossaire.toLowerCase(), t).toContain(`**${t.toLowerCase()}**`)
  })

  it('R6 — les faits cités sont ceux de la doc détaillée (plafond, jeton, commandes, fichiers)', () => {
    const md = read('docs/concepts.md')
    for (const s of ['CADENCE_MAX_SESSIONS', 'cadence lead hold', 'npm run service', 'cadence release', 'git push origin <sha>:main',
      'porte.testReplay', 'review.smallLines', 'readsPlan', '.cadence/raf.yaml', 'cadence verify --gate'])
      expect(md, s).toContain(s)
    expect(md).not.toMatch(/orchestrate\.\w/)
  })

  it('R7 — chaque notion renvoie vers la page technique qui la détaille', () => {
    const md = read('docs/concepts.md')
    for (const p of ['raf.md', 'porte.md', 'acceptation.md', 'lead.md', 'deliver.md', 'releasing.md', 'fonctionnement.md', 'spec.md'])
      expect(md, p).toContain(`](${p}`)
  })

  it('R8 — est lié en tête du README, depuis fonctionnement.md et depuis overview.md, et contrôlé par check-links', () => {
    const readme = read('README.md')
    expect(readme.indexOf('docs/concepts.md')).toBeGreaterThan(-1)
    expect(readme.indexOf('docs/concepts.md')).toBeLessThan(readme.indexOf('## Start'))
    expect(read('docs/fonctionnement.md')).toContain('concepts.md')
    expect(read('docs/overview.md')).toContain('concepts.md')
    expect(read('scripts/check-links.mjs')).toContain('docs/concepts.md')
  })
})
