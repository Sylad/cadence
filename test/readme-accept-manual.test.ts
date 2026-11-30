import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// L182 : la doc dit comment lancer à la main la commande des tests d'acceptation (porte.accept).
// L856 (retrait des vagues R7) : la section vivait dans docs/orchestrate-spec.md, retirée ; elle est dans docs/acceptation.md, et l'agent
// acceptance-writer, retiré avec les vagues, n'a plus à le redire.
const page = readFileSync(new URL('../docs/acceptation.md', import.meta.url), 'utf8')

describe('docs/acceptation.md, commande d’acceptation lancée à la main (L182, L856)', () => {
  it('donne la forme CADENCE_ACCEPTATION=<chemin> CADENCE_ACCEPTATION_ROOT=<racine> <commande>', () => {
    expect(page).toContain('CADENCE_ACCEPTATION=<path of the file> CADENCE_ACCEPTATION_ROOT=<root> <command>')
  })

  it('dit que les tests rouges restent hors du lanceur ordinaire et de la CI, et le rejoignent une fois verts', () => {
    expect(page).toMatch(/## Out of the ordinary run while red/)
    expect(page).toMatch(/The files then join the ordinary run and the CI/)
  })

  it('dit que l’acceptation e2e ne rejoint jamais le lanceur unitaire', () => {
    expect(page).toMatch(/`e2e: true`[^\n]*stay out of the unit run even once green/)
  })
})
