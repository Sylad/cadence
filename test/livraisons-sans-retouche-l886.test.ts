import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analyserLog, cite, lotsDuSujet, mesurer, modeDuLot, plagesModifiees, principal, resumer, type Commit,
} from '../scripts/livraisons-sans-retouche.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L886 : taux de livraisons intégrées sans retouche, depuis git et le plan, sans modèle.
afterEach(cleanupTempDirs);

const J = 86_400_000, T0 = Date.parse('2026-10-01T10:00:00Z');
let n = 0;
const commit = (jour: number, sujet: string, fichiers: string[], minutes = 0): Commit => {
  const t = T0 + jour * J + minutes * 60_000;
  return { sha: `c${++n}`.padEnd(40, '0'), t, date: new Date(t).toISOString(), sujet, fichiers };
};
const MAINTENANT = T0 + 90 * J;
const mesure = (commits: Commit[], lots: object[], origines: Record<string, string[]> = {}) =>
  mesurer({ projet: 'p', prefixe: 'L', lots: lots as never, commits, origines: (sha) => new Set(origines[sha] ?? []), maintenant: MAINTENANT });

describe('L886 — lot cité par un commit', () => {
  it('portée et sous-tâches, jamais un lot cité seulement dans le texte', () => {
    expect(lotsDuSujet('fix(L12, L13): x (L14/t1)')).toEqual(['L12', 'L13', 'L14']);
    expect(lotsDuSujet('feat: comme L12 le faisait')).toEqual([]);
    expect(lotsDuSujet('fix(Q-PORTE1): y', 'Q-PORTE')).toEqual(['Q-PORTE1']);
  });
  it('un plan cite L12, pas L123', () => {
    expect(cite('suite de L12.', 'L12')).toBe(true);
    expect(cite('voir L123', 'L12')).toBe(false);
  });
});

