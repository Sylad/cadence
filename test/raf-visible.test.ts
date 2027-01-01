import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { check } from '../src/plan/check.js';
import { linkCommits } from '../src/plan/link.js';
import { Plan } from '../src/plan/plan.js';
import { gitRepo } from './helpers.js';
import { docText } from './docs-text.js';
import { lotsDuPlanReel } from './plan-reel.js';

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, {
    cwd: dir,
    env: { RAF_TODAY: '2026-10-23' },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date('2026-10-23T09:30:00'),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const yaml = (dir: string) => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');

function projet() {
  const dir = gitRepo();
  raf(dir, 'init', '--project', 'demo');
  return dir;
}

describe('raf visible', () => {
  it('on pose visible: true sur un lot existant, après quickwin', () => {
    const dir = projet();
    raf(dir, 'add', 'Revue UX — accueil', '--estimate', '0.5', '--quickwin');
    expect(raf(dir, 'visible', 'L1', 'on').code).toBe(0);
    const lignes = yaml(dir).split('\n').map((l) => l.trim());
    expect(lignes).toContain('visible: true');
    expect(lignes.indexOf('visible: true')).toBeGreaterThan(lignes.indexOf('quickwin: true'));
  });

  it('on sur un lot déjà visible ne change rien (idempotent)', () => {
    const dir = projet();
    raf(dir, 'add', 'A', '--visible');
    const avant = yaml(dir);
    expect(raf(dir, 'visible', 'L1', 'on').code).toBe(0);
    expect(yaml(dir)).toBe(avant);
  });

  describe('on dans un plan dont les lots visibles ont un titre public (L142 et L358 du plan du dépôt)', () => {
    /** L1 : L142 du plan réel, visible et titré ; L2 : L358, sous son titre réel, non visible et sans titre public. */
    const titre = () => {
      const dir = projet(), reel = (id: string) => lotsDuPlanReel().find((l) => l.id === id)!;
      raf(dir, 'add', reel('L142').title, '--visible', '--public', reel('L142').public!);
      raf(dir, 'add', reel('L358').title);
      return dir;
    };

    it('refusé sans titre public, rien n\'est écrit ; les deux commandes conseillées passent, --file compris', () => {
      const dir = titre(), avant = yaml(dir);
      const r = raf(dir, 'visible', 'L2', 'on', '--file', '.cadence/raf.yaml');
      expect(r.code).toBe(2);
      expect(yaml(dir)).toBe(avant);
      expect(r.err).toContain('(L1)');
      expect(r.err).toContain('usage : raf public L2 "titre public" --file .cadence/raf.yaml && raf visible L2 on --file .cadence/raf.yaml');
      expect(raf(dir, 'public', 'L2', 'titre public', '--file', '.cadence/raf.yaml').code).toBe(0);
      expect(raf(dir, 'visible', 'L2', 'on', '--file', '.cadence/raf.yaml').code).toBe(0);
      expect(yaml(dir).match(/visible: true/g)).toHaveLength(2);
    });

    it('passe pour un lot déjà visible, un lot abandonné, off, et un lot terminé dont une Nouveauté donne le titre', () => {
      const dir = titre();
      raf(dir, 'public', 'L2', 'Un titre');
      raf(dir, 'visible', 'L2', 'on');
      raf(dir, 'public', 'L2', '--clear');
      expect(raf(dir, 'visible', 'L2', 'on').code).toBe(0);
      expect(raf(dir, 'visible', 'L2', 'off').code).toBe(0);
      raf(dir, 'done', 'L2', '--force');
      expect(raf(dir, 'visible', 'L2', 'on').code).toBe(2);
      mkdirSync(join(dir, 'docs/nouveautes'), { recursive: true });
      writeFileSync(join(dir, 'docs/nouveautes/2026-10-07-x.md'), '---\ntitle: Titre lisible\ndate: 2026-10-07\ncreated: 2026-10-07T10:00:00+02:00\nlots: [L2]\ncaptures: []\nnocapture: test\n---\ncorps\n');
      expect(raf(dir, 'visible', 'L2', 'on').code).toBe(0);
      raf(dir, 'add', 'Abandonné');
      raf(dir, 'drop', 'L3', '--reason', 'plus utile');
      expect(raf(dir, 'visible', 'L3', 'on').code).toBe(0);
    });

    // Forme du titre : finance L32, le lot qui a fait naître cet écart (L271 du plan du dépôt).
    it('raf check sur une « Revue UX — » non visible conseille des commandes que le plan accepte, avec ou sans titre public demandé', () => {
      const conseil = (dir: string, id: string) => /\((raf .*), ou (raf add .*) pour un nouveau lot\)/.exec(raf(dir, 'check').out.split('\n').find((l) => l.includes(`${id} est une revue UX`))!)!;
      const dir = titre();
      raf(dir, 'add', 'Revue UX — écran Bilans');
      const [, poser, ajouter] = conseil(dir, 'L3');
      expect(poser).toBe('raf public L3 "titre public" && raf visible L3 on');
      expect(raf(dir, 'public', 'L3', 'titre public').code).toBe(0);
      expect(conseil(dir, 'L3')[1]).toBe('raf visible L3 on');
      expect(raf(dir, 'visible', 'L3', 'on').code).toBe(0);
      expect(ajouter).toBe('raf add --visible --public "titre public"');
      expect(raf(dir, 'add', 'A', '--visible', '--public', 'titre public').code).toBe(0);
      const sans = projet();
      raf(sans, 'add', 'Revue UX — écran Bilans');
      expect(conseil(sans, 'L1').slice(1)).toEqual(['raf visible L1 on', 'raf add --visible']);
    });
  });

  it('off retire visible: ; sans effet sur un lot qui ne l\'a pas', () => {
    const dir = projet();
    raf(dir, 'add', 'A', '--visible');
    raf(dir, 'add', 'B');
    expect(raf(dir, 'visible', 'L1', 'off').code).toBe(0);
    expect(yaml(dir)).not.toContain('visible:');
    const avant = yaml(dir);
    expect(raf(dir, 'visible', 'L2', 'off').code).toBe(0);
    expect(yaml(dir)).toBe(avant);
  });

  it('off est refusé sur un lot qui a screen: (raf screen none d\'abord) ; le plan reste intact', () => {
    const dir = projet();
    raf(dir, 'add', 'A', '--visible', '--screen', 'page');
    const avant = yaml(dir);
    const r = raf(dir, 'visible', 'L1', 'off');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('raf screen L1 none');
    expect(yaml(dir)).toBe(avant);
  });

  it('refuse une sous-tâche, un lot inconnu, un usage incomplet ou une valeur autre que on/off', () => {
    const dir = projet();
    raf(dir, 'add', 'A');
    raf(dir, 'add', 'T', '--parent', 'L1');
    const avant = yaml(dir);
    expect(raf(dir, 'visible', 'L1/T1', 'on').code).not.toBe(0);
    expect(raf(dir, 'visible', 'L9', 'on').code).not.toBe(0);
    expect(raf(dir, 'visible', 'L1').code).not.toBe(0);
    expect(raf(dir, 'visible', 'L1', 'oui').code).not.toBe(0);
    expect(raf(dir, 'visible', 'L1', 'on', 'off').code).not.toBe(0);
    expect(yaml(dir)).toBe(avant);
  });

  it('répare l\'écart ux-review-not-visible de raf check, et le message de L271 nomme la commande', () => {
    const dir = projet();
    raf(dir, 'add', 'Revue UX — accueil');
    const ecarts = () => {
      const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
      const lots = plan.lots();
      return check(lots, linkCommits(lots, [], plan.refs), '2026-10-23').filter((i) => i.kind === 'ux-review-not-visible');
    };
    const avant = ecarts();
    expect(avant).toHaveLength(1);
    expect(avant[0].message).toContain('raf visible L1 on');
    raf(dir, 'visible', 'L1', 'on');
    expect(ecarts()).toEqual([]);
  });

  it('documentation : aide, README/docs raf, CHANGELOG', () => {
    expect(readFileSync('src/cli.ts', 'utf8')).toMatch(/raf visible <id> on\|off/);
    expect(docText()).toMatch(/\| `raf visible <id> on\\\|off`/);
    expect(readFileSync('CHANGELOG.md', 'utf8')).toContain('raf visible');
  });
});
