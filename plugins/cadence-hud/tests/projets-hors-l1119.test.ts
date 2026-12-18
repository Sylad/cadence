import { expect } from 'claude-code/testing'
import { test } from './kit'

import { formesHors } from '../hooks/hors-vue'
import { buildPanel, horsVue } from '../hooks/lots'
import type { Panel } from '../hooks/lots'
import { pasLaPlace, projetsAbsents, repartition } from '../hooks/repartition'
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
    ouverts: n(/(\d+) (?:projets? )?ouv(?:erts?|\.)/),
    illisibles: n(/(\d+) (?:projets? )?ill(?:isibles?|\.)/),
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
      // 2e revue (Codex 1) : aucune forme ne fusionne les états des projets en un total
      expect({ columns, ...lus(pied) }).toEqual({ columns, enCours: 3, ouverts: 7, illisibles: 1, clos: 6 })
      expect(pied).toContain('19 ')
      expect(pied).toMatch(/\b3 (lots )?en cours/)
    }
  }
  // les cinq formes sont jouées
  expect(formes.size).toBe(5)
})

test('L1119 — au singulier : un lot en cours, un autre lot, un projet ouvert, dans chaque forme courte', () => {
  const p = { more: 2, enCours: 1, closHors: 0, projetsHors: { ouverts: 1, illisibles: 0 } }
  const longue = horsVue(p)
  expect(longue).toBe('… +1 lot en cours non affiché · +1 lot de plus · +1 projet ouvert non affiché')
  expect(horsVue(p, longue.length - 1)).toBe('… hors vue : 1 lot en cours · 1 autre lot · projet : 1 ouvert')
  expect(horsVue(p, 55)).toBe('… hors vue : 1 en cours · 1 lot · projet : 1 ouvert')
  expect(horsVue(p, 45)).toBe('… 1 en cours · 1 lot · projet : 1 ouvert')
  expect(horsVue(p, 38)).toBe('… 1 en cours · 1 lot · proj. 1 ouv.')
  // sans lot en cours, « N lots » et non « N autres lots »
  expect(horsVue({ more: 4, enCours: 0, closHors: 2 }, 50)).toBe('… hors vue : 4 lots · projets : 2 tous clos')
  // trop étroit pour toute forme : la plus courte, coupée en fin par le rendu
  expect(horsVue(p, 10)).toBe('… 1 en cours · 1 lot · proj. 1 ouv.')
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
  // plus étroit encore : toujours dans la largeur, l'état des trois projets dit (2e revue : plus de « 3 projets hors vue »)
  expect(pasLaPlace(p, rows, 60)).toBe('Pas la place (projets : 3 ouverts) : agrandir le panneau.')
  expect(pasLaPlace(p, rows, 52)).toBe('Pas la place (proj. 3 ouv.) : agrandir le panneau.')
  // sans rien à compter, le message nu, quelle que soit la largeur
  const seul = [ouvert('a', 3)]
  expect(pasLaPlace(buildPanel({ rows: seul, columns: 40, height: 2 }), seul, 40)).toBe('Pas la place de montrer un lot : agrandir le panneau.')
})

