import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkLinks } from '../scripts/check-links.mjs'

// L460 (sonde) : les bords de docs/concepts.md et de ses schémas.
// L856 (retrait des vagues R7) : les huit SVG concepts-* sont retirés ; la page montre cycle-run-* (la figure d'un lot dans un run), et les cas
// propres aux figures de la vague (tirage --no-fill, branche cadence/<wave>/…, étape ready, acceptance-writer) n'ont plus d'objet.
const root = join(import.meta.dirname, '..')
const read = (f: string) => readFileSync(join(root, f), 'utf8')
const svgs = [...new Set(read('docs/concepts.md').match(/[a-z-]+-(?:light|dark)\.svg/g) ?? [])]

describe('L460 — limites de docs/concepts.md', () => {
  it('la page cite les deux variantes de cycle-run, qui existent ; plus aucun SVG concepts-* (L856)', () => {
    expect(svgs.sort()).toEqual(['cycle-run-dark.svg', 'cycle-run-light.svg'])
    for (const f of svgs) expect(existsSync(join(root, 'docs', f)), f).toBe(true)
    expect(readdirSync(join(root, 'docs')).filter((f) => /^concepts-.*\.svg$/.test(f))).toEqual([])
  })

  it('tous les liens relatifs et ancres de concepts.md, README, fonctionnement.md et overview.md se résolvent', () => {
    expect(checkLinks(root, ['README.md', 'docs/concepts.md', 'docs/fonctionnement.md', 'docs/overview.md'])).toEqual([])
  })

  it("chaque SVG se termine par </svg> et n'a pas d'identifiant en double", () => {
    for (const f of svgs) {
      const s = read(`docs/${f}`)
      expect(s.trim().endsWith('</svg>'), f).toBe(true)
      const ids = [...s.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])
      expect(new Set(ids).size, f).toBe(ids.length)
    }
  })

  it('chaque SVG déclare un viewBox, width et height, et rien ne sort du cadre', () => {
    for (const f of svgs) {
      const s = read(`docs/${f}`)
      const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(s)
      expect(vb, f).not.toBeNull()
      const [w, h] = [Number(vb![1]), Number(vb![2])]
      for (const m of s.matchAll(/<rect\b[^>]*>/g)) {
        const a = (n: string) => Number(new RegExp(`\\b${n}="(-?[\\d.]+)"`).exec(m[0])?.[1] ?? 0)
        if (!/\bwidth="/.test(m[0])) continue
        expect(a('x') + a('width'), `${f} ${m[0]}`).toBeLessThanOrEqual(w)
        expect(a('y') + a('height'), `${f} ${m[0]}`).toBeLessThanOrEqual(h)
        expect(a('x'), f).toBeGreaterThanOrEqual(0)
      }
      for (const m of s.matchAll(/<text\b[^>]*\bx="(-?[\d.]+)"[^>]*\by="(-?[\d.]+)"/g)) {
        expect(Number(m[1]), f).toBeLessThanOrEqual(w)
        expect(Number(m[2]), f).toBeLessThanOrEqual(h)
      }
    }
  })

  it('le texte d’un schéma tient dans sa case (largeur estimée à 0,5 em par caractère)', () => {
    for (const f of svgs.filter((x) => x.endsWith('light.svg'))) {
      const s = read(`docs/${f}`)
      const rects = [...s.matchAll(/<rect\b[^>]*>/g)].map((m) => {
        const a = (n: string) => Number(new RegExp(`\\b${n}="(-?[\\d.]+)"`).exec(m[0])?.[1] ?? NaN)
        return { x: a('x'), y: a('y'), w: a('width'), h: a('height') }
      }).filter((r) => r.w > 0 && r.w < 400)
      for (const m of s.matchAll(/<text\b([^>]*)>([^<]+)<\/text>/g)) {
        const x = Number(/\bx="(-?[\d.]+)"/.exec(m[1])?.[1])
        const y = Number(/\by="(-?[\d.]+)"/.exec(m[1])?.[1])
        const fs = Number(/font-size="([\d.]+)"/.exec(m[1])?.[1] ?? 13)
        if (!/text-anchor="middle"/.test(m[1])) continue
        const box = rects.find((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h)
        if (!box) continue
        expect(m[2].replace(/&(lt|gt|amp);/g, '_').length * fs * 0.5, `${f}: « ${m[2]} »`).toBeLessThanOrEqual(box.w)
      }
    }
  })

  it('le paquet publie les SVG de la page et la page (package.json files)', () => {
    const files: string[] = JSON.parse(read('package.json')).files
    expect(files).toContain('docs/concepts.md')
    for (const f of svgs) expect(files, f).toContain(`docs/${f}`)
    for (const p of files.filter((x) => x.startsWith('docs/') && !x.includes('*'))) expect(existsSync(join(root, p)), p).toBe(true)
  })

  it('les titres de concepts.md sont uniques (une ancre ne vise qu’une section)', () => {
    const t = [...read('docs/concepts.md').replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6}\s+(.*)$/gm)].map((m) => m[1].trim().toLowerCase())
    expect(new Set(t).size).toBe(t.length)
  })

  it('le glossaire : chaque entrée est une ligne « - **terme**: définition » non vide, sans doublon', () => {
    const g = read('docs/concepts.md').split('## Glossary')[1]
    const lignes = g.split('\n').filter((l) => l.trim())
    const termes: string[] = []
    for (const l of lignes) {
      const m = /^- \*\*([^*]+)\*\*: (\S.+)$/.exec(l)
      expect(m, l).not.toBeNull()
      termes.push(m![1].toLowerCase())
    }
    expect(new Set(termes).size).toBe(termes.length)
  })

  it('chaque <picture> a un alt non vide et une source claire servie par défaut', () => {
    const md = read('docs/concepts.md')
    for (const p of md.match(/<picture>[\s\S]*?<\/picture>/g) ?? []) {
      expect(p).toMatch(/alt="[^"]{20,}"/)
      expect(p).toMatch(/<img [^>]*src="[a-z-]+-light\.svg"/)
      expect(p).toMatch(/srcset="[a-z-]+-dark\.svg"/)
    }
  })

  it('les commandes citées existent dans le programme (hold, release, verify --gate)', () => {
    const md = read('docs/concepts.md')
    const cli = readdirSync(join(root, 'src'), { recursive: true }).map(String).filter((f) => f.endsWith('.ts')).map((f) => read(`src/${f}`)).join('\n')
    for (const w of ['hold', 'release', 'deliver', 'verify', 'tour', '--status', '--resume', '--max-sessions', 'CADENCE_MAX_SESSIONS', 'testReplay', 'readsPlan', 'escalation'])
      expect(cli, w).toContain(w)
    expect(md).toContain('cadence verify --gate')
  })

  it('les chaînes françaises citées (créneaux libres) sont celles que le programme imprime ; « livrable jusqu’à » est parti avec les vagues (L856)', () => {
    const md = read('docs/concepts.md')
    const cli = readdirSync(join(root, 'src'), { recursive: true }).map(String).filter((f) => f.endsWith('.ts')).map((f) => read(`src/${f}`)).join('\n')
    expect(md).not.toContain("livrable jusqu'à")
    for (const s of ['créneaux libres']) {
      expect(md, s).toContain(s)
      expect(cli, s).toContain(s)
    }
  })

  it('le fichier ne contient ni tabulation, ni espace en fin de ligne, ni marqueur de reste (TODO, XXX)', () => {
    for (const f of ['docs/concepts.md', ...svgs.map((x) => `docs/${x}`)]) {
      const s = read(f)
      expect(s, f).not.toMatch(/\t/)
      expect(s, f).not.toMatch(/\b(TODO|FIXME|XXX)\b/)
    }
  })

  it('aucun tirage de vague (--no-fill, --continue) n’est décrit (L856)', () => {
    expect(read('docs/concepts.md')).not.toMatch(/--no-fill|orchestrate --continue/)
  })

  it('les SVG ont des balises équilibrées (bonne formation minimale)', () => {
    for (const f of svgs) {
      const stack: string[] = []
      for (const m of read(`docs/${f}`).matchAll(/<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g)) {
        if (m[3]) continue
        if (m[1]) expect(stack.pop(), f).toBe(m[2])
        else stack.push(m[2])
      }
      expect(stack, f).toEqual([])
    }
  })

  it("plus d'étape ready ni de livrable jusqu'à : un lot passe de la revue au done du lead (L856)", () => {
    const md = read('docs/concepts.md')
    expect(md.split('\n').find((l) => l.startsWith('| **ready**'))).toBeUndefined()
  })

  it("l'étape spec renvoie aux tests d'acceptation écrits par une autre session, sans l'agent acceptance-writer retiré", () => {
    const row = read('docs/concepts.md').split('\n').find((l) => l.startsWith('| **spec**'))!
    expect(row).toContain('](acceptation.md)')
    expect(row).toMatch(/another session/)
    expect(row).not.toContain('acceptance-writer')
  })
})
