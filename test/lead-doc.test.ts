import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { docText } from './docs-text.js';

// L167 : docs/lead.md — le workflow du skill lead, générique.
const root = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')

// L856 : le schéma du workflow (lead-workflow-*.svg) dessinait les vagues ; retiré avec elles (3.0.0). Les étapes sont
// désormais celles de cadence run : tour, run, relais, revue, re-vérification, livraison, seuil, clôture.
describe('docs/lead.md', () => {
  it('décrit les étapes du lead avec cadence run, sans vague ni cadence orchestrate (L856)', () => {
    const md = read('docs/lead.md')
    const steps = md.slice(md.indexOf('## The steps'), md.indexOf('## Permanent rules'))
    expect(steps).toMatch(/Tour.*Run.*Relay.*Review.*Re-check.*Delivery.*Threshold.*Close/s)
    expect(steps).toContain('cadence run "<the human\'s request, verbatim>" --lot <lot>')
    expect(steps).not.toMatch(/orchestrate|wave/)
    expect(existsSync(join(root, 'docs/lead-workflow-light.svg'))).toBe(false)
  })

  it("un lot screen: page ou spec: true passe par la fiche, la maquette et les tests d'acceptation (L177, L209, L188)", () => {
    const md = read('docs/lead.md')
    for (const s of ['`screen: page`', '`spec: true`', 'acceptation.md', 'a session other than the one that codes']) expect(md, s).toContain(s)
    const skill = read('skills/lead/SKILL.md')
    expect(skill).toMatch(/mockup mode/)
    expect(skill).toMatch(/conformity mode/)
    expect(skill).toMatch(/hypotheses of the sheet are relayed to the human/)
  })

  it("CHANGELOG : l'entrée L209 dit ce que raf spec on|off fait sur component et journey", () => {
    const entry = read('CHANGELOG.md').split('\n').find((l) => l.includes('(L209)')) ?? ''
    expect(entry).toContain('raf spec <id> off')
    expect(entry).toContain('raf spec <id> on')
  })

  it("aide de raf screen : seule la valeur page adopte l'étape spec (L210)", () => {
    expect(read('src/cli.ts')).toMatch(/raf screen <id>[^\n]*seule la valeur page adopte l'étape spec/)
    const row = docText().split('\n').find((l) => l.startsWith('| `raf screen <id>')) ?? ''
    expect(row).toContain('only `page` adopts the [spec step]')
  })

  it('décrit le réglage lead.ux : le lead peut poser le verdict UX, l\'humain consulté en cas de doute (L197)', () => {
    const md = read('docs/lead.md')
    const skill = read('skills/lead/SKILL.md')
    for (const [name, text] of [['docs/lead.md', md], ['skill', skill], ['README', docText()]] as const) {
      expect(text, name).toContain('lead.ux')
      expect(text, name).toMatch(/lead\.ux: lead/)
      expect(text, name).toMatch(/doubt|doute/)
    }
    expect(skill).toMatch(/lead\.ux.*human/s)
    expect(docText()).toContain('verdict UX : lead')
  })

  it("décrit le rescellé avec une fiche amendée par des commits du lot (L217, R1/R3)", () => {
    const row = read('docs/lead.md').split('\n').find((l) => l.includes('cadence spec reseal'))!
    expect(row).not.toContain('sheet unchanged')
    expect(row).toContain('amended sheet')
    expect(row).toMatch(/committed.*cit/)
  })

  it("R12 — la ligne lots du tour --json (L401) décrit le champ reviewed posé quand le plan porte la revue de code (L413)", () => {
    const row = read('docs/lead.md').split('\n').find((l) => l.includes('also carries `lots`')) ?? ''
    expect(row).toContain('reviewed?')
    expect(row).toMatch(/`reviewed: true`.*(code review|review)/)
    expect(row).toContain('cycle')
  })

  it('décrit les règles permanentes et les codes de sortie', () => {
    const md = read('docs/lead.md')
    expect(md).toMatch(/^## .*[Rr]ules/m)
    expect(md).toMatch(/^## .*[Ee]xit codes/m)
    expect(md).toContain('lead.contextThreshold')
    expect(md).toContain('as many subagents as the session cap') // le plafond est réglé par l'humain, plus 2 en dur (L208)
    const codes = md.slice(md.indexOf('## Exit codes'), md.indexOf('## The retour'))
    expect(codes).toContain('cadence run --liste') // L856 : les codes 0-3 d'une vague sont partis avec elle
    expect(codes).toContain('`2`')
  })

  it('reste générique : aucun nom de personne, de projet ni de chemin local', () => {
    expect(read('docs/lead.md')).not.toMatch(/\/home\/|\/mnt\/|~\/|[A-Z]:\\|sylvain|ladoire|developpeur|aetherwx|maritime|dark-blue|big-blue/i)
  })

  it('est liée depuis le README', () => {
    expect(read('README.md')).toContain('docs/lead.md')
  })
})

describe('cadence spec reseal : le chemin du lead pour un test scellé faux (L200)', () => {
  it('est décrit par le README, le skill lead et docs/lead.md', () => {
    for (const [name, text] of [['README', docText()], ['skill', read('skills/lead/SKILL.md')], ['docs/lead.md', read('docs/lead.md')]] as const) {
      expect(text, name).toContain('cadence spec reseal')
      expect(text, name).toContain('--reason')
    }
    expect(docText()).toContain('resceaux')
  })

  it('L212 : le rescellé d’un lot livré (--porteur) est décrit par le README, le CHANGELOG, le skill lead et docs/lead.md', () => {
    for (const [name, text] of [['README', docText()], ['CHANGELOG', read('CHANGELOG.md')], ['skill', read('skills/lead/SKILL.md')], ['docs/lead.md', read('docs/lead.md')]] as const) expect(text, name).toContain('--porteur')
  })
})

// L366 : un lot clos à la main avec acceptation-<lot>.json à vert: false verrouille les vagues suivantes ; spec reseal ne le débloque pas
// (il exige un lot doing, ou vert: true avec --porteur), le chemin du lead est cadence spec green.
describe('cadence spec green : le chemin du lead pour un lot clos à vert: false (L366)', () => {
  const pages = () => [['skill', read('skills/lead/SKILL.md')], ['docs/lead.md', read('docs/lead.md')], ['docs/spec.md', read('docs/spec.md')]] as const

  it('est décrit par le skill lead, docs/lead.md et docs/spec.md, avec le cas qu\'il couvre (vert: false, lot clos)', () => {
    for (const [name, text] of pages()) {
      expect(text, name).toContain('cadence spec green')
      expect(text, name).toContain('vert: false')
    }
  })

  it('le passage « verrou des tests d\'acceptation » du skill lead et de docs/lead.md mène à spec green, pas seulement à spec reseal', () => {
    for (const [name, text] of [['skill', read('skills/lead/SKILL.md')], ['docs/lead.md', read('docs/lead.md')]] as const) {
      const passage = text.split('\n').filter((l) => l.includes("verrou des tests d'acceptation") || l.includes('cadence spec reseal'))
      expect(passage.length, name).toBeGreaterThan(0)
      expect(passage.some((l) => l.includes('cadence spec green')), `${name} : la ligne du verrou cite spec green`).toBe(true)
    }
  })

  it('spec reseal : le skill lead dit que la commande prend plusieurs tests en un seul commit (L546, issue #23)', () => {
    const skill = read('skills/lead/SKILL.md')
    expect(skill).toContain('cadence spec reseal <lot> <test> [<test> …]')
    expect(skill).toContain('all or nothing')
  })

  it("spec reseal : docs/raf.md ne met plus de chemin dans le sujet du commit de plan (L546)", () => {
    const raf = read('docs/raf.md')
    expect(raf).not.toContain('rescellé (')
  })

  it('la liste des sous-commandes spec (docs/overview.md, docs/fonctionnement.md) cite green', () => {
    expect(read('docs/overview.md')).toContain('`cadence spec check\\|qa\\|reseal\\|green`')
    expect(read('docs/fonctionnement.md')).toContain('cadence spec green')
  })
})
