// L1276 (#104) : `cadence inspect` montre le mode de chaque run, ses pièces à lire en entier et leur taille au lancement.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { inspectRuns, renderInspection } from '../src/inspect/inspect.js';
import type { ProjectRun } from '../src/perf/perf-runs.js';
import { tempDir } from './helpers.js';
import { avecFigures, lecture } from '../scripts/pieces-run.mjs';

const J = '2026-12-28';
/** Un état tel que run.ts l'écrit : pièces en chemins absolus, sous le worktree (référence) ou l'arbre principal (--piece). */
const etat = (id: string, lot: string, over: Partial<ProjectRun> = {}, h = '10'): ProjectRun => ({ id, repo: '/x/alpha', project: 'alpha', worktree: `/x/.cadence-run/alpha-${id}`, lot, etat: 'integre',
  debut: `${J}T${h}:00:00.000Z`, fin: `${J}T${h}:30:00.000Z`, ...over });
const wt = '/x/.cadence-run/alpha-r1';
const complet = etat('r1', 'L1', { mode: 'complet', pieces: [`${wt}/docs/isobars.md`, '/x/alpha/docs/norme.md', '/kb/a.md'],
  pieces_octets: { [`${wt}/docs/isobars.md`]: 2048, '/x/alpha/docs/norme.md': 81_080, '/kb/a.md': 1024 } });

describe('cadence inspect : mode, pièces et tailles (L1276)', () => {
  it('la colonne mode, puis une ligne par run qui a des pièces, la plus lourde d\'abord, chemins relatifs au dépôt', () => {
    const out = renderInspection(inspectRuns([etat('r0', 'L1', { mode: 'leger', pieces: [], pieces_octets: {} }, '08'), complet, etat('r2', 'L11', { mode: 'leger', pieces: [], pieces_octets: {} })], J, []));
    expect(out[1]).toMatch(/sessions {2}mode +fin$/);
    expect(out[2]).toMatch(/^alpha:L1 .* leger\+complet {2}integre$/);
    expect(out[3]).toMatch(/^alpha:L11 .* leger +integre$/);
    expect(out[4]).toBe('pièces alpha:L1 (r1, mode complet) : 3, 82,2 Kio : docs/norme.md 79,2 Kio, docs/isobars.md 2,0 Kio, /kb/a.md 1,0 Kio');
    expect(out.filter((l) => l.startsWith('pièces '))).toHaveLength(1);
  });

  it('un état d\'avant L1276 (pièces sans taille) ou un fichier disparu : taille n/d, jamais 0 ; sans mode ni pièces : n/d', () => {
    const vieux = inspectRuns([{ ...complet, pieces_octets: undefined }, etat('r3', 'L3')], J, []);
    expect(renderInspection(vieux).filter((l) => l.startsWith('pièces '))).toEqual(['pièces alpha:L1 (r1, mode complet) : 3, taille n/d : docs/isobars.md taille n/d, docs/norme.md taille n/d, /kb/a.md taille n/d']);
    expect(vieux.lots[1]!.readings).toEqual([{ run: 'r3', mode: null, pieces: null, bytes: null }]);
    expect(renderInspection(vieux)[3]).toMatch(/ n\/d +integre$/);
    const disparu = inspectRuns([{ ...complet, pieces_octets: { ...complet.pieces_octets, '/kb/a.md': null } }], J, []).lots[0]!.readings[0]!;
    expect([disparu.bytes, disparu.pieces![2]]).toEqual([null, { path: '/kb/a.md', bytes: null }]);
  });

  it('la commande lit l\'état sur le disque ; --json donne readings', async () => {
    const root = tempDir(), { project: _p, fin: _f, ...e } = { ...complet, repo: join(root, 'alpha'), clos: { date: `${J}T10:30:00.000Z` } };
    mkdirSync(join(root, 'alpha', '.cadence'), { recursive: true }); mkdirSync(join(root, '.cadence-run'));
    writeFileSync(join(root, 'alpha', '.cadence', 'raf.yaml'), 'version: 1\nproject: alpha\nprefix: L\nlots: []\n');
    writeFileSync(join(root, '.cadence-run', 'alpha-r1.json'), JSON.stringify(e));
    const l: string[] = [];
    expect(await run(['inspect', root, '--jour', J, '--json'], { cwd: root, env: process.env, now: () => new Date(`${J}T12:00:00Z`), out: (x: string) => l.push(x), err: (x: string) => l.push(x) } as never), l.join('\n')).toBe(0);
    expect(JSON.parse(l.join('\n')).lots[0].readings[0]).toMatchObject({ run: 'r1', mode: 'complet', pieces: [{ path: 'docs/isobars.md', bytes: 2048 }, { bytes: 81_080 }, { bytes: 1024 }], bytes: 84_152 });
  });

  // Second avis de la revue du 30-12, défaut 2 : le README.md de ce dépôt cite docs/salle-des-machines.gif, que le hook de lecture exige (avecFigures,
  // scripts/figures.mjs) ; la liste et le total d'inspect l'oubliaient.
  it('une pièce Markdown qui cite une image : l\'image exigée par le hook est dans la liste et dans le total', () => {
    const readme = join(process.cwd(), 'README.md'), exiges = avecFigures([readme]);
    expect(exiges.map((f) => f.slice(process.cwd().length + 1))).toEqual(['README.md', 'docs/salle-des-machines.gif']);
    const e = etat('r1', 'L1', { repo: process.cwd(), ...lecture('complet', [readme]) });
    expect(e.pieces).toEqual([readme]); // les pièces de l'état ne changent pas : le hook et le brief ajoutent eux-mêmes les figures
    const r = inspectRuns([e], J, []).lots[0]!.readings[0]!, octets = exiges.map((f) => statSync(f).size);
    expect(r.pieces).toEqual([{ path: 'README.md', bytes: octets[0] }, { path: 'docs/salle-des-machines.gif', bytes: octets[1] }]);
    expect(r.bytes).toBe(octets[0]! + octets[1]!);
    expect(renderInspection(inspectRuns([e], J, [])).find((l) => l.startsWith('pièces '))).toMatch(/^pièces alpha:L1 \(r1, mode complet\) : 2, .* : docs\/salle-des-machines\.gif .*, README\.md /);
  });
});