test('L1119 (Codex 2, puis 2e revue Claude 2) — l’erreur du cadence.yaml du dossier n’est pas un projet : jamais comptée « projet illisible », mais dite quand sa ligne ne tient pas ; un vrai projet illisible reste compté', () => {
  const dossier = { project: 'cadence.yaml', error: 'priority invalide' } as LotsRow
  const rows = [dossier, ouvert('app', 1)]
  // scénario de la 2e revue : panneau de 3 lignes, la ligne d'erreur disparaissait sans aucun compte
  const p = buildPanel({ rows, columns: 100, height: 3, finis: true })
  expect(p.lines).toHaveLength(0)
  expect({ ...p.projetsHors, dossier: p.dossierHors }).toEqual({ ouverts: 1, illisibles: 0, dossier: 1 })
  expect(pasLaPlace(p, rows)).toBe('Pas la place de montrer un lot (+1 erreur de cadence.yaml non affichée · +1 projet ouvert non affiché) : agrandir le panneau.')
  expect(horsVue(p, 63)).toBe('… hors vue : 1 lot · cadence.yaml illisible · projet : 1 ouvert')
  expect(horsVue(p, 62)).toBe('… 1 lot · cadence.yaml illisible · projet : 1 ouvert')
  // avec l'ordre des projets (sans finis), qui ne range pas cette ligne non plus : dite de la même façon, sans compter de projet
  const ordonne = buildPanel({ rows, columns: 100, height: 3 })
  expect({ ...ordonne.projetsHors, dossier: ordonne.dossierHors }).toEqual({ ouverts: 0, illisibles: 0, dossier: 1 })
  expect(pasLaPlace(ordonne, rows)).toBe('Pas la place de montrer un lot (+1 erreur de cadence.yaml non affichée) : agrandir le panneau.')
  // l'autre côté : une ligne de plus, l'erreur est dessinée (prioritaire) et n'est plus comptée
  for (const finis of [true, false]) {
    const q = buildPanel({ rows, columns: 100, height: 4, finis })
    expect({ finis, noms: nomsMontres(q), dossier: q.dossierHors }).toEqual({ finis, noms: ['cadence.yaml'], dossier: 0 })
    expect(horsVue(q)).not.toContain('cadence.yaml')
  }
  // sans erreur du dossier : rien n'en parle
  const sans = [ouvert('app', 1)]
  const r = buildPanel({ rows: sans, columns: 100, height: 3, finis: true })
  expect(r.dossierHors).toBe(0)
  expect(pasLaPlace(r, sans)).toBe('Pas la place de montrer un lot (+1 projet ouvert non affiché) : agrandir le panneau.')
  // un vrai projet illisible (autre nom) reste un projet : compté illisible, pas « cadence.yaml »
  const vrais = [illisible('cadence-yaml'), ouvert('app', 1)]
  const v = buildPanel({ rows: vrais, columns: 100, height: 2, finis: true })
  expect({ ...v.projetsHors, dossier: v.dossierHors }).toEqual({ ouverts: 1, illisibles: 1, dossier: 0 })
})

test('L1119 (2e revue, Claude 2) — de 1 à 12 lignes : une erreur du dossier sans ligne est toujours dite par « Pas la place », jamais à côté d’un lot dessiné', () => {
  const dossier = { project: 'cadence.yaml', error: 'priority invalide' } as LotsRow
  let comptees = 0
  for (const reste of [[ouvert('app', 1)], [fini('f1'), fini('f2'), ouvert('app', 2, 1)], [fini('f1')], [illisible('zz'), ouvert('a', 3), ouvert('b', 1, 1)]])
    for (const finis of [true, false])
      for (let height = 1; height <= 12; height++) {
        const rows = [dossier, ...reste]
        const p = buildPanel({ rows, columns: 100, height, finis })
        if (p.dossierHors === 0) continue
        comptees++
        // la ligne d'erreur passe avant tout lot : quand elle manque, aucun lot n'est dessiné et c'est « Pas la place » qui la compte
        expect({ height, finis, n: reste.length, dit: pasLaPlace(p, rows)?.includes('+1 erreur de cadence.yaml non affichée') }).toEqual({ height, finis, n: reste.length, dit: true })
      }
  expect(comptees).toBeGreaterThan(8)
})

// ── 2e revue L1119 (second avis Codex, majeurs 1 et 2 ; revue Claude, mineurs 1 et 2) ──

test('L1119 (2e revue, Codex 1) — 60 colonnes : 5 ouverts et 7 clos ne se lisent pas comme 6 et 6 ; le pied dit chaque état', () => {
  const pied = (n: number) => horsVue({ more: 6, enCours: 2, closHors: 12 - n, projetsHors: { ouverts: n, illisibles: 0 } }, 60)
  // avant : « … hors vue : 2 en cours · 4 lots · 12 projets » pour les deux
  expect(pied(5)).toBe('… 2 en cours · 4 lots · projets : 5 ouverts, 7 clos')
  expect(pied(6)).toBe('… 2 en cours · 4 lots · projets : 6 ouverts, 6 clos')
  expect(pied(5).length).toBeLessThanOrEqual(60)
  // un illisible ne se confond pas avec un ouvert ni avec un clos, à largeur égale
  const trois = [{ ouverts: 2, illisibles: 1, clos: 1 }, { ouverts: 1, illisibles: 2, clos: 1 }, { ouverts: 1, illisibles: 1, clos: 2 }]
    .map(e => horsVue({ more: 0, enCours: 0, closHors: e.clos, projetsHors: e }, 40))
  expect(trois).toEqual(['… proj. 2 ouv., 1 ill., 1 clos', '… proj. 1 ouv., 2 ill., 1 clos', '… proj. 1 ouv., 1 ill., 2 clos'])
})

