// Revue de L1236 (défaut 1) : un run « sans-commit » dont la session a commité mais laissé un fichier n'est plus dit « n'a rien commité » par la salle,
// ni « run sans commit » par cadence inspect : la cause vient de son détail.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { measureRuns } from '../src/inspect/inspect.js';
import type { ProjectRun } from '../src/perf/perf-runs.js';
import { statutDuRun, type EtatBrut } from '../src/salle/salle-etapes.js';

const LAISSE = 'la session laisse 1 fichier(s) non commité(s) : reste.txt — ni rebase ni porte sur un arbre qui n\'est pas son commit (ils restent dans le worktree, à commiter ou retirer) ; son dernier mot : « presque »';
const RIEN_ET_LAISSE = 'la session n\'a rien commité et laisse 1 fichier(s) non commité(s) : moitie.txt — ni rebase ni porte sur un arbre qui n\'est pas son commit (ils restent dans le worktree, à commiter ou retirer) ; son dernier mot : « non fini »';
const signaux = { vivant: false, dernier: '2026-12-18T09:00:00Z', maintenant: new Date('2026-12-18T09:30:00Z'), bloqueApresMin: 20, machine: 'm' };
const run = (detail?: string): EtatBrut => ({ id: 'x', repo: '/r', etat: 'sans-commit', debut: '2026-12-18T09:00:00Z', ...(detail === undefined ? {} : { detail }) });

describe('revue L1236 : la salle dit ce que le run sans-commit a laissé', () => {
  it('commits et un fichier laissé : « la session laisse … reste.txt », jamais « n\'a rien commité »', () => {
    expect(statutDuRun(run(LAISSE), signaux)).toEqual({ statut: 'bloque', raison: 'la session laisse 1 fichier(s) non commité(s) : reste.txt' });
  });
  it('la correction qui laisse : la correction est nommée', () => {
    expect(statutDuRun(run(LAISSE.replace('la session', 'la correction')), signaux).raison).toBe('la correction laisse 1 fichier(s) non commité(s) : reste.txt');
  });
  it('rien commité et un fichier laissé : les deux sont dits, sans le dernier mot', () => {
    expect(statutDuRun(run(RIEN_ET_LAISSE), signaux).raison).toBe('la session n\'a rien commité et laisse 1 fichier(s) non commité(s) : moitie.txt');
  });
  it('rien commité, arbre propre : la cause sans le mot (même si le mot contient « — ») ; détail absent (état d\'avant L1236) : le libellé d\'avant', () => {
    expect(statutDuRun(run('la correction n\'a rien commité ; son dernier mot : « a — b »'), signaux).raison).toBe('la correction n\'a rien commité');
    expect(statutDuRun(run(), signaux).raison).toBe('la session n\'a rien commité');
    expect(statutDuRun(run('la session n\'a rien commité'), signaux).raison).toBe('la session n\'a rien commité');
  });
});

describe('revue L1236 : cadence inspect sépare le travail laissé hors du commit du run sans commit', () => {
  const etat = (lot: string, detail?: string): ProjectRun => ({ id: lot, repo: '/x/alpha', project: 'alpha', lot, etat: 'sans-commit', debut: '2026-12-18T10:00:00.000Z', fin: '2026-12-18T10:30:00.000Z', ...(detail ? { detail } : {}) });
  it('« laisse » avec des commits : sa propre cause ; rien commité (avec ou sans fichier laissé, ou détail d\'avant) : run sans commit', () => {
    const { losses } = measureRuns([etat('L1', LAISSE), etat('L2', RIEN_ET_LAISSE), etat('L3'), etat('L4', LAISSE.replace('la session', 'la correction'))]);
    expect(losses.map((l) => [l.lot, l.cause, l.level])).toEqual([
      ['alpha:L1', 'run au travail laissé hors du commit', 'commit'],
      ['alpha:L2', 'run sans commit', 'commit'],
      ['alpha:L3', 'run sans commit', 'commit'],
      ['alpha:L4', 'run au travail laissé hors du commit', 'commit'],
    ]);
  });
});

// Seconde revue de L1236 : la passe de revue de la boucle et la reprise du contrat passent le même contrôle ; leur cause est lue comme les autres.
describe('seconde revue L1236 : la passe de revue et la reprise du contrat, dans la salle et l\'inspection', () => {
  const etat = (lot: string, detail: string): ProjectRun => ({ id: lot, repo: '/x/alpha', project: 'alpha', lot, etat: 'sans-commit', debut: '2026-12-18T10:00:00.000Z', fin: '2026-12-18T10:30:00.000Z', detail });
  it('« la passe de revue laisse … » et « la reprise du contrat laisse … » : la salle les nomme, l\'inspection les range dans le travail laissé hors du commit', () => {
    const revue = LAISSE.replace('la session', 'la passe de revue'), contrat = LAISSE.replace('la session', 'la reprise du contrat');
    expect(statutDuRun(run(revue), signaux).raison).toBe('la passe de revue laisse 1 fichier(s) non commité(s) : reste.txt');
    expect(statutDuRun(run(contrat), signaux).raison).toBe('la reprise du contrat laisse 1 fichier(s) non commité(s) : reste.txt');
    const { losses } = measureRuns([etat('L1', revue), etat('L2', contrat), etat('L3', 'la passe de revue n\'a rien commité ; elle n\'a rien dit'), etat('L4', 'un autre passage laisse 1 fichier')]);
    expect(losses.map((l) => l.cause)).toEqual(['run au travail laissé hors du commit', 'run au travail laissé hors du commit', 'run sans commit', 'run sans commit']);
  });

  // Défaut mineur 2 de la revue : src/salle et src/inspect changés sans page de docs (docs.sync).
  it('les pages publiées le disent : docs/salle.md (la cause lue du détail) et docs/perf.md (les deux libellés de l\'inspection)', () => {
    const page = (f: string) => readFileSync(join(import.meta.dirname, '..', 'docs', f), 'utf8').replace(/\s+/g, ' ');
    expect(page('salle.md')).toContain('`sans-commit`');
    expect(page('salle.md')).toContain('« la session laisse 1 fichier(s) non commité(s) : reste.txt »');
    expect(page('salle.md')).toContain('« la session n\'a rien commité »');
    expect(page('perf.md')).toContain('`run au travail laissé hors du commit`');
    expect(page('perf.md')).toContain('`run sans commit`');
  });
});
