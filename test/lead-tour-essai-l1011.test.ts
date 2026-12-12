import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BANCS_ESSAI, tourEssaiLines } from '../src/lead/essai-tour.js';
import { BANCS_COURT } from '../v2/src/bench/verdict.js';
import { echecRepetition } from '../v2/src/sequence/verdict.js';
import { tempDir } from './helpers.js';

// Revue L1011 (mineur) : rien ne forçait la décision sur le bras A-petit. Tant qu'il n'est ni adopté (l'échelle dans bras-A.md)
// ni retiré (bras-A-petit.md absent), le tour du lead le dit en ⚠, avec ce qui reste à mesurer, ou, mesure jouée, la décision à prendre.
const TITRE = '## Le plus petit changement complet';
const COURT = '« cadence2 bench court --candidat A-petit --reference A --repetitions 2 »';
const SEQ = '« cadence2 bench sequence aether-b68-court --candidat A-petit --reference A --repetitions 2 »';
const SUITE = 'puis adopter (l\'échelle recopiée dans v2/briefs/bras-A.md) ou retirer (le bras et v2/briefs/bras-A-petit.md) selon docs/v2/banc.md, « Bras A-petit »';

const git = (d: string, args: string[], date = '2026-12-01T10:00:00Z') =>
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: d, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });

/** Un dépôt qui porte les briefs de A (avec ou sans l'échelle) et de A-petit (ou non), commités le 01-12 ; et une racine de banc. */
function depot(o: { petit?: boolean; aAdopte?: boolean } = {}): { root: string; banc: string; env: NodeJS.ProcessEnv } {
  const root = tempDir(), banc = tempDir(), briefs = join(root, 'v2', 'briefs');
  mkdirSync(briefs, { recursive: true });
  writeFileSync(join(briefs, 'bras-A.md'), `# brief A\n${o.aAdopte ? `\n${TITRE}\n` : ''}`);
  if (o.petit ?? true) writeFileSync(join(briefs, 'bras-A-petit.md'), `# brief A\n\n${TITRE}\n`);
  git(root, ['init', '-q']); git(root, ['add', '.']); git(root, ['commit', '-qm', 'briefs']);
  return { root, banc, env: { BENCH_ROOT: banc } };
}
const historique = (banc: string, lignes: (object | string)[]) =>
  writeFileSync(join(banc, 'historique.jsonl'), `${lignes.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')}\n`);

const DATE = '2026-12-05T10:00:00.000Z';
const court = (x: object = {}) => ({ date: DATE, empreinte: 'e1', candidat: 'A-petit', reference: 'A', vert: true, hebdo: false, frais: 0,
  bancs: ['1-a#1', '1-a#2', '3-b#1', '3-b#2', '7-c#1', '7-c#2'], ...x });
const seq = (repetition: number, x: object = {}) => ({ type: 'sequence', sequence: 'aether-b68-court', run: 'r1', repetition, repetitions: 2, date: DATE,
  empreinte: 'e1', candidat: 'A-petit', reference: 'A', vert: false, hebdo: false, frais: 0, bancs: ['aether-b68-court'], ...x });
const ligneAMesurer = (root: string, banc: string, quoi: string, cmds: string) =>
  `⚠ ${basename(root)} · essai A-petit (L1011) sans décision : à mesurer dans ${join(banc, 'historique.jsonl')} : ${quoi} (${cmds}) ; ${SUITE}`;
const ligneMesure = (root: string) =>
  `⚠ ${basename(root)} · essai A-petit (L1011) mesuré (court et séquence aether-b68-court, A-petit contre A, 2 répétitions) : décision à prendre, ${SUITE}`;

