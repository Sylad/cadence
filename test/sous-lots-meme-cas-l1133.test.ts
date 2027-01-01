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

// L1133 (revue de 12849e59e) : le même cas, rendu par la revue et le second avis en d'autres mots, ou deux fois pendant que le plan est tenu, ne fait
// qu'un sous-lot. Ce qui le reconnaît : son titre (fichier et scénario), sinon le fichier, la commande de preuve et sa sortie.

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
const REDIT = 'page ouverte à minuit : elle garde la même heure';
const PANNE = 'le flux tombe : la salle reste verte';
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

describe('L1133 — le même cas redit en d\'autres mots ne fait pas un second sous-lot', () => {
  it('revue et second avis, même fichier, même preuve et sortie : un seul raf add, les deux formulations gardées', () => {
    const d = depot(), defauts = [cas('D1', MINUIT), cas('avis2-D1', REDIT, { ou: 'src/salle/salle.ts:14' })];
    expect(compte(d.reste(...defauts), 'raf add')).toBe(1);
    d.creer(...defauts);
    expect(d.titres()).toEqual([MINUIT]);
    expect(d.notes().join()).toContain(`scénario : ${REDIT}`);
    expect(d.reste(...defauts)).toBe('');
  });

  it('passe suivante : redit, il n\'ouvre rien ; sa formulation est notée une seule fois', () => {
    const d = depot();
    d.creer(cas('D1', MINUIT));
    d.creer(cas('D4', REDIT));
    expect(d.titres()).toEqual([MINUIT]);
    expect(d.notes()).toHaveLength(2);
    expect(d.notes()[1]).toContain(`scénario : ${REDIT}`);
    d.creer(cas('D1', REDIT));
    expect(d.notes()).toHaveLength(2);
    expect(d.reste(cas('D1', REDIT))).toBe('');
  });

  it('une formulation qui commence comme une autre est tout de même notée', () => {
    const d = depot();
    d.creer(cas('D1', MINUIT));
    d.creer(cas('D1', `${REDIT} (fuseau UTC)`));
    d.creer(cas('D1', REDIT));
    expect(d.titres()).toEqual([MINUIT]);
    expect(d.notes()).toHaveLength(3);
  });

  it.each<[string, Partial<Defaut>]>([
    ['une autre sortie', { sortie: 'KO : 2 rouges' }],
    ['une sortie qui commence pareil', { sortie: 'KO2' }],
    ['une autre preuve', { preuve: 'node b' }],
    ['un autre fichier', { ou: 'src/salle/flux.ts:12' }],
  ])('reste un autre cas : %s', (_, autre) => {
    const d = depot();
    d.creer(cas('D1', MINUIT), cas('avis2-D1', PANNE, autre));
    expect(d.sousLots()).toHaveLength(2);
    d.creer(cas('D9', REDIT, { preuve: 'node c' }));
    expect(d.sousLots()).toHaveLength(3);
  });

  it('deux ids d\'une même revue restent deux cas, même preuve et même sortie ; à la passe suivante aussi, le connu en second', () => {
    const d = depot();
    d.creer(cas('D1', MINUIT), cas('D2', PANNE));
    expect(d.titres()).toEqual([MINUIT, PANNE]);
    const e = depot();
    e.creer(cas('D1', MINUIT));
    e.creer(cas('D1', PANNE), cas('D2', MINUIT));
    expect(e.titres()).toEqual([MINUIT, PANNE]);
  });

  it('le second avis qui rend deux cas avec la preuve du premier n\'en fond qu\'un', () => {
    const d = depot();
    d.creer(cas('D1', MINUIT), cas('avis2-D1', REDIT), cas('avis2-D2', PANNE));
    expect(d.titres()).toEqual([MINUIT, PANNE]);
  });
});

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

  it.each<[string, Defaut]>([
    ['même titre, autre preuve', cas('D1', MINUIT, { preuve: 'node a --json' })],
    ['redit en d\'autres mots', cas('D1', REDIT)],
  ])('deux revues, %s : un seul raf add en attente, qui garde les deux ; appliqué, un sous-lot', (_, second) => {
    const d = depot();
    tenu(d, () => {
      expect(d.creer(cas('D1', MINUIT))).toContain('1 sous-lot(s) hors fiche dans le plan en attente');
      expect(d.creer(second)).toContain('1 sous-lot(s) hors fiche dans le plan en attente');
      d.creer(second);
      expect(readPending(d.repo).map((w) => w.argv[0])).toEqual(['add']);
      expect(d.reste(second)).toBe('');
    });
    expect(d.titres()).toEqual([MINUIT]);
    expect(compte(d.notes().join(), 'défaut D1')).toBe(2);
    expect(d.notes().join()).toContain(`preuve : ${second.preuve} ;`);
    if (second.scenario === REDIT) expect(d.notes().join()).toContain(`scénario : ${REDIT}`);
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

  it('sous-lot déjà au plan, note en attente : la même formulation n\'entre pas deux fois', () => {
    const d = depot();
    d.creer(cas('D1', MINUIT));
    git(d.repo, 'add', '-A');
    git(d.repo, 'commit', '-q', '-m', 'plan: sous-lot');
    tenu(d, () => {
      d.creer(cas('D1', REDIT));
      d.creer(cas('D1', REDIT));
      expect(readPending(d.repo).map((w) => w.argv[0])).toEqual(['note']);
    });
    expect(d.notes()).toHaveLength(2);
  });
});