describe('L886 — mesure', () => {
  const lots = [{ id: 'L1', status: 'done' }, { id: 'L2', status: 'done', title: 'suite de L1' }, { id: 'L3', status: 'done' }, { id: 'L4', status: 'todo' }];

  it('un lot sans commit postérieur est sans retouche ; un lot non fini ou sans commit de code n’est pas mesuré', () => {
    const l = mesure([commit(0, 'feat(L1): a', ['src/a.ts']), commit(0, 'plan: L4 démarré', ['.cadence/raf.yaml']), commit(1, 'feat(L4): d', ['src/d.ts'])], lots);
    expect(l.map((x) => x.lot)).toEqual(['L1']);
    expect(l[0]).toMatchObject({ sans_retouche: true, correctifs: 0, fenetre_complete: true, mode: 'autre', zone: 1 });
  });

  it('les commits du lot intégrés d’un bloc (≤ 5 min) font la livraison ; un commit du lot intégré plus tard est un correctif', () => {
    const l = mesure([commit(0, 'feat(L1): a', ['src/a.ts']), commit(0, 'fix(L1): porte rouge', ['src/a.ts'], 2), commit(3, 'fix(L1): revue r1', ['src/a.ts'])], lots);
    expect(l[0]).toMatchObject({ commits: 2, correctifs: 1, sans_retouche: false });
  });

  it('au-delà de 30 jours, rien ne compte', () => {
    const l = mesure([commit(0, 'feat(L1): a', ['src/a.ts']), commit(31, 'fix(L1): tard', ['src/a.ts'])], lots);
    expect(l[0].sans_retouche).toBe(true);
  });

  it('un lot de suite compte s’il touche la zone du lot, pas ailleurs', () => {
    const dans = mesure([commit(0, 'feat(L1): a', ['src/a.ts']), commit(2, 'feat(L2): b', ['src/a.ts'])], lots);
    expect(dans[0]).toMatchObject({ lots_suite: 1, commits_suite: 1, suites: 'L2', sans_retouche: false });
    const ailleurs = mesure([commit(0, 'feat(L1): a', ['src/a.ts']), commit(2, 'feat(L2): b', ['src/b.ts'])], lots);
    expect(ailleurs[0].sans_retouche).toBe(true);
  });

  it('un fix d’un autre lot compte s’il modifie des lignes écrites par le lot (blame), pas s’il touche seulement le fichier', () => {
    const a = commit(0, 'feat(L1): a', ['src/a.ts']), f = commit(4, 'fix(L3): c', ['src/a.ts']), g = commit(5, 'feat(L3): d', ['src/a.ts']);
    expect(mesure([a, f], lots, { [f.sha]: [a.sha] })[0]).toMatchObject({ fix_lignes: 1, sans_retouche: false });
    expect(mesure([a, f], lots, { [f.sha]: ['autre'.padEnd(40, '0')] })[0].sans_retouche).toBe(true);
    expect(mesure([a, g], lots, { [g.sha]: [a.sha] })[0].sans_retouche).toBe(true); // un feat n’est pas un correctif
  });

  it('les fichiers de suivi (plan, changelog, package.json) ne font pas la zone', () => {
    const l = mesure([commit(0, 'feat(L1): a', ['src/a.ts', 'changelog.d/L1.md', 'package.json']), commit(1, 'feat(L2): b', ['package.json', 'changelog.d/L1.md'])], lots);
    expect(l[0]).toMatchObject({ zone: 1, sans_retouche: true });
  });

  it('fenêtre pas encore close : comptée « en cours », hors du taux', () => {
    const l = mesurer({ projet: 'p', prefixe: 'L', lots: lots as never, commits: [commit(0, 'feat(L1): a', ['src/a.ts'])], origines: () => new Set(), maintenant: T0 + 10 * J });
    expect(l[0].fenetre_complete).toBe(false);
    expect(resumer(l).find((g) => g.projet === 'tous')).toMatchObject({ lots: 0, enCours: 1, taux: null });
  });

  it('--maintenant ignore ce qui est intégré après', () => {
    const l = mesurer({ projet: 'p', prefixe: 'L', lots: lots as never, commits: [commit(0, 'feat(L1): a', ['src/a.ts']), commit(40, 'feat(L3): x', ['src/x.ts'])], origines: () => new Set(), maintenant: T0 + 35 * J });
    expect(l.map((x) => x.lot)).toEqual(['L1']);
  });

  it('revue non conforme notée au plan : comptée à part', () => {
    const l = mesure([commit(0, 'feat(L1): a', ['src/a.ts']), commit(0, 'plan: L1 revue non conforme r1, 2 sous-tâches', ['.cadence/raf.yaml'], 30)], lots);
    expect(l[0]).toMatchObject({ revues_non_conformes: 1, sans_retouche: true });
  });

  it('résumé par projet et par mode', () => {
    const l = mesure([commit(0, 'feat(L1): a', ['src/a.ts']), commit(1, 'feat(L3): c', ['src/c.ts']), commit(2, 'fix(L3): c', ['src/c.ts'])], lots);
    const r = resumer(l);
    expect(r.find((g) => g.projet === 'p' && g.mode === 'autre')).toMatchObject({ lots: 2, sans: 1, taux: 0.5, correctifs: 1 });
  });
});

describe('L886 — mode', () => {
  it('cadence run intégré > vague v1 > autre', () => {
    const runs = [{ repo: '/r', lot: 'L1', mode: 'complet', etat: 'rendu', debut: '1' }, { repo: '/r', lot: 'L1', mode: 'leger', etat: 'integre', debut: '2' }];
    expect(modeDuLot({ id: 'L1' }, runs)).toBe('run-leger');
    expect(modeDuLot({ id: 'L1' }, runs.slice(0, 1))).toBe('run-complet');
    expect(modeDuLot({ id: 'L2', review: { verdict: 'conforme — orchestré (vague 2026-10-28-1545, 0 passe(s) de correction)' } }, runs)).toBe('vague-v1');
    expect(modeDuLot({ id: 'L2' }, runs)).toBe('autre');
  });
});

