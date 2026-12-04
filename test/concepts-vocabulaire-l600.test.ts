import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkLinks } from '../scripts/check-links.mjs'

// L600 : docs/concepts.md explique la taille des lots, les quatre sens de « hook » et docs-ok.
const root = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(root, f), 'utf8')
const md = read('docs/concepts.md')
const glossaire = () => md.slice(md.indexOf('## Glossary'))

describe('L600 — vocabulaire de concepts.md', () => {

  it('R2 — le glossaire définit small, full et quickwin ; express et light, étapes de la vague, sont partis avec elle (L856)', () => {
    const g = glossaire().toLowerCase()
    for (const t of ['small', 'full', 'quickwin']) expect(g, t).toContain(`**${t}**`)
    for (const t of ['express', 'light']) expect(g, t).not.toContain(`**${t}**`)
  })

  it('R3 — le glossaire distingue les quatre sens de « hook »', () => {
    const g = glossaire()
    for (const t of ['git hook', 'Claude Code hook', 'plan.onWrite', 'mod hook']) expect(g, t).toContain(`**${t}**`)
    expect(g).toContain('raf hook install')
    expect(g).toContain('cadence claude-hook')
    expect(g).toContain('hooks/hooks.json')
    expect(g).toContain('plugins/cadence-hud/hooks/')
  })

  it('R4 — le glossaire dit les trois graphies de docs-ok et leur lien', () => {
    const g = glossaire()
    expect(g).toContain('**docs-ok**')
    for (const w of ['raf docs-ok', '.cadence/docs-ok.yaml', 'docs_ok', 'docsOk']) expect(g, w).toContain(w)
  })

  it('R4b — les trois graphies existent bien dans le code', () => {
    // L606 : la clé s'écrit dans la lecture native, le champ est déclaré avec le type `Lot`
    expect(read('src/plan/plan-native.ts')).toContain('docs_ok')
    expect(read('src/plan/plan-types.ts')).toContain('docsOk')
    expect(read('src/docsync/docs-ok-file.ts')).toContain('docs-ok.yaml')
  })

  it('R5 — les liens de concepts.md se résolvent', () => {
    expect(checkLinks(root, ['docs/concepts.md'])).toEqual([])
  })
})
