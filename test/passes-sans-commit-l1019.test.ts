import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderTestsSansCode, testsSansCode } from '../src/corrections/corrections-sans-code.js';
import { runsOf } from '../src/corrections/corrections.js';
import { runJournals, type ProjectRun } from '../src/perf/perf-runs.js';
import { CAUSES, commitLu, compter, passesDesEtats, rendre } from '../scripts/passes-sans-commit.mjs';

// L1019 : avant, chaque passe « porte rouge » d'un cadence run comptait « sans commit » (commits toujours vides) : 121 sur 121 le 02-12.
const etat = (id: string, corrections: object[], extra: object = {}): ProjectRun =>
  ({ id, repo: '/d/p', project: 'p', lot: 'L1', etat: 'integre', debut: '2026-12-02T08:00:00Z', fin: '2026-12-02T09:00:00Z', corrections, ...extra }) as ProjectRun;
const passes = (states: ProjectRun[]) => runsOf(runJournals(states, () => undefined)).passes;

describe('L1019 — cadence corrections lit les commits des corrections de porte (L842)', () => {
  it('une correction comptée par L842 est mesurée : 0 commit = sans commit, 2 commits = avec ; sans compte, non mesurée', () => {
    const t = testsSansCode(passes([etat('a', [{ rouge: 'r', verte: false, commits: 0 }, { rouge: 'r', verte: true, commits: 2 }]), etat('b', [{ rouge: 'r', verte: true }])]));
    expect(t).toEqual({ passes: 3, sansCode: 1, nonMesurees: 1 });
  });
  it('la ligne du rapport donne la part sur les seules mesurées et nomme les non mesurées', () => {
    expect(renderTestsSansCode({ passes: 121, sansCode: 2, nonMesurees: 108 })[0]).toBe(
      "121 passes lancées sur des tests, 2 terminées sans changement de code sur 13 mesurées (15 %, passes sans commit) ; 108 non mesurées (corrections d'avant L842, sans compte de commits).");
    expect(renderTestsSansCode({ passes: 1, sansCode: 0, nonMesurees: 1 })[0]).toBe("1 passe lancée sur des tests, aucune mesurée ; 1 non mesurée (corrections d'avant L842, sans compte de commits).");
  });
  it('toutes mesurées : la ligne et le --json restent ceux de L510', () => {
    const t = testsSansCode(passes([etat('a', [{ rouge: 'r', commits: 0 }, { rouge: 'r', commits: 1 }])]));
    expect(t).toEqual({ passes: 2, sansCode: 1 });
    expect(Object.keys(t)).toEqual(['passes', 'sansCode']);
    expect(renderTestsSansCode(t)[0]).toBe('2 passes lancées sur des tests, 1 terminée sans changement de code (50 %, passes sans commit).');
  });
});

describe('L1019 — scripts/passes-sans-commit.mjs, la méthode rejouable de l\'étude', () => {
  const etats = [
    etat('a', [{ rouge: 'r', commits: 0, message: '' }, { rouge: 'r', message: 'Correctif commité en `abc1234`.' }]),
    etat('b', [{ rouge: 'r', message: "Je n'ai rien modifié ni commité : la machine était chargée." }]),
    etat('c', [{ rouge: 'r', message: 'rien' }], { lot: undefined }), // sans lot : cadence corrections ne la compte pas
    etat('d', [{ rouge: 'r', message: 'rien' }], { etat: 'en-cours' }), // run pas fini : pas compté non plus
  ];
  const present = (_repo: string, sha: string) => sha === 'abc1234';

  it('les passes sont celles de cadence corrections : run fini qui cite un lot, clé run:<id>/porte-<n>', () => {
    expect(passesDesEtats(etats).map((p) => p.cle)).toEqual(['run:a/porte-1', 'run:a/porte-2', 'run:b/porte-1']);
  });
  it('l\'issue lue : le compte de L842, sinon un sha cité présent dans le dépôt, sinon « rien commité », sinon inconnue', () => {
    const [a1, a2, b1] = passesDesEtats(etats);
    expect([commitLu(a1!, present), commitLu(a2!, present), commitLu(b1!, present)]).toEqual(['non', 'oui', 'non']);
    expect(commitLu({ ...a2!, correction: { message: 'commit `deadbee`' } }, present)).toBe('?');
  });
  it('le tableau compte par cause, recoupe l\'issue classée avec l\'issue lue et liste les passes à classer', () => {
    const r = compter(passesDesEtats(etats), { 'run:a/porte-1': { cause: 'charge', commit: 'aucun' }, 'run:a/porte-2': { cause: 'charge', commit: 'aucun' } }, present);
    expect(r.parCause.charge).toEqual({ passes: 2, sansCommit: 2, exemples: ['run:a/porte-1 (L1)', 'run:a/porte-2 (L1)'] });
    expect(r.ecarts).toEqual(['run:a/porte-2 : classée aucun, état lu oui']);
    expect(r.aClasser).toEqual(['run:b/porte-1']);
    expect(rendre(r)).toContain('| charge | 2 | 100 % | 2 | 100 % |');
  });
  it('le classement commité du 02-12 : 121 passes de lot, chaque cause et chaque issue connues', () => {
    const k: Record<string, { cause: string; commit: string }> = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'docs', 'etudes', 'passes-sans-commit-2026-12-02.json'), 'utf8'));
    expect(Object.values(k).filter((x) => !(x.cause in CAUSES) || !['code', 'hors-code', 'vide', 'aucun'].includes(x.commit))).toEqual([]);
    expect(Object.keys(k).length).toBeGreaterThanOrEqual(121);
  });
});
