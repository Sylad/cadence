import { expect } from 'claude-code/testing'
import { test } from './kit'

import { labelBoxOf, NAME_SLACK, orderNeedOf, projectLabel, tousClos } from '../hooks/libelles'
import { buildPanel, horsVue } from '../hooks/lots'
import type { PanelLine } from '../hooks/lots'
import { CEDENT, partageAvecOrdre } from '../hooks/partage'
import { parseVersions, versionsText } from '../hooks/versions'
import type { LotsRow, TourLot } from '../types'

// ── L1171 (D-65, D-67) : la place de l'ordre des projets, les projets tous clos, l'alignement des barres de l'arbre, les versions du titre ──

const progress = (done: number, doing: number, todo: number) => ({ done, doing, todo, added7: 0 })
const fini = (project: string, done = 3): LotsRow => ({ project, lots: [], progress: progress(done, 0, 0) }) as LotsRow
const lot = (id: string, status: 'todo' | 'doing' = 'todo'): TourLot => ({ id, title: `Titre ${id}`, status, after: [] }) as TourLot
const ouvert = (project: string, n: number, doing = 0): LotsRow =>
  ({ project, lots: Array.from({ length: n }, (_, i) => lot(`${project}-${i + 1}`, i < doing ? 'doing' : 'todo')), progress: progress(1, doing, n - doing) }) as LotsRow

test('L1171 — partageAvecOrdre : l’arbre et l’ordre ensemble, livraisons et banc repliés en une ligne, décisions entières ; rien si cela ne tient pas', () => {
  const tailles = { decisions: 3, livraisons: 17, banc: 6 }
  const part = partageAvecOrdre(45, 10, 17, tailles)
  expect(part).toEqual({ decisions: 3, livraisons: 1, banc: 1 })
  expect(45 - CEDENT.reduce((n, b) => n + part![b], 0)).toBe(40)
  expect(partageAvecOrdre(60, 10, 17, tailles)).toEqual(tailles)
  expect(partageAvecOrdre(10 + 17 + 3 + 2, 10, 17, tailles)).toEqual({ decisions: 3, livraisons: 1, banc: 1 })
  // une ligne de moins : pas d'ordre (ni le banc, ni les décisions ne perdent leur ligne pour lui)
  expect(partageAvecOrdre(10 + 17 + 3 + 1, 10, 17, tailles)).toBeUndefined()
  expect(partageAvecOrdre(100, 10, 0, tailles)).toBeUndefined()
  expect(partageAvecOrdre(27, 10, 17, { decisions: 0, livraisons: 0, banc: 0 })).toEqual({ decisions: 0, livraisons: 0, banc: 0 })
})

test('L1171 — orderNeedOf : le titre et une ligne par projet, l’erreur du cadence.yaml du dossier exclue ; rien sans région Client ou sans ordre à ranger', () => {
  const rows = [fini('a'), fini('b'), { project: 'cadence.yaml', error: 'illisible' } as LotsRow]
  expect(orderNeedOf(rows, true)).toBe(3)
  expect(orderNeedOf(rows, false)).toBe(0)
  expect(orderNeedOf([fini('a')], true)).toBe(0)
  expect(orderNeedOf(undefined, true)).toBe(0)
})

test('L1171 — tousClos : aucun lot ouvert au tour, pas même une sous-tâche, et un avancement sans reste ; jamais pour un plan vide, illisible ou sans avancement', () => {
  expect(tousClos(fini('a'))).toBe(true)
  expect(tousClos({ project: 'a', lots: [{ id: 'L1/1', title: '', status: 'todo', after: [], parent: 'L1' }], progress: progress(1, 0, 0) } as unknown as LotsRow)).toBe(false)
  expect(tousClos({ project: 'a', lots: [], progress: progress(2, 0, 1) } as LotsRow)).toBe(false)
  expect(tousClos({ project: 'a', lots: [], progress: progress(2, 1, 0) } as LotsRow)).toBe(false)
  expect(tousClos({ project: 'a', lots: [], progress: progress(0, 0, 0) } as LotsRow)).toBe(false)
  expect(tousClos({ project: 'a', lots: [] } as LotsRow)).toBe(false)
  expect(tousClos({ project: 'a', error: 'x', lots: [], progress: progress(2, 0, 0) } as LotsRow)).toBe(false)
})

test('L1171 — labelBoxOf : la largeur du plus long libellé de projet (bascule comprise) et la marge ; libre quand l’ordre est dessiné', () => {
  const lines = [
    { kind: 'project', name: 'alfred', folded: false },
    { kind: 'project', name: 'maritime-atlas' },
    { kind: 'project', name: 'ol', folded: true },
  ] as unknown as PanelLine[]
  expect(projectLabel({ name: 'alfred', folded: false })).toBe('▾ alfred')
  expect(projectLabel({ name: 'ol', folded: true })).toBe('▸ ol')
  expect(labelBoxOf(lines, false)).toEqual({ width: 'maritime-atlas'.length + NAME_SLACK })
  expect(labelBoxOf([...lines, { kind: 'project', name: 'maritime-atlas', folded: true }] as unknown as PanelLine[], false)).toEqual({ width: '▸ maritime-atlas'.length + NAME_SLACK })
  expect(labelBoxOf(lines, true)).toEqual({})
})

