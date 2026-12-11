// L1140, revue r1 (.cadence/revues/cadence-L1140.md) : un test par scénario de la revue, Claude puis Codex.
// Majeur 1 : l'escalade et le plan reconnaissent une revue par la même règle (scripts/revue-cle.mjs) — UX au même texte deux jours de suite, revue sans
// commit aux textes différents le même jour, lot multidépôt aux voisins différents : deux revues des deux côtés.
// Majeur 2 : la revue automatique déposée en fichier (`<parent>/.cadence/revues/<dépôt>-<lot>.md`, ligne VERDICT) compte, même sans raf review.
// Mineur : « indécis » ne remet rien à zéro, seule une revue conforme. Codex : file d'attente relue autour du plan, worktree retiré sous un autre parent.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { modeleDeDepart, revueDuPlan, revueDuFichier, runsDuLot } from '../src/run/escalade.js';
import { PLAN_EN_ATTENTE } from '../../scripts/arbre-non-commite.mjs';
import { cleRevue } from '../../scripts/revue-cle.mjs';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const opus = { modele: 'opus', raison: 'par défaut' };
/** Faux raf : `raf list --json` rend L1 avec ses champs ; `avant`, joué à chaque appel, simule ce qu'un autre programme écrit pendant la lecture. */
function fauxRaf(lot: Record<string, unknown> = {}, avant = ''): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `${avant}\nif (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify([{ id: 'L1', status: 'doing', ...lot }]))});\n`);
  return f;
}
/** La revue automatique du moteur, déposée à côté du dépôt (format de /home/…/developpeur/.cadence/revues/cadence-L1140.md). */
function fichierRevue(repo: string, p: { sha: string; date: string; verdict: string; lot?: string; nom?: string }): string {
  const d = join(dirname(repo), '.cadence', 'revues'), f = join(d, `${p.nom ?? 'projet'}-${p.lot ?? 'L1'}.md`);
  mkdirSync(d, { recursive: true });
  writeFileSync(f, `projet: ${p.nom ?? 'projet'}\nlot: ${p.lot ?? 'L1'}\nref: mini-blue/${p.lot ?? 'L1'}\nsha: ${p.sha}\ndate: ${p.date}\nrc: 0\n---\nJ'ai relu.\n\n**Majeur 1** — x.\n\nVERDICT: ${p.verdict}\n\n## Second avis Codex (non conforme)\n\n- **Majeur** · y\n`);
  return f;
}

describe('L1140 r1 — majeur 1 : le plan et l\'escalade comptent les mêmes revues', () => {
  it('revue UX, runs délégués : « non conforme » le 10-12 puis le même texte le 11-12, aucun run ici → deux revues, Fable', () => {
    const repo = depot(), UX = (date: string) => ({ date, verdict: 'non conforme' });
    const plan = revueDuPlan(repo, 'L1', fauxRaf({ ux: UX('2026-12-11'), prior_ux: [UX('2026-12-10')] }));
    const d = modeleDeDepart(opus, 'L1', [], plan);
    expect([d.modele, d.raison]).toEqual(['fable', '2 revues non conformes du lot L1 (2026-12-10 UX, 2026-12-11 UX)']);
  });

  it('revue de code sans commit (lot dans un dépôt voisin) : deux verdicts du même jour aux textes différents → deux revues, Fable ; le même texte réécrit, une', () => {
    const repo = depot(), R = (verdict: string) => ({ date: '2026-12-11', verdict, commit: null });
    const deux = modeleDeDepart(opus, 'L1', [], revueDuPlan(repo, 'L1', fauxRaf({ review: R('non conforme : marge'), prior_reviews: [R('non conforme : contraste')] })));
    expect(deux.modele).toBe('fable');
    // le même texte vu par un run d'ici et encore au plan : une seule revue
    const runs = [{ id: 'a', repo, lot: 'L1', etat: 'porte-rouge', debut: '2026-12-11T08:00:00Z', revue: R('non conforme : contraste') }];
    expect(modeleDeDepart(opus, 'L1', runs, revueDuPlan(repo, 'L1', fauxRaf({ review: R('non conforme : contraste') }))).modele).toBe('opus');
  });

  it('Codex — lot multidépôt : deux revues au même commit principal et aux voisins différents sont deux revues (plan et escalade) ; mêmes voisins, une', () => {
    const repo = depot(), R = (v: string, voisin: string) => ({ date: '2026-12-11', verdict: `non conforme : ${v}`, commit: 'aaa', repos: { '../front': voisin } });
    expect(cleRevue(R('a', 'f1'))).not.toBe(cleRevue(R('a', 'f2')));
    expect(cleRevue(R('a', 'f1'))).toBe(cleRevue(R('b', 'f1')));
    expect(cleRevue({ date: 'd', verdict: 'x', commit: 'aaa', repos: { a: 'b', c: 'd' } })).toBe(cleRevue({ date: 'd', verdict: 'x', commit: 'aaa', repos: { c: 'd', a: 'b' } }));
    expect(modeleDeDepart(opus, 'L1', [], revueDuPlan(repo, 'L1', fauxRaf({ review: R('b', 'f2'), prior_reviews: [R('a', 'f1')] }))).modele).toBe('fable');
    const runs = [{ id: 'a', repo, lot: 'L1', etat: 'porte-rouge', debut: '2026-12-11T08:00:00Z', revue: R('a', 'f1') }];
    expect(modeleDeDepart(opus, 'L1', runs, revueDuPlan(repo, 'L1', fauxRaf({ review: R('a précisé', 'f1') }))).modele).toBe('opus');
  });
});

