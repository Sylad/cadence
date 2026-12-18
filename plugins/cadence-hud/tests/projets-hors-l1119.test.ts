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

// ── Revue L1119 (second avis Codex) : le pied et « Pas la place » tiennent dans la largeur du panneau, chaque compte lisible ; l'erreur du cadence.yaml du dossier n'est pas un projet ──

/** Les comptes que dit un pied, quelle que soit sa forme (longue, « non affichés : … », « hors vue : … »). */
const lus = (pied: string) => {
  const n = (re: RegExp) => Number(pied.match(re)?.[1] ?? 0)
  return {
    enCours: n(/(\d+) (?:lots? )?en cours/),
    ouverts: n(/(\d+) (?:projets? )?ouverts?/),
    illisibles: n(/(\d+) (?:projets? )?illisibles?/),
    clos: n(/(\d+) (?:projets? )?(?:tous )?clos/),
  }
}

/** Le dossier du second avis Codex : seize projets, six en cours, quatre à lots libres, six finis. */
const SEIZE_CODEX: LotsRow[] = Array.from({ length: 16 }, (_, i) =>
  i < 10 ? ({ project: `p${i}`, lots: [lot('L1', i < 6 ? 'doing' : 'todo')], progress: progress(0, i < 6 ? 1 : 0, i < 6 ? 0 : 1) } as LotsRow) : fini(`p${i}`),
)

test('L1119 (Codex 1) — 86 colonnes, 11 lignes, seize projets : le pied tient dans 86 colonnes et dit les lots en cours, les projets ouverts et les six tous clos', () => {
  const p = buildPanel({ rows: SEIZE_CODEX, columns: 86, height: 11, finis: true })
  expect({ enCours: p.enCours, ...p.projetsHors, clos: p.closHors }).toEqual({ enCours: 2, ouverts: 6, illisibles: 0, clos: 6 })
  // la forme longue déborde (avant : « +6 projets tous clos » en colonne 87, coupé par truncate-end)
  expect(horsVue(p).length).toBeGreaterThan(86)
  const pied = horsVue(p, 86)
  expect(pied.length).toBeLessThanOrEqual(86)
  expect(lus(pied)).toEqual({ enCours: 2, ouverts: 6, illisibles: 0, clos: 6 })
  expect(pied).toMatch(/^… /)
})

test('L1119 (revue Claude 1) — 60 colonnes, 8 lignes, dossier de la capture : le pied tient dans 60 colonnes et garde les six projets tous clos', () => {
  const p = buildPanel({ rows: DOSSIER, columns: 60, height: 8, finis: true })
  const pied = horsVue(p, 60)
  expect(pied.length).toBeLessThanOrEqual(60)
  expect(lus(pied)).toEqual({ enCours: 0, ouverts: p.projetsHors.ouverts, illisibles: p.projetsHors.illisibles, clos: 6 })
  expect(pied).toContain(`${p.more} lots`)
})

test('L1119 — la forme longue reste quand elle tient ; de 20 à 200 colonnes, le pied le plus long qui tient, ses comptes toujours justes', () => {
  const p = { more: 22, enCours: 3, closHors: 6, projetsHors: { ouverts: 7, illisibles: 1 } }
  const longue = horsVue(p)
  expect(horsVue(p, longue.length)).toBe(longue)
  expect(horsVue(p, 1000)).toBe(longue)
  expect(horsVue(p, longue.length - 1)).not.toBe(longue)
  let precedent = 0
  const formes = new Set<string>()
  for (let columns = 20; columns <= 200; columns++) {
    const pied = horsVue(p, columns)
    formes.add(pied)
    // plus de place ne raccourcit jamais le pied
    expect({ columns, plusCourt: pied.length < precedent }).toEqual({ columns, plusCourt: false })
    precedent = pied.length
    if (pied.length <= columns) {
      const l = lus(pied)
      // la dernière forme fusionne les états des projets : leur total reste juste
      if (/\d+ projets?$/.test(pied)) expect({ columns, total: Number(pied.match(/(\d+) projets?$/)![1]) }).toEqual({ columns, total: 14 })
      else expect({ columns, ...l }).toEqual({ columns, enCours: 3, ouverts: 7, illisibles: 1, clos: 6 })
      expect(pied).toMatch(/\b3 (lots )?en cours/)
    }
  }
  // les quatre formes sont jouées
  expect(formes.size).toBeGreaterThanOrEqual(4)
})

