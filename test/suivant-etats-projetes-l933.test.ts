import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { reap } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L933 : vu le 27-11, maritime-atlas:UX-WEB1 (etat teste, revue faite le 18-11) rendu « à reprendre » par cadence suivant. Dans un plan à états
// projetés (plan.statuses d'un plan tenu par un autre outil, ou plan.states du natif), seul un lot à l'état « en cours » est à reprendre :
// teste et bloque, projetés eux aussi sur doing, ne le sont pas.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-11-27T10:00:00Z');

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const env = { RAF_TODAY: '2026-11-27', HOME: home, CADENCE_MAX_SESSIONS: '3' };
  const code = await run(argv, { cwd: dir, env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

type S = { next: { project: string; lot: string; kind: string } | null; reason?: string; waiting: { project: string; lot: string; reason: string }[] };
const suivant = async (parent: string): Promise<S> => JSON.parse((await cad(parent, 'suivant', '--json')).out) as S;

/** Un dépôt git `name` sous `parent`, avec son cadence.yaml et ses fichiers ; rend son dossier. */
function repo(parent: string, name: string, files: Record<string, string>): string {
  const dir = join(parent, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

/** Le plan de maritime-atlas, tenu par un autre outil : etat en_cours, teste, bloque, tous projetés sur doing. */
const maritime = (parent: string, taches: string): string => repo(parent, 'maritime-atlas', {
  'cadence.yaml': 'plan:\n  path: suivi/taches.yaml\n  lots: taches\n  idPattern: \'UX-[A-Z]+\\d+\'\n  fields: { id: code, title: titre, status: etat }\n'
    + '  statuses: { todo: prevu, doing: [en_cours, teste, bloque], done: livre }\n',
  'suivi/taches.yaml': `taches:\n${taches}`,
});

describe('L933 — cadence suivant, plan à états projetés', () => {
  it('plan tenu par un autre outil : UX-WEB1 (etat teste) et un lot bloque ne sont pas à reprendre ; le lot en_cours l\'est', async () => {
    const p = tempDir();
    maritime(p, '  - { code: UX-WEB1, titre: Carte web, etat: teste }\n  - { code: UX-WEB2, titre: Légende, etat: bloque }\n  - { code: UX-WEB3, titre: Recherche, etat: en_cours }\n');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'maritime-atlas', lot: 'UX-WEB3', kind: 'en cours' });
    expect(s.waiting).toEqual([
      { project: 'maritime-atlas', lot: 'UX-WEB1', reason: 'UX-WEB1 à l\'état « teste », pas en cours : ni à reprendre ni à relancer' },
      { project: 'maritime-atlas', lot: 'UX-WEB2', reason: 'UX-WEB2 à l\'état « bloque », pas en cours : ni à reprendre ni à relancer' },
    ]);
  });

  it('mesure — UX-WEB1 seul en cours, à l\'état teste : absent des « à reprendre », le lot neuf d\'un autre projet passe', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), 'priority:\n  - maritime-atlas\n  - beta\n');
    maritime(p, '  - { code: UX-WEB1, titre: Carte web, etat: teste }\n');
    repo(p, 'beta', { '.cadence/raf.yaml': 'project: beta\nsince: 2026-11-01\nlots:\n  - { id: L1, title: Lot neuf, status: todo, estimate: 1, created: 2026-11-27 }\n' });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1', kind: 'neuf' });
    const texte = (await cad(p, 'suivant')).out.split('\n');
    expect(texte[0]).toMatch(/^beta:L1 · Lot neuf · neuf · /);
    expect(texte.some((l) => l.includes('UX-WEB1') && l.includes('en cours sans run ni commit : à reprendre'))).toBe(false);
    expect(texte).toContain('  pas à relancer maritime-atlas:UX-WEB1 à l\'état « teste », pas en cours : ni à reprendre ni à relancer');
  });

  it('plan natif à plan.states : un lot à l\'état teste ou bloque n\'est pas à reprendre, un lot au premier état doing (ou sans state:) l\'est', async () => {
    const p = tempDir();
    const lot = (id: string, state?: string) => `  - { id: ${id}, title: Lot ${id}, status: doing, ${state ? `state: ${state}, ` : ''}estimate: 1, created: 2026-11-27, started: 2026-11-27 }\n`;
    repo(p, 'natif', {
      'cadence.yaml': 'plan:\n  states: { a_faire: todo, code: doing, teste: doing, bloque: doing, termine: done, abandonne: dropped }\n  blockedState: bloque\n',
      '.cadence/raf.yaml': `project: natif\nsince: 2026-11-01\nlots:\n${lot('L1', 'teste')}${lot('L2', 'bloque')}${lot('L3')}`,
    });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'natif', lot: 'L3', kind: 'en cours' });
    expect(s.waiting.map((w) => w.lot)).toEqual(['L1', 'L2']);
  });
});
