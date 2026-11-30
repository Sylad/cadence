import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Sondes de L600 : ce que concepts.md affirme du code doit rester exact.
const root = join(import.meta.dirname, '..')
const md = readFileSync(join(root, 'docs/concepts.md'), 'utf8')
const glossaire = md.slice(md.indexOf('## Glossary'))
const entree = (terme: string) => glossaire.split('\n').find((l) => l.startsWith(`- **${terme}**`)) ?? ''

// L856 (retrait des vagues R7) : la voie express, la maquette légère et review-small étaient des étapes de la vague ; la taille d'un lot ne
// décide plus que du modèle de revue conseillé (review.smallLines, L976), et la vague ne pose plus de pre-push temporaire.
describe('L600 sondes — exactitude du vocabulaire', () => {
  it('« git hook » dit que raf hook install pose les trois hooks, pre-push compris, et que le pre-push garde porte et verdict de revue', () => {
    const l = entree('git hook')
    expect(l).not.toBe('')
    expect(l).toMatch(/all three installed by `raf hook install`/)
    expect(l).toMatch(/green gate/)
    expect(l).toMatch(/review verdict/)
    expect(l).not.toMatch(/orchestrate|wave/)
  })

  it('la taille d’un lot se mesure sur son diff : small sous review.smallLines (Sonnet), full sinon (Opus) ; plus d’express ni de light', () => {
    const ligne = (t: string) => { const i = md.indexOf(`| **${t}** |`); expect(i, t).toBeGreaterThan(-1); return md.slice(i, md.indexOf('\n', i)) }
    expect(ligne('small')).toMatch(/`review\.smallLines`/)
    expect(ligne('small')).toMatch(/no screen/)
    expect(ligne('small')).toMatch(/Sonnet/)
    expect(ligne('full')).toMatch(/Opus/)
    expect(md).not.toMatch(/\| \*\*(express|light)\*\* \|/)
    expect(md).not.toMatch(/review-small|one single review pass/)
  })
})