test('L1119 — au singulier : un lot en cours, un autre lot, un projet ouvert, dans chaque forme courte', () => {
  const p = { more: 2, enCours: 1, closHors: 0, projetsHors: { ouverts: 1, illisibles: 0 } }
  const longue = horsVue(p)
  expect(longue).toBe('… +1 lot en cours non affiché · +1 lot de plus · +1 projet ouvert non affiché')
  expect(horsVue(p, longue.length - 1)).toBe('… hors vue : 1 lot en cours · 1 autre lot · projet : 1 ouvert')
  expect(horsVue(p, 55)).toBe('… hors vue : 1 en cours · 1 lot · projet : 1 ouvert')
  expect(horsVue(p, 45)).toBe('… hors vue : 1 en cours · 1 lot · 1 projet')
  // sans lot en cours, « N lots » et non « N autres lots »
  expect(horsVue({ more: 4, enCours: 0, closHors: 2 }, 50)).toBe('… hors vue : 4 lots · projets : 2 tous clos')
  // trop étroit pour toute forme : la plus courte, coupée en fin par le rendu
  expect(horsVue(p, 10)).toBe('… hors vue : 1 en cours · 1 lot · 1 projet')
})

test('L1119 (Codex 1) — « Pas la place de montrer un lot » sous les barres des projets finis tient dans la largeur et garde « agrandir le panneau »', () => {
  // quinze projets finis puis trois projets à lots (L1205 : les barres qui tiennent restent, le message dessous, coupé en fin par le rendu)
  const rows = [...Array.from({ length: 15 }, (_, i) => fini(`f${i}`)), ouvert('a', 3), ouvert('b', 2), ouvert('c', 1)]
  const p = buildPanel({ rows, columns: 60, height: 18, finis: true })
  expect(p.lines.length).toBeGreaterThan(0)
  expect(p.lines.every(l => l.kind === 'project' && (l as { clos?: boolean }).clos)).toBe(true)
  const long = pasLaPlace(p, rows)!
  expect(long.length).toBeGreaterThan(70)
  const court = pasLaPlace(p, rows, 70)!
  expect(court.length).toBeLessThanOrEqual(70)
  expect(court).toMatch(/^Pas la place (de montrer un lot )?\(.*\) : agrandir le panneau\.$/)
  // les comptes ne bougent pas avec la forme
  expect(lus(court)).toEqual(lus(long))
  expect(lus(court)).toEqual({ enCours: p.enCours, ouverts: p.projetsHors.ouverts, illisibles: p.projetsHors.illisibles, clos: p.closHors })
  // assez large : la forme longue, inchangée
  expect(pasLaPlace(p, rows, long.length)).toBe(long)
  expect(pasLaPlace(p, rows, 500)).toBe(long)
  // plus étroit encore : le total des projets, toujours dans la largeur
  expect(pasLaPlace(p, rows, 60)).toBe('Pas la place (3 projets hors vue) : agrandir le panneau.')
  // sans rien à compter, le message nu, quelle que soit la largeur
  const seul = [ouvert('a', 3)]
  expect(pasLaPlace(buildPanel({ rows: seul, columns: 40, height: 2 }), seul, 40)).toBe('Pas la place de montrer un lot : agrandir le panneau.')
})

test('L1119 (Codex 2) — l’erreur du cadence.yaml du dossier n’est pas un projet : jamais comptée « projet illisible » ; un vrai projet illisible, si', () => {
  const dossier = { project: 'cadence.yaml', error: 'priority invalide' } as LotsRow
  const rows = [dossier, ouvert('app', 1)]
  const p = buildPanel({ rows, columns: 100, height: 3, finis: true })
  expect(p.projetsHors).toEqual({ ouverts: 1, illisibles: 0 })
  expect(pasLaPlace(p, rows)).toBe('Pas la place de montrer un lot (+1 projet ouvert non affiché) : agrandir le panneau.')
  // l'autre côté : un projet illisible du même nom de fichier ailleurs que la ligne du dossier, ou un autre nom, reste compté
  const vrais = [illisible('cadence-yaml'), ouvert('app', 1)]
  const q = buildPanel({ rows: vrais, columns: 100, height: 2, finis: true })
  expect(q.projetsHors).toEqual({ ouverts: 1, illisibles: 1 })
})