test('L1119 (2e revue, D-87) — deux entrées différentes ne donnent jamais le même résumé : chaque forme, sur 1 296 entrées, est distincte et redonne ses comptes', () => {
  const valeurs = [0, 1, 2, 11]
  const entrees = valeurs.flatMap(enCours => valeurs.flatMap(reste => valeurs.flatMap(ouverts => valeurs.flatMap(illisibles => valeurs.flatMap(clos => [0, 1].map(dossier =>
    ({ more: enCours + reste, enCours, closHors: clos, projetsHors: { ouverts, illisibles }, dossierHors: dossier })))))))
    .filter(e => e.more + e.closHors + e.projetsHors.ouverts + e.projetsHors.illisibles + e.dossierHors > 0)
  expect(entrees.length).toBeGreaterThan(2000)
  for (let forme = 0; forme < 5; forme++) {
    const vus = new Map<string, string>()
    for (const e of entrees) {
      const texte = formesHors(e)[forme]!
      const cle = JSON.stringify(e)
      expect({ forme, texte, deja: vus.get(texte) ?? cle }).toEqual({ forme, texte, deja: cle })
      vus.set(texte, cle)
      // les formes courtes se relisent : chaque compte, dans son état
      if (forme > 0) expect({ forme, texte, ...lus(texte) }).toEqual({ forme, texte, enCours: e.enCours, ouverts: e.projetsHors.ouverts, illisibles: e.projetsHors.illisibles, clos: e.closHors })
      expect({ texte, dossier: texte.includes('cadence.yaml') }).toEqual({ texte, dossier: e.dossierHors > 0 })
    }
  }
  // et à largeur donnée, quelle que soit la forme retenue pour chacune : aucune collision entre deux entrées
  for (const columns of [40, 60, 86, 120]) {
    const vus = new Set(entrees.map(e => horsVue(e, columns)))
    expect({ columns, n: vus.size }).toEqual({ columns, n: entrees.length })
  }
})

/** Le dossier du second avis Codex (2e revue, défaut 2) : huit projets finis puis huit projets à un lot. */
const HUIT_HUIT: LotsRow[] = Array.from({ length: 16 }, (_, i) => (i < 8 ? fini(`p${i}`) : ouvert(`p${i}`, 1)))

test('L1119 (2e revue, Codex 2) — huit projets finis puis huit ouverts, 11 lignes : élargir le panneau de 70 à 80 colonnes garde l’état des projets absents', () => {
  const dit = (columns: number) => pasLaPlace(buildPanel({ rows: HUIT_HUIT, columns, height: 11, finis: true }), HUIT_HUIT, columns)!
  expect(dit(70)).toBe('Pas la place (+8 projets ouverts non affichés) : agrandir le panneau.')
  // avant : « Pas la place de montrer un lot (8 projets hors vue) : agrandir le panneau. »
  expect(dit(80)).toBe('Pas la place (+8 projets ouverts non affichés) : agrandir le panneau.')
  // le début long revient quand il tient avec les mêmes comptes, pas avant
  const long = 'Pas la place de montrer un lot (+8 projets ouverts non affichés) : agrandir le panneau.'
  expect(dit(long.length - 1)).toBe('Pas la place (+8 projets ouverts non affichés) : agrandir le panneau.')
  expect(dit(long.length)).toBe(long)
  // plus étroit que 70 : une forme plus courte des comptes, l'état toujours là
  expect(dit(68)).toBe('Pas la place (projets hors vue : 8 ouverts) : agrandir le panneau.')
  expect(dit(65)).toBe('Pas la place (projets : 8 ouverts) : agrandir le panneau.')
  expect(dit(56)).toBe('Pas la place (proj. 8 ouv.) : agrandir le panneau.')
})