describe('L1140 r1 — majeur 2 : la revue automatique déposée en fichier VERDICT compte', () => {
  let t = Date.parse('2026-12-11T08:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const minute = () => vi.setSystemTime((t += 60_000));

  it('cas L1061 du 10-12 : une revue au plan (raf review), la suivante restée en fichier (report en conflit, relance depuis main) → Fable, ligne de lancement à l\'appui', () => {
    const repo = depot(), { l, out } = io();
    const auPlan = { date: '2026-12-10', verdict: 'non conforme : revue auto 1111aaaa (.cadence/revues/projet-L1.md), reporté sur main 2222bbbb', commit: '2222bbbb' };
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 18:42', verdict: 'non conforme' });
    minute();
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf({ review: auPlan }), exec: fauxClaude([commite('fait.txt')]), out });
    const raison = '2 revues non conformes du lot L1 (2026-12-10, 2026-12-11 revue auto)';
    expect(relire(e)).toMatchObject({ modele: 'fable', modele_raison: raison });
    expect(l[0]).toContain(`session Fable (${raison})`);
  });

  it('la revue du fichier, reportée au plan par raf review (elle cite son sha), est une seule revue', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 12:29', verdict: 'non conforme' });
    const auPlan = { date: '2026-12-11', verdict: 'non conforme : revue auto 3333cccc (.cadence/revues/projet-L1.md), reporté sur main 4444dddd', commit: '4444dddd' };
    const plan = revueDuPlan(repo, 'L1', fauxRaf({ review: auPlan }));
    expect(plan.revue).toEqual(auPlan);
    expect(plan.precedentes).toBeUndefined();
    expect(modeleDeDepart(opus, 'L1', [], plan).modele).toBe('opus');
  });

  it('deux revues auto restées en fichier (la 2e écrase la 1re) : le run lancé sur la 1re la garde dans son état, le suivant part en Fable', () => {
    const repo = depot('exit 0'), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const run = () => { minute(); return executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf(), exec: fauxClaude([commite(`f${appels.length}.txt`)], appels), out: () => {} }); };
    expect(run().etat).toBe('integre'); // travail
    fichierRevue(repo, { sha: '1111aaaa', date: '2026-12-11 09:00', verdict: 'non conforme' });
    const b = run();
    expect(relire(b)).toMatchObject({ modele: 'opus', correction_revue: true, revue: { date: '2026-12-11', commit: '1111aaaa', verdict: 'non conforme (revue auto 1111aaaa, projet-L1.md)' } });
    fichierRevue(repo, { sha: '2222bbbb', date: '2026-12-11 10:00', verdict: 'non conforme' });
    expect(relire(run())).toMatchObject({ modele: 'fable', modele_raison: '2 revues non conformes du lot L1 (2026-12-11 revue auto, 2026-12-11 revue auto)' });
  });

  it('une revue auto conforme plus récente que la non conforme du plan remet à zéro ; plus ancienne, elle ne remet rien', () => {
    const repo = depot(), NC = (date: string, c: string) => ({ date, verdict: 'non conforme', commit: c });
    fichierRevue(repo, { sha: '9999eeee', date: '2026-12-11 12:00', verdict: 'conforme' });
    const recent = revueDuPlan(repo, 'L1', fauxRaf({ review: NC('2026-12-10', 'bbb'), prior_reviews: [NC('2026-12-09', 'aaa')] }));
    expect(recent.revue?.verdict).toBe('conforme (revue auto 9999eeee, projet-L1.md)');
    expect(modeleDeDepart(opus, 'L1', [], recent).modele).toBe('opus');
    const ancien = revueDuPlan(repo, 'L1', fauxRaf({ review: NC('2026-12-12', 'ccc'), prior_reviews: [NC('2026-12-12', 'bbb')] }));
    expect(modeleDeDepart(opus, 'L1', [], ancien).modele).toBe('fable');
  });

  it('revueDuFichier : autre lot ou autre dépôt dans l\'en-tête, sans VERDICT, absent → rien ; illisible → l\'erreur nommée', () => {
    const repo = depot();
    expect(revueDuFichier(repo, 'L1')).toEqual({});
    const f = fichierRevue(repo, { sha: '1111aaaa', date: '2026-12-11 09:00', verdict: 'non conforme' });
    expect(revueDuFichier(repo, 'L1').revue).toMatchObject({ date: '2026-12-11', commit: '1111aaaa', auto: true });
    writeFileSync(f, readFileSync(f, 'utf8').replace('lot: L1', 'lot: L12'));
    expect(revueDuFichier(repo, 'L1')).toEqual({});
    writeFileSync(f, readFileSync(f, 'utf8').replace('lot: L12', 'lot: L1').replace('projet: projet', 'projet: autre'));
    expect(revueDuFichier(repo, 'L1')).toEqual({});
    writeFileSync(f, 'projet: projet\nlot: L1\nsha: 1111aaaa\n---\nrien\n');
    expect(revueDuFichier(repo, 'L1')).toEqual({});
    rmSync(f); mkdirSync(f); // un dossier à la place du fichier : illisible
    expect(revueDuFichier(repo, 'L1').erreur).toMatch(/^revue auto illisible \(.*projet-L1\.md : /);
  });
});