describe('tour du lead : la décision sur l\'essai A-petit (revue L1011)', () => {
  it('retiré (bras-A-petit.md absent) ou adopté (l\'échelle dans bras-A.md) : aucune ligne', () => {
    const r = depot({ petit: false }), a = depot({ aAdopte: true });
    historique(r.banc, []); historique(a.banc, []);
    expect(tourEssaiLines([r.root], r.env)).toEqual([]);
    expect(tourEssaiLines([a.root], a.env)).toEqual([]);
  });

  it('un dépôt sans v2/briefs (un autre projet) : aucune ligne', () => {
    expect(tourEssaiLines([tempDir()], { BENCH_ROOT: tempDir() })).toEqual([]);
  });

  it('sans historique : le fichier lu est nommé absent, les deux mesures à jouer', () => {
    const { root, banc, env } = depot();
    expect(tourEssaiLines([root], env)).toEqual([
      `⚠ ${basename(root)} · essai A-petit (L1011) sans décision : à mesurer, ${join(banc, 'historique.jsonl')} absent : court, séquence aether-b68-court (${COURT}, ${SEQ}) ; ${SUITE}`]);
  });

  it('historique illisible : dit illisible, jamais « à mesurer » comme si rien n\'était joué', () => {
    const { root, banc, env } = depot();
    mkdirSync(join(banc, 'historique.jsonl'));
    const [l] = tourEssaiLines([root], env);
    expect(l).toMatch(new RegExp(`^⚠ ${basename(root)} · essai A-petit \\(L1011\\) sans décision : historique du banc illisible \\(${join(banc, 'historique.jsonl').replace(/[/.]/g, '\\$&')} : .*EISDIR.*\\) ; ${SUITE.replace(/[().]/g, '\\$&')}$`));
  });

  it('court et séquence joués, deux répétitions chacun, après le dernier changement des briefs : décision à prendre', () => {
    const { root, banc, env } = depot();
    historique(banc, [court(), seq(1), seq(2)]);
    expect(tourEssaiLines([root], env)).toEqual([ligneMesure(root)]);
  });

  it('seul le court joué : reste la séquence ; seule la séquence : reste le court', () => {
    const a = depot(), b = depot();
    historique(a.banc, [court()]); historique(b.banc, [seq(1), seq(2)]);
    expect(tourEssaiLines([a.root], a.env)).toEqual([ligneAMesurer(a.root, a.banc, 'séquence aether-b68-court', SEQ)]);
    expect(tourEssaiLines([b.root], b.env)).toEqual([ligneAMesurer(b.root, b.banc, 'court', COURT)]);
  });

  // Deux historiques différents ne donnent « mesuré » que s'ils tiennent la mesure : chacun de ces passages ressemble au court attendu, aucun ne l'est.
  for (const [cas, x] of [
    ['une seule répétition', { bancs: ['1-a', '3-b', '7-c'] }],
    ['deux répétitions sauf au banc 7', { bancs: ['1-a#1', '1-a#2', '3-b#1', '3-b#2', '7-c#1'] }],
    ['sans le banc 7', { bancs: ['1-a#1', '1-a#2', '3-b#1', '3-b#2'] }],
    ['contre cadence-run', { reference: 'cadence-run' }],
    ['candidat A', { candidat: 'A' }],
    ['banc mécanique', { niveau: 'mecanique' }],
    ['non mesurable', { non_mesurable: ['juge'] }],
    ['un banc 17 pris pour le 1', { bancs: ['17-a#1', '17-a#2', '3-b#1', '3-b#2', '7-c#1', '7-c#2'] }],
  ] as const) {
    it(`court ${cas} : ne compte pas`, () => {
      const { root, banc, env } = depot();
      historique(banc, [court(x), seq(1), seq(2)]);
      expect(tourEssaiLines([root], env)).toEqual([ligneAMesurer(root, banc, 'court', COURT)]);
    });
  }

  for (const [cas, lignes] of [
    ['répétition 2 jamais écrite (tuée)', [seq(1)]],
    ['une seule répétition demandée', [seq(1, { repetitions: 1 })]],
    ['deux fois la répétition 1', [seq(1), seq(1)]],
    ['les deux répétitions de deux runs différents', [seq(1, { run: 'r1' }), seq(2, { run: 'r2' })]],
    ['une autre séquence', [seq(1, { sequence: 'ol-1' }), seq(2, { sequence: 'ol-1' })]],
    ['contre cadence-run', [seq(1, { reference: 'cadence-run' }), seq(2, { reference: 'cadence-run' })]],
    ['une répétition non mesurable', [seq(1), seq(2, { non_mesurable: ['étape 2'] })]],
  ] as const) {
    it(`séquence ${cas} : ne compte pas`, () => {
      const { root, banc, env } = depot();
      historique(banc, [court(), ...lignes]);
      expect(tourEssaiLines([root], env)).toEqual([ligneAMesurer(root, banc, 'séquence aether-b68-court', SEQ)]);
    });
  }

  // Revue L1011, 3e passe : une répétition interrompue (quota, session plantée) écrit une ligne rouge « répétition non terminée »
  // (echecRepetition) avec le même run, repetition et repetitions, sans non_mesurable. Elle n'est pas jouée : la ligne vient du vrai v2.
  const coupee = (banc: string, repetition: number, run = 'r1') => echecRepetition(banc, { message: 'quota épuisé\nsuite', run, sequence: 'aether-b68-court',
    repetition, repetitions: 2, maintenant: new Date(DATE), empreinte: 'e1', candidat: 'A-petit', reference: 'A', modele_candidat: 'opus' });

  for (const [cas, avant, k, apres] of [
    ['répétition 2 non terminée', [seq(1)], 2, []],
    ['répétition 1 non terminée, la 2 terminée', [], 1, [seq(2)]],
    ['répétition 2 non terminée puis une ligne terminée du même run (contradictoire)', [seq(1)], 2, [seq(2)]],
  ] as const) {
    it(`séquence ${cas} : ne compte pas`, () => {
      const { root, banc, env } = depot();
      historique(banc, [court(), ...avant]); coupee(banc, k); appendFileSync(join(banc, 'historique.jsonl'), apres.map((l) => `${JSON.stringify(l)}\n`).join(''));
      expect(readFileSync(join(banc, 'historique.jsonl'), 'utf8')).toContain('"rouges":["répétition non terminée : quota épuisé"]');
      expect(tourEssaiLines([root], env)).toEqual([ligneAMesurer(root, banc, 'séquence aether-b68-court', SEQ)]);
    });
  }

  it('séquence rejouée entière après un run interrompu : compte ; une répétition terminée rouge compte aussi', () => {
    const a = depot(), b = depot();
    historique(a.banc, [court(), seq(1)]); coupee(a.banc, 2);
    appendFileSync(join(a.banc, 'historique.jsonl'), `${JSON.stringify(seq(1, { run: 'r2' }))}\n${JSON.stringify(seq(2, { run: 'r2' }))}\n`);
    expect(tourEssaiLines([a.root], a.env)).toEqual([ligneMesure(a.root)]);
    historique(b.banc, [court(), seq(1), seq(2, { rouges: ['régressions : 2 tests rouges'] })]);
    expect(tourEssaiLines([b.root], b.env)).toEqual([ligneMesure(b.root)]);
  });

  it('une interruption d\'un autre run ne retire pas un run complet ; « non terminée » ailleurs que tête de rouge ne coupe pas', () => {
    const { root, banc, env } = depot();
    historique(banc, [court(), seq(1), seq(2, { rouges: ['juge : répétition non terminée dans le rapport cité'] })]); coupee(banc, 2, 'r9');
    expect(tourEssaiLines([root], env)).toEqual([ligneMesure(root)]);
  });

  it('une ligne coupée (écriture en cours) ou illisible est sautée, les autres comptent', () => {
    const { root, banc, env } = depot();
    historique(banc, [court(), '{"type":"sequence","sequ', seq(1), 'pas du json', seq(2)]);
    expect(tourEssaiLines([root], env)).toEqual([ligneMesure(root)]);
  });

  it('donnée périmée : une mesure d\'avant le dernier commit qui change un des deux briefs ne compte pas ; d\'après, si', () => {
    const { root, banc, env } = depot();
    historique(banc, [court({ date: '2026-12-01T09:59:00.000Z' }), seq(1), seq(2)]); // le court précède le commit des briefs (10:00)
    expect(tourEssaiLines([root], env)).toEqual([ligneAMesurer(root, banc, 'court', COURT)]);
    historique(banc, [court({ date: '2026-12-01T10:01:00.000Z' }), seq(1), seq(2)]);
    expect(tourEssaiLines([root], env)).toEqual([ligneMesure(root)]);
    writeFileSync(join(root, 'v2', 'briefs', 'bras-A.md'), '# brief A, changé\n'); // A change après la mesure : A-petit n'est plus A + l'échelle mesurée
    git(root, ['commit', '-qam', 'A change'], '2026-12-06T10:00:00Z');
    expect(tourEssaiLines([root], env)).toEqual([ligneAMesurer(root, banc, 'court, séquence aether-b68-court', `${COURT}, ${SEQ}`)]);
  });

  it('une séquence dont une seule répétition précède le changement des briefs ne compte pas', () => {
    const { root, banc, env } = depot();
    historique(banc, [court(), seq(1, { date: '2026-12-01T09:00:00.000Z' }), seq(2)]);
    expect(tourEssaiLines([root], env)).toEqual([ligneAMesurer(root, banc, 'séquence aether-b68-court', SEQ)]);
  });

  it('les bancs du court sont ceux du banc (v2 BANCS_COURT)', () => expect(BANCS_ESSAI).toEqual(BANCS_COURT));
});