describe('L886 — git', () => {
  it('plages modifiées d’un diff -U0 : ajouts purs exclus, chemin du parent', () => {
    const diff = ['diff --git a/x b/y', '--- a/x', '+++ b/y', '@@ -3 +3 @@', '@@ -10,0 +11,2 @@', '@@ -20,4 +22,1 @@', '--- /dev/null', '+++ b/z', '@@ -0,0 +1 @@'].join('\n');
    expect([...plagesModifiees(diff)]).toEqual([['x', [[3, 1], [20, 4]]]]);
  });
  it('analyse du log : sha, date, sujet, fichiers', () => {
    expect(analyserLog('\x1eabc\x1f2026-10-01T10:00:00+02:00\x1ffeat(L1): a\n\nsrc/a.ts\nsrc/b.ts\n')).toEqual([
      { sha: 'abc', t: Date.parse('2026-10-01T08:00:00Z'), date: '2026-10-01T10:00:00+02:00', sujet: 'feat(L1): a', fichiers: ['src/a.ts', 'src/b.ts'] },
    ]);
  });

  it('bout en bout sur un dépôt : CSV, résumé, mode lu dans les états de run, fix attribué par blame', () => {
    const repo = join(tempDir(), 'projet'), runs = tempDir();
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    const git = (date: string, ...a: string[]) => {
      const r = spawnSync('git', a, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
      expect(r.status, r.stderr).toBe(0);
    };
    const ecrire = (f: string, s: string) => { mkdirSync(join(repo, f, '..'), { recursive: true }); writeFileSync(join(repo, f), s); };
    const commiter = (date: string, msg: string) => { git(date, 'add', '-A'); git(date, 'commit', '-qm', msg); };
    git('2026-10-01T10:00:00Z', 'init', '-q');
    ecrire('.cadence/raf.yaml', 'version: 1\nproject: "demo"\nprefix: L\nlots:\n  - { id: L1, status: done }\n  - { id: L2, status: done }\n  - { id: L3, status: done }\n');
    commiter('2026-10-01T10:00:00Z', 'plan: L1 à L3');
    ecrire('src/a.ts', 'un\ndeux\ntrois\n');
    commiter('2026-10-01T11:00:00Z', 'feat(L1): a');
    ecrire('src/b.ts', 'b\n');
    commiter('2026-10-02T11:00:00Z', 'feat(L2): b');
    ecrire('src/b.ts', 'b2\n'); ecrire('src/a.ts', 'un\ndeux\ntrois\nquatre\n'); // ajout pur dans a : pas une retouche de L1
    commiter('2026-10-05T11:00:00Z', 'fix(L3): b corrigé');
    writeFileSync(join(runs, 'projet-r1.json'), JSON.stringify({ repo, lot: 'L1', mode: 'leger', etat: 'integre', debut: '2026-10-01T10:30:00Z' }));
    writeFileSync(join(runs, 'illisible.json'), '{');
    let sortie = '';
    expect(principal([repo, '--runs', runs, '--maintenant', '2026-12-01T00:00:00Z'], (s) => { sortie += s; })).toBe(0);
    const csv = sortie.split('\n').filter((l) => /^demo,/.test(l));
    expect(csv).toHaveLength(3);
    expect(csv[0]).toMatch(/^demo,L1,run-leger,2026-10-01T11:00:00\.000Z,1,1,0,0,0,0,0,true,true,,$/);
    expect(csv[1]).toMatch(/^demo,L2,autre,.*,0,0,0,1,0,true,false,/);
    expect(sortie).toContain('demo | run-leger | 1 | 1 | 100 %');
    expect(csv[2]).toMatch(/^demo,L3,autre,.*,true,true,,$/);
    expect(sortie).toContain('demo | tous | 3 | 2 | 67 %');
  });

  it('dépôt sans plan natif : refus clair', () => {
    expect(() => principal([tempDir()], () => {})).toThrow(/plan introuvable/);
  });
});