test('L1171 — buildPanel avec finis : un projet sans lot non clos a sa ligne (clos), après la coupe comme un projet replié ; sans finis, aucune', () => {
  const rows = [ouvert('a', 2, 1), fini('b'), ouvert('c', 1), fini('d')]
  const sans = buildPanel({ rows, columns: 100, height: 40 })
  expect(sans.lines.filter(l => l.kind === 'project').map(l => (l as { name: string }).name)).toEqual(['a', 'c'])
  const avec = buildPanel({ rows, columns: 100, height: 40, finis: true })
  // dans l'ordre du tour
  expect(avec.lines.filter(l => l.kind === 'project').map(l => [(l as { name: string }).name, (l as { clos?: boolean }).clos === true])).toEqual([
    ['a', false], ['b', true], ['c', false], ['d', true],
  ])
  expect(avec.closHors).toBe(0)
  // coupé : les lignes des projets finis restent après la coupure, comme les projets repliés
  const court = buildPanel({ rows: [ouvert('a', 12), fini('b'), fini('c')], columns: 100, height: 9, finis: true })
  expect(court.lines.slice(-2).map(l => (l as { name?: string }).name)).toEqual(['b', 'c'])
  expect(court.closHors).toBe(0)
})

test('L1171 — buildPanel : des projets finis plus nombreux que la place sont comptés dans la ligne de ce qui manque, jamais perdus sans un mot', () => {
  const rows = [ouvert('a', 3, 1), ...Array.from({ length: 8 }, (_, i) => fini(`f${i}`))]
  for (let height = 4; height <= 14; height++) {
    const p = buildPanel({ rows, columns: 100, height, finis: true })
    const montres = p.lines.filter(l => l.kind === 'project' && (l as { clos?: boolean }).clos).length
    expect({ height, n: montres + p.closHors }).toEqual({ height, n: 8 })
    if (p.closHors > 0) expect(horsVue(p)).toMatch(new RegExp(`\\+${p.closHors} projets? tous clos non affichés?`))
    // le lot en cours garde sa ligne avant eux (L712)
    if (p.lines.length > 0) expect({ height, enCours: p.enCours }).toEqual({ height, enCours: 0 })
  }
  expect(horsVue({ more: 0, enCours: 0, closHors: 1 })).toBe('… +1 projet tous clos non affiché')
  expect(horsVue({ more: 2, enCours: 1, closHors: 3 })).toBe('… +1 lot en cours non affiché · +1 lot de plus · +3 projets tous clos non affichés')
})

test('L1171 (D-67) — parseVersions : la version de cadence, le sha de la copie en service et si le cadence du PATH en est ; toute autre sortie ne dit rien', () => {
  expect(parseVersions('{"version":"3.2.1","service":"64f1bb51fd30","enService":true}')).toEqual({ version: '3.2.1', service: '64f1bb51fd30', enService: true })
  expect(parseVersions('{"service":"64f1bb51fd30","enService":false}')).toEqual({ service: '64f1bb51fd30', enService: false })
  expect(parseVersions('{"version":"3.2.1","service":"../x","enService":true}')).toEqual({ version: '3.2.1', enService: true }) // pas un sha : tu
  for (const bad of ['', 'x', '[]', 'null', '{"waves":[]}']) expect(parseVersions(bad)).toEqual({})
})

test('L1171 (D-67) — versionsText : « cadence-hud 0.9.1 · cadence 3.2.1 (64f1bb5) » ; ce qui ne se lit pas est dit, jamais deviné', () => {
  const lu = { version: '3.2.1', service: '64f1bb51fd30', enService: true }
  expect(versionsText('0.9.1', lu)).toBe('cadence-hud 0.9.1 · cadence 3.2.1 (64f1bb5)')
  expect(versionsText(null, lu)).toBe('cadence-hud ? · cadence 3.2.1 (64f1bb5)')
  expect(versionsText('0.9.1', { ...lu, enService: false })).toBe('cadence-hud 0.9.1 · cadence 3.2.1 (hors service)')
  expect(versionsText('0.9.1', { version: '3.2.1', enService: false })).toBe('cadence-hud 0.9.1 · cadence 3.2.1 (hors service)')
  expect(versionsText('0.9.1', { service: '64f1bb51fd30', enService: true })).toBe('cadence-hud 0.9.1 · cadence ? (64f1bb5)')
  expect(versionsText('0.9.1', {})).toBe('cadence-hud 0.9.1 · cadence ?')
  expect(versionsText('0.9.1', null)).toBe('cadence-hud 0.9.1') // pas encore lu
})
