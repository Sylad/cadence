import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import type { Cli } from '../src/lead/moteur-integration.js';
import { creerSousLots, resteSousLots } from '../src/lead/moteur-sous-lots.js';
import { Plan } from '../src/plan/plan.js';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import type { Defaut } from '../scripts/echanges-ia.mjs';
import { git } from './session-harness.js';
import { gitRepo } from './helpers.js';

// L1133 (revue de 12849e59e) : le même cas, rendu deux fois pendant que le plan est tenu, n'entre qu'une fois au plan en attente.

const ENV = { RAF_TODAY: '2026-12-16' };

/** `raf` joué dans ce processus, comme le moteur le joue. */
const cli: Cli = (_bin, args, cwd, env) => {
  const out: string[] = [];
  try {
    const code = run(args, { cwd, env, out: (l) => out.push(l), err: (l) => out.push(l), now: () => new Date('2026-12-16T10:00:00') }) as number;
    return { code, sortie: out.join('\n') };
  } catch (e) {
    return { code: 1, sortie: (e as Error).message };
  }
};

const MINUIT = 'minuit passe, page ouverte : heure figée';
const cas = (id: string, scenario: string, o: Partial<Defaut> = {}): Defaut =>
  ({ id, ou: 'src/salle/salle.ts:12', classe: 'majeur', scenario, preuve: 'node a', sortie: 'KO', ...o });

/** Un dépôt au plan commité avec le lot L1 ; ce qu'on y fait et ce qu'on y lit. */
function depot() {
  const repo = gitRepo();
  cli('raf', ['init', '--project', 'demo'], repo, ENV);
  cli('raf', ['add', 'Salle'], repo, ENV);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  const base = { depot: repo, lot: 'L1', sha: '12849e59e', env: ENV };
  const sousLots = () => Plan.load(join(repo, '.cadence/raf.yaml')).lots().filter((l) => l.parent === 'L1');
  return {
    repo,
    creer: (...horsFiche: Defaut[]) => creerSousLots({ ...base, horsFiche, cli }),
    reste: (...horsFiche: Defaut[]) => resteSousLots({ ...base, horsFiche }),
    sousLots,
    notes: () => sousLots().flatMap((l) => l.notes.map((n) => n.text)),
    titres: () => sousLots().map((l) => l.title.replace('Hors fiche de L1 (src/salle/salle.ts) : ', '')),
  };
}

const compte = (texte: string, morceau: string): number => texte.split(morceau).length - 1;

describe('L1133 — plan tenu : le même cas n\'entre qu\'une fois au plan en attente', () => {
  /** Joue `fait` pendant qu'une porte tient le dépôt, puis applique l'attente. */
  function tenu(d: ReturnType<typeof depot>, fait: () => void): void {
    const liberer = holdRepo(d.repo, 'porte', 'tests');
    try {
      fait();
    } finally {
      liberer();
    }
    expect(cli('raf', ['attente', 'appliquer'], d.repo, ENV).code).toBe(0);
  }

  it('deux revues, même titre, autre preuve : un seul raf add en attente, qui garde les deux ; appliqué, un sous-lot', () => {
    const d = depot(), second = cas('D1', MINUIT, { preuve: 'node a --json' });
    tenu(d, () => {
      expect(d.creer(cas('D1', MINUIT))).toContain('1 sous-lot(s) hors fiche dans le plan en attente');
      expect(d.creer(second)).toContain('1 sous-lot(s) hors fiche dans le plan en attente');
      d.creer(second);
      expect(readPending(d.repo).map((w) => w.argv[0])).toEqual(['add']);
      expect(d.reste(second)).toBe('');
    });
    expect(d.titres()).toEqual([MINUIT]);
    expect(compte(d.notes().join(), 'défaut D1')).toBe(2);
    expect(d.notes().join()).toContain('preuve : node a --json ;');
    expect(d.reste(second)).toBe('');
  });

  it('sans écriture (banc dû, tests rouges) : la preuve de plus est dite sur la ligne, sans second raf add', () => {
    const d = depot();
    tenu(d, () => {
      d.creer(cas('D1', MINUIT));
      const ligne = d.reste(cas('D1', MINUIT, { preuve: 'node b' }));
      expect(ligne).not.toContain('raf add');
      expect(ligne).toContain('après raf attente appliquer');
      expect(ligne).toContain(`Hors fiche de L1 (src/salle/salle.ts) : ${MINUIT}`);
      expect(ligne).toContain('preuve : node b ;');
    });
  });
});
