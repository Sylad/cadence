import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// L211 : docs/fonctionnement.md — la mécanique de cadence en figures autonomes, clair/sombre.
// L856 : les figures de la vague (fonctionnement-wave-*) et du lead qui pilote les vagues (fonctionnement-lead-*) sont
// retirées avec les vagues ; la figure d'un lot dans un run est cycle-run-*. Les budgets d'une vague, le précontrôle et
// les passes review-small partent avec elles : leurs cas (L211 budgets, L288 précheck) n'ont plus d'objet.
const root = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const figures = ['fonctionnement-lot', 'cycle-run', 'fonctionnement-service']
const svg = (name: string, variant: string) => `docs/${name}-${variant}.svg`

describe('docs/fonctionnement.md (L211, L856)', () => {
  it('affiche les trois figures en deux variantes selon le thème GitHub', () => {
    const md = read('docs/fonctionnement.md')
    expect(md.match(/<picture>/g)?.length).toBe(3)
    expect(md).toContain('prefers-color-scheme: dark')
    for (const name of figures) for (const v of ['light', 'dark']) {
      expect(existsSync(join(root, svg(name, v))), svg(name, v)).toBe(true)
      expect(md).toContain(svg(name, v).replace('docs/', ''))
    }
    for (const gone of ['fonctionnement-wave', 'fonctionnement-lead']) {
      expect(md).not.toContain(gone)
      expect(existsSync(join(root, svg(gone, 'light'))), gone).toBe(false)
    }
  })

  it('chaque figure est autonome : ni CSS externe, ni variable, ni lien, un titre et un texte alternatif', () => {
    for (const name of ['fonctionnement-lot', 'fonctionnement-service']) for (const v of ['light', 'dark']) {
      const s = read(svg(name, v))
      expect(s, svg(name, v)).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
      expect(s).toContain('<title>')
      expect(s).not.toMatch(/var\(--|<style|<link|href=|@import|class=/)
    }
  })

  it('les deux variantes d’une figure ont la même structure, seules les couleurs changent', () => {
    const strip = (s: string) => s.replace(/#[0-9a-fA-F]{6}/g, 'C')
    for (const name of ['fonctionnement-lot', 'fonctionnement-service']) {
      expect(strip(read(svg(name, 'dark'))), name).toBe(strip(read(svg(name, 'light'))))
      expect(read(svg(name, 'dark')), name).not.toBe(read(svg(name, 'light')))
    }
  })

  it('dit les faits vérifiés contre le code : plafond, étapes, service', () => {
    const md = read('docs/fonctionnement.md')
    for (const s of ['CADENCE_MAX_SESSIONS', 'hook.autostart', '`lead.ux: lead`', 'cadence run', 'porte.test', 'review.smallLines',
      'cadence spec reseal', 'cadence spec green', 'npm run service', '~/.local/share/cadence', 'screen: page', 'spec: true', 'raf check']) expect(md, s).toContain(s)
  })

  it('ne décrit plus de vague active ni cadence orchestrate comme une commande à lancer (L856)', () => {
    const md = read('docs/fonctionnement.md')
    expect(md).not.toMatch(/orchestrate\.\w|--max-sessions|livrable jusqu|review-small/)
    expect(md.match(/cadence orchestrate/g)?.length ?? 0).toBe(1) // la phrase d'histoire seule
    for (const v of ['light', 'dark']) expect(read(svg('fonctionnement-service', v)), v).not.toMatch(/wave/i)
  })

  it('est lié depuis le README et depuis docs/lead.md', () => {
    expect(read('README.md')).toContain('docs/fonctionnement.md')
    expect(read('docs/lead.md')).toContain('fonctionnement.md')
  })
})
