import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PORTE_KEYS } from '../scripts/cle-porte.mjs'

// L602 (E6 + E14) : les faits que docs/config.md avance, rejoués contre le code et les pages qu'elle cite.
const root = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(root, f), 'utf8')
const page = () => read('docs/config.md')
const slug = (h: string) => h.toLowerCase().replace(/[`()]/g, '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/ /g, '-')

describe('L602 — bord : la page contre le code', () => {
  it('L602 — chaque ancre citée par config.md existe comme titre de la page visée', () => {
    for (const m of page().matchAll(/\]\(([a-z-]+\.md)#([^)]+)\)/g)) {
      const heads = read(`docs/${m[1]}`).split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, '')))
      expect(heads, `${m[1]}#${m[2]}`).toContain(m[2])
    }
  })

  it('L602 — chaque page liée par config.md existe', () => {
    for (const m of page().matchAll(/\]\(([a-z-]+\.md)[#)]/g)) expect(() => read(`docs/${m[1]}`), m[1]).not.toThrow()
  })

  it('L602 — « the copy in service and the 3 before it » = KEPT_BEFORE', () => {
    expect(read('scripts/mise-en-service.mjs')).toContain('const KEPT_BEFORE = 3')
    expect(page()).toContain('the 3 before it')
  })

  it('L602 — les clés annexes citées (testReplay, testRelated, docs.since, gate.host, gate.install, plan:) sont lues', () => {
    // L608 : chaque famille de clés est lue par son module (porte, docs, plan)
    const porte = read('src/porte/porte-config.ts')
    for (const k of ['testReplay', 'testRelated', 'host?', 'install?']) expect(porte, k).toContain(k)
    expect(read('src/docsync/docs-config.ts')).toContain("const DOCS_KEYS = ['sync', 'since'")
    expect(read('src/plan/plan-config.ts')).toMatch(/`plan:`/)
    expect(read('src/cli/lot-commands.ts')).toContain('docs-ok')
  })

  it('L602, L855 — la page ne cite aucune clé de porte que le code ne lit pas : chaque `porte.<clé>` est dans PORTE_KEYS, aucune `orchestrate.<clé>` dans le tableau des portes', () => {
    const cites = [...page().matchAll(/`porte\.([a-zA-Z]+)/g)].map((m) => m[1])
    expect(cites.length).toBeGreaterThan(2)
    for (const k of cites) expect(PORTE_KEYS, k).toContain(k)
    const section = page().slice(page().indexOf('## Where a gate is declared'), page().indexOf('## The gate key'))
    expect(section).not.toMatch(/`orchestrate\./)
  })
})
