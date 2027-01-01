// L827 : raf config <lot> [--off] déclare un lot de config (config: true) par une commande qui écrit la clé puis la relit comme la porte.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { lotsDeConfig } from '../scripts/lot-de-config.mjs';
import { writesPlan } from '../src/cli/attente-commands.js';
import { gitRepo } from './helpers.js';

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, {
    cwd: dir,
    env: { RAF_TODAY: '2026-12-07' },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date('2026-12-07T09:30:00'),
  }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const PLAN = '.cadence/raf.yaml';
const yaml = (dir: string) => readFileSync(join(dir, PLAN), 'utf8');
/** Ce que la porte lit : la fonction même de scripts/lot-de-config.mjs. */
const porte = (dir: string) => lotsDeConfig((f) => (f === PLAN ? yaml(dir) : null));

function projet() {
  const dir = gitRepo();
  raf(dir, 'init', '--project', 'demo');
  raf(dir, 'add', 'Config des tests', '--estimate', '0.25');
  raf(dir, 'add', 'Autre lot');
  return dir;
}

describe('raf config <lot> (L827)', () => {
  it('pose config: true juste après title:, la porte le voit, et le dit', () => {
    const dir = projet();
    const r = raf(dir, 'config', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).toContain('L1 : config: true écrit et relu dans .cadence/raf.yaml');
    expect(porte(dir)).toEqual(new Set(['L1']));
    expect(yaml(dir)).toMatch(/- id: L1\n {4}title: Config des tests\n {4}config: true\n/);
  });

  it('après public: quand le lot en a un ; une seconde fois : déjà, rien de réécrit', () => {
    const dir = projet();
    expect(raf(dir, 'public', 'L1', 'Titre public').code).toBe(0);
    raf(dir, 'config', 'L1');
    expect(yaml(dir)).toMatch(/ {4}public: Titre public\n {4}config: true\n/);
    const avant = yaml(dir);
    const again = raf(dir, 'config', 'L1');
    expect(again.code).toBe(0);
    expect(again.out).toContain('déjà un lot de config');
    expect(yaml(dir)).toBe(avant);
  });

  it('--off retire la clé, relu ; sur un lot qui ne l\'a pas : rien à retirer, plan intact', () => {
    const dir = projet();
    raf(dir, 'config', 'L1');
    const off = raf(dir, 'config', 'L1', '--off');
    expect(off.code).toBe(0);
    expect(off.out).toContain('retiré');
    expect(yaml(dir)).not.toContain('config:');
    expect(porte(dir).size).toBe(0);
    const avant = yaml(dir);
    const rien = raf(dir, 'config', 'L2', '--off');
    expect(rien.code).toBe(0);
    expect(rien.out).toContain('rien à retirer');
    expect(yaml(dir)).toBe(avant);
  });

  it('--off retire aussi une clé que la porte ne lit pas (config: "true")', () => {
    const dir = projet();
    writeFileSync(join(dir, PLAN), yaml(dir).replace('    title: Autre lot\n', '    title: Autre lot\n    config: "oui"\n'));
    expect(raf(dir, 'config', 'L2', '--off').code).toBe(0);
    expect(yaml(dir)).not.toContain('config:');
  });

  it('refuse, sans rien écrire : lot inconnu, sous-tâche, lot done ou dropped', () => {
    const dir = projet();
    raf(dir, 'add', 'tâche', '--parent', 'L2');
    raf(dir, 'start', 'L1');
    raf(dir, 'done', 'L1', '--force');
    raf(dir, 'drop', 'L2', '--reason', 'plus utile');
    const avant = yaml(dir);
    for (const [id, motif] of [['L99', /lot inconnu : L99/], ['L2/t1', /sous-tâche/], ['L1', /L1 est done/], ['L2', /L2 est dropped/]] as const) {
      const r = raf(dir, 'config', id);
      expect(r.code, id).toBe(2);
      expect(r.err, id).toMatch(motif);
    }
    expect(yaml(dir)).toBe(avant);
  });

  it('refuse un usage faux : sans lot, deux lots, --all', () => {
    const dir = projet();
    expect(raf(dir, 'config', 'L1', 'L2').err).toContain('usage : raf config <lot> [--off]');
    expect(raf(dir, 'config', 'L1', '--all').err).toContain('usage : raf config <lot> [--off]');
    // sans argument : c'est toujours cadence config set qui répond
    expect(raf(dir, 'config').err).toContain('cadence config set');
    expect(yaml(dir)).not.toContain('config:');
  });

  it('refuse un plan en lecture seule (tenu par un autre outil)', () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'taches.yaml'), 'taches:\n- id: B1\n  titre: t\n  etat: a_faire\n');
    writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  path: taches.yaml\n  lots: taches\n  fields: { title: titre, status: etat }\n  statuses: { todo: a_faire }\n');
    const avant = readFileSync(join(dir, 'taches.yaml'), 'utf8');
    const r = raf(dir, 'config', 'B1');
    expect(r.code).toBe(2);
    expect(r.err).toContain('lecture seule');
    expect(readFileSync(join(dir, 'taches.yaml'), 'utf8')).toBe(avant);
  });

  it('refuse un plan natif hors des chemins que la porte lit', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo', '--file', 'ailleurs/plan.yaml');
    raf(dir, 'add', 'A', '--file', 'ailleurs/plan.yaml');
    const r = raf(dir, 'config', 'L1', '--file', 'ailleurs/plan.yaml');
    expect(r.code).toBe(2);
    expect(r.err).toContain('la porte ne lit config: true que dans');
    expect(readFileSync(join(dir, 'ailleurs/plan.yaml'), 'utf8')).not.toContain('config:');
  });

  it('un plan aux « - » en colonne de la clé parente : écrit mais pas lu par la porte, sortie 2 qui le dit', () => {
    const dir = projet();
    writeFileSync(join(dir, PLAN), yaml(dir).replace(/^ {2}- /gm, '- ').replace(/^ {4}/gm, '  '));
    const r = raf(dir, 'config', 'L1');
    expect(r.code).toBe(2);
    expect(r.err).toContain('la porte ne voit pas L1 comme lot de config');
  });

  it('écrit le plan (mis en attente quand un run le tient) ; cadence config set, non', () => {
    expect(writesPlan('config', { rest: ['L1'], values: {} })).toBe(true);
    expect(writesPlan('config', { rest: ['L1'], values: { off: true } })).toBe(true);
    expect(writesPlan('config', { rest: ['set', 'cle', 'valeur'], values: { all: true } })).toBe(false);
    expect(writesPlan('config', { rest: [], values: {} })).toBe(false);
  });

  it('la commande est dans l\'aide', () => {
    expect(raf(gitRepo(), '--help').out).toContain('raf config <id> [--off]');
  });
});