test('L1119 (2e revue, Codex 2) — de 30 à 200 colonnes : élargir ne retire jamais un mot aux comptes de « Pas la place », et ils restent justes dès que la ligne tient', () => {
  const rows = [...Array.from({ length: 15 }, (_, i) => fini(`f${i}`)), ouvert('a', 3, 2), ouvert('b', 2), illisible('zz')]
  // un arbre qui n'a la place d'aucun lot : trois lots en cours, sept projets ouverts, un illisible et six tous clos sans ligne
  const p: Panel = { ...buildPanel({ rows, columns: 100, height: 40, finis: true }), lines: [], more: 5, enCours: 3, closHors: 6, projetsHors: { ouverts: 7, illisibles: 1 }, dossierHors: 0 }
  const attendu = { enCours: p.enCours, ouverts: p.projetsHors.ouverts, illisibles: p.projetsHors.illisibles, clos: p.closHors }
  expect(attendu.enCours + attendu.ouverts).toBeGreaterThan(0)
  expect(attendu.clos).toBeGreaterThan(0)
  const comptes = (texte: string) => texte.slice(texte.indexOf('(') + 1, texte.lastIndexOf(')'))
  let precedent = 0
  let tient = 0
  for (let columns = 30; columns <= 200; columns++) {
    const texte = pasLaPlace(p, rows, columns)!
    expect(texte).toMatch(/^Pas la place (de montrer un lot )?\(.+\) : agrandir le panneau\.$/)
    expect({ columns, raccourci: comptes(texte).length < precedent }).toEqual({ columns, raccourci: false })
    precedent = comptes(texte).length
    if (texte.length > columns) continue
    tient++
    expect({ columns, ...lus(comptes(texte)) }).toEqual({ columns, ...attendu })
  }
  expect(tient).toBeGreaterThan(100)
})

/** Le bureau de la 2e revue (Claude 1) : six projets finis en tête de priority:, dix projets à deux lots, décisions, livraisons et banc. */
const BUREAU: LotsRow[] = [...Array.from({ length: 6 }, (_, i) => fini(`f${i}`)), ...Array.from({ length: 10 }, (_, i) => ouvert(`p${i}`, 2))]
const TAILLES = { decisions: 5, livraisons: 17, banc: 6 }
const bureau = (corps: number, rows: readonly LotsRow[] = BUREAU) => {
  const r = repartition(corps, { rows, columns: 100 }, TAILLES, true)
  const hauteur = corps - r.share.decisions - r.share.livraisons - r.share.banc
  return { banc: r.share.banc, ordered: r.ordered, panel: buildPanel({ rows, columns: 100, height: hauteur - (r.ordered ? r.orderNeed : 0), finis: !r.ordered }) }
}

test('L1119 (2e revue, Claude 1) — bureau de 19 lignes, seize projets : la ligne repliée du banc cède quand elle seule prive un projet ouvert de sa ligne', () => {
  // avant : banc 1, « +1 projet ouvert non affiché » alors que les seize tenaient sans cette ligne
  const dixNeuf = bureau(19)
  expect({ banc: dixNeuf.banc, ordered: dixNeuf.ordered, ...dixNeuf.panel.projetsHors, clos: dixNeuf.panel.closHors }).toEqual({ banc: 0, ordered: false, ouverts: 0, illisibles: 0, clos: 0 })
  expect(nomsMontres(dixNeuf.panel)).toEqual(BUREAU.map(r => r.project))
  // une ligne de plus : les seize et le verdict du banc tiennent ensemble, il revient
  const vingt = bureau(20)
  expect({ banc: vingt.banc, ...vingt.panel.projetsHors }).toEqual({ banc: 1, ouverts: 0, illisibles: 0 })
  // une ligne de moins : sans le banc il manquerait encore un projet ; le verdict reste (L717), les projets absents sont comptés
  const dixHuit = bureau(18)
  expect({ banc: dixHuit.banc, ...dixHuit.panel.projetsHors }).toEqual({ banc: 1, ouverts: 2, illisibles: 0 })
  expect(horsVue(dixHuit.panel, 100)).toContain('+2 projets ouverts non affichés')
})

test('L1119 (2e revue, Claude 1) — de 6 à 40 lignes : le banc ne garde jamais sa ligne au prix du dernier projet absent, et ne la cède pas pour rien', () => {
  let cede = 0
  for (let corps = 6; corps <= 40; corps++) {
    const { banc, ordered, panel } = bureau(corps)
    if (ordered) continue
    const sansBanc = buildPanel({ rows: BUREAU, columns: 100, height: corps, finis: true })
    const absents = (q: Panel) => projetsAbsents(q) + q.closHors
    // le banc dessiné et un projet absent : même sans lui, il en manquerait
    if (banc === 1 && absents(panel) > 0) expect({ corps, sansBanc: absents(sansBanc) > 0 }).toEqual({ corps, sansBanc: true })
    // le banc absent : avec lui un projet ou un lot en cours manquerait (ou l'arbre n'aurait pas sa part)
    if (banc === 0) {
      const avec = buildPanel({ rows: BUREAU, columns: 100, height: corps - 1, finis: true })
      expect({ corps, avec: absents(avec) + avec.enCours > 0 || avec.lines.length === 0 }).toEqual({ corps, avec: true })
      cede++
    }
  }
  expect(cede).toBeGreaterThan(0)
})