describe('L1140 r1 — mineur : « indécis » ne remet pas l\'historique à zéro', () => {
  it('non conforme, non conforme, indécis (en attente) → les deux non conformes comptent encore, Fable ; une conforme, elle, remet à zéro', () => {
    const repo = depot(), NC = (c: string) => ({ date: '2026-12-11', verdict: 'non conforme', commit: c });
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    const attente = (verdict: string) => writeFileSync(join(repo, PLAN_EN_ATTENTE), stringify([{ date: '2026-12-11T12:00:00.000Z', tenu: 'x', argv: ['review', 'L1', verdict, '--vu', 'ccc'] }]));
    attente('indécis : à revoir');
    expect(modeleDeDepart(opus, 'L1', [], revueDuPlan(repo, 'L1', fauxRaf({ review: NC('bbb'), prior_reviews: [NC('aaa')] }))).modele).toBe('fable');
    attente('conforme après 1 correction');
    expect(modeleDeDepart(opus, 'L1', [], revueDuPlan(repo, 'L1', fauxRaf({ review: NC('bbb'), prior_reviews: [NC('aaa')] }))).modele).toBe('opus');
  });
});

describe('L1140 r1 — Codex : lecture concurrente et worktree retiré', () => {
  let t = Date.parse('2026-12-11T08:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const minute = () => vi.setSystemTime((t += 60_000));

  it('une conforme en attente appliquée pendant la lecture du plan, puis deux non conformes : la file relue ne la remet pas en fin de séquence → Fable', () => {
    const repo = depot(), f = join(repo, PLAN_EN_ATTENTE);
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    writeFileSync(f, stringify([{ date: '2026-12-11T08:00:00.000Z', tenu: 'x', argv: ['review', 'L1', 'conforme', '--vu', 'aaa'] }]));
    // raf list : l'attente vient d'être appliquée (file vidée), puis deux non conformes écrites au plan
    const raf = fauxRaf({ review: { date: '2026-12-11', verdict: 'non conforme : b', commit: 'ccc' }, prior_reviews: [{ date: '2026-12-11', verdict: 'non conforme : a', commit: 'bbb' }] },
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(f)}, '[]\\n');`);
    const plan = revueDuPlan(repo, 'L1', raf);
    expect(plan.revue?.commit).toBe('ccc');
    expect(modeleDeDepart(opus, 'L1', [], plan).modele).toBe('fable');
  });

  it('worktree sous un autre parent, retiré depuis : l\'état de son run (dossier noté au lancement dans le dépôt) compte encore → Fable', () => {
    const repo = depot(), wt = join(dossierTemp('lead-'), 'projet-t9');
    git(repo, 'worktree', 'add', '-q', '-b', 'lead', wt);
    const NC1 = { date: '2026-12-10', verdict: 'non conforme : a', commit: 'aaa' }, NC2 = { date: '2026-12-11', verdict: 'non conforme : b', commit: 'bbb' };
    minute();
    const a = executerRun({ repo: wt, demande: 'x', lot: 'L1', raf: fauxRaf({ review: NC1 }), exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(relire(a)).toMatchObject({ revue: NC1 });
    git(repo, 'worktree', 'remove', '--force', wt);
    expect(runsDuLot(join(dirname(repo), '.cadence-run'), repo, 'L1', 'z').map((r) => r.id)).toEqual([a.id]);
    minute();
    const b = executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf({ review: NC2 }), exec: fauxClaude([commite('g.txt'), commite('fait.txt')]), out: () => {} });
    expect(relire(b)).toMatchObject({ modele: 'fable' });
  });
});


describe('L1140 r1 — registre des dossiers d\'états (noterDossierRuns)', () => {
  it('deux lancements notent le même dossier : une ligne, lue une fois ; un dossier noté puis disparu est ignoré ; le dossier du dépôt principal n\'est jamais noté', async () => {
    const { noterDossierRuns } = await import('../src/run/escalade.js');
    const repo = depot(), ailleurs = join(dossierTemp('lead-'), '.cadence-run'), parti = join(dossierTemp('lead-'), '.cadence-run');
    const registre = join(repo, '.git', 'cadence-run-dossiers');
    expect(noterDossierRuns(repo, join(dirname(repo), '.cadence-run'))).toBe(true);
    expect(() => readFileSync(registre, 'utf8')).toThrow();
    expect([noterDossierRuns(repo, ailleurs), noterDossierRuns(repo, ailleurs), noterDossierRuns(repo, parti)]).toEqual([true, true, true]);
    expect(readFileSync(registre, 'utf8').split('\n').filter(Boolean)).toHaveLength(2);
    mkdirSync(ailleurs, { recursive: true });
    writeFileSync(join(ailleurs, 'x-a.json'), JSON.stringify({ id: 'a', repo: '/nulle/part', depot: repo, lot: 'L1', etat: 'integre' }));
    writeFileSync(registre, `${readFileSync(registre, 'utf8')}${ailleurs}\n`); // doublon écrit par un lancement concurrent
    expect(runsDuLot(join(dirname(repo), '.cadence-run'), repo, 'L1', 'z').map((r) => r.id)).toEqual(['a']);
    expect(noterDossierRuns(dossierTemp('hors-git-'), ailleurs)).toBe(false);
  });
});
