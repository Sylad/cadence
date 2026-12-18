import { expect } from 'claude-code/testing'
import { test } from './kit'

import { buildPanel, horsVue } from '../hooks/lots'
import type { Panel } from '../hooks/lots'
import { pasLaPlace, projetsAbsents } from '../hooks/repartition'
import type { LotsRow, TourLot } from '../types'

// ── L1119 (D-60) : sans l'ordre des projets, un projet à lots dont la ligne ne tient pas dans l'arbre est compté, comme un projet fini (L1171) ──

const progress = (done: number, doing: number, todo: number) => ({ done, doing, todo, added7: 0 })
const lot = (id: string, status: 'todo' | 'doing' = 'todo'): TourLot => ({ id, title: `Titre ${id}`, status, after: [] }) as TourLot
const ouvert = (project: string, n: number, doing = 0): LotsRow =>
  ({ project, lots: Array.from({ length: n }, (_, i) => lot(`${project}-${i + 1}`, i < doing ? 'doing' : 'todo')), progress: progress(1, doing, n - doing) }) as LotsRow
const fini = (project: string): LotsRow => ({ project, lots: [], progress: progress(3, 0, 0) }) as LotsRow
const illisible = (project: string): LotsRow => ({ project, error: 'plan illisible' }) as LotsRow

const nomsMontres = (p: Panel) => p.lines.filter(l => l.kind === 'project').map(l => (l as { name: string }).name)

/** Le dossier de la capture : deux projets en cours d'abord, huit projets à lots libres, un illisible en dernier, six finis. */
const DOSSIER = [
  ouvert('cadence', 2, 1), ouvert('alfred', 2, 1),
  ...Array.from({ length: 8 }, (_, i) => ouvert(`p${i}`, 2)),
  ...Array.from({ length: 6 }, (_, i) => fini(`f${i}`)),
  illisible('zz'),
]

test('L1119 — buildPanel avec finis, de 3 à 30 lignes : chaque projet du tour a sa ligne ou il est compté (ouvert, illisible, tous clos), jamais perdu sans un mot', () => {
  const vus = { ouverts: false, illisibles: false }
  for (let height = 3; height <= 30; height++) {
    const p = buildPanel({ rows: DOSSIER, columns: 100, height, finis: true })
    const n = nomsMontres(p).length
    expect({ height, n: n + p.closHors + projetsAbsents(p) }).toEqual({ height, n: DOSSIER.length })
    // le compte dit vrai : chaque projet absent est compté une fois, dans son état
    const absents = DOSSIER.filter(r => !nomsMontres(p).includes(r.project))
    expect({ height, ...p.projetsHors, clos: p.closHors }).toEqual({
      height,
      ouverts: absents.filter(r => !r.error && (r.lots ?? []).length > 0).length,
      illisibles: absents.filter(r => r.error).length,
      clos: absents.filter(r => !r.error && (r.lots ?? []).length === 0).length,
    })
    // la ligne de pied dit chaque compte non nul, avec son chiffre
    const pied = horsVue(p)
    const dit = (n: number, mot: string) => n === 0 || pied.includes(`+${n} projet${n > 1 ? 's' : ''} ${mot}`)
    expect({ height, ouverts: dit(p.projetsHors.ouverts, 'ouvert'), illisibles: dit(p.projetsHors.illisibles, 'illisible'), clos: dit(p.closHors, 'tous clos') })
      .toEqual({ height, ouverts: true, illisibles: true, clos: true })
    vus.ouverts ||= p.projetsHors.ouverts > 0
    vus.illisibles ||= p.projetsHors.illisibles > 0
  }
  // le balayage passe bien par un projet ouvert absent et par un illisible absent
  expect(vus).toEqual({ ouverts: true, illisibles: true })
})

test('L1119 — à 8 lignes (capture du bureau) : les lots en cours et l’illisible gardent leur ligne, les huit projets à lots libres sont comptés à côté des six finis', () => {
  const p = buildPanel({ rows: DOSSIER, columns: 100, height: 8, finis: true })
  expect(nomsMontres(p)).toEqual(['cadence', 'alfred', 'zz'])
  expect(p.enCours).toBe(0)
  expect({ ...p.projetsHors, clos: p.closHors }).toEqual({ ouverts: 8, illisibles: 0, clos: 6 })
  expect(horsVue(p)).toContain('+8 projets ouverts non affichés · +6 projets tous clos non affichés')
})

test('L1119 — avec l’ordre des projets (sans finis), chaque projet est dans l’ordre : l’arbre ne compte aucun projet absent', () => {
  for (let height = 3; height <= 30; height++) expect({ height, ...buildPanel({ rows: DOSSIER, columns: 100, height }).projetsHors }).toEqual({ height, ouverts: 0, illisibles: 0 })
})

test('L1119 — tout tient : rien n’est compté', () => {
  const p = buildPanel({ rows: DOSSIER, columns: 100, height: 200, finis: true })
  expect(p.projetsHors).toEqual({ ouverts: 0, illisibles: 0 })
  expect(nomsMontres(p)).toEqual(DOSSIER.map(r => r.project))
})

test('L1119 — horsVue : les projets ouverts et illisibles non affichés, au singulier comme au pluriel, entre les lots de plus et les projets tous clos', () => {
  expect(horsVue({ more: 0, enCours: 0, projetsHors: { ouverts: 1, illisibles: 0 } })).toBe('… +1 projet ouvert non affiché')
  expect(horsVue({ more: 0, enCours: 0, projetsHors: { ouverts: 0, illisibles: 1 } })).toBe('… +1 projet illisible non affiché')
  expect(horsVue({ more: 18, enCours: 0, closHors: 6, projetsHors: { ouverts: 7, illisibles: 2 } })).toBe(
    '… +18 lots de plus · +7 projets ouverts non affichés · +2 projets illisibles non affichés · +6 projets tous clos non affichés',
  )
  // sans projetsHors (appelants d'avant L1119) : la ligne d'avant
  expect(horsVue({ more: 2, enCours: 1, closHors: 3 })).toBe('… +1 lot en cours non affiché · +1 lot de plus · +3 projets tous clos non affichés')
})

test('L1119 — « Pas la place de montrer un lot » nomme aussi les projets ouverts qui n’ont pas tenu', () => {
  const rows = [...Array.from({ length: 6 }, (_, i) => fini(`f${i}`)), ouvert('a', 3), ouvert('b', 3)]
  const p = buildPanel({ rows, columns: 100, height: 6, finis: true })
  expect(p.lines.every(l => l.kind === 'project' && (l as { clos?: boolean }).clos)).toBe(true)
  expect(pasLaPlace(p, rows)).toMatch(/^Pas la place de montrer un lot \(.*\+2 projets ouverts non affichés.*\) : agrandir le panneau\.$/)
})
