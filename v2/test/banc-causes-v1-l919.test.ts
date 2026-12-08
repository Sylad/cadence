// L919 (D-41) : le bilan du banc rend une ligne par cause C1–C5 de l'échec de la V1 (design §0), lue dans les états de cadence run et l'historique de v2/.
// Vécu 27-11 : Sylvain veut vérifier au re-test de la V2 que les 5 causes sont réglées ; mesure : la revue D-30 lit ces lignes sans calcul à la main.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { c4DuDepot, lignesCausesV1, lireRuns, tempsTravail, type RunCause } from '../../scripts/causes-v1.mjs';
import { bench } from '../src/bench/cli.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { ioTest } from './cli.test.js';
import { commite, depot, fauxClaude } from './run-outils.js';
import { dossierTemp } from './temp.js';

const DEPUIS = new Date('2026-11-01T00:00:00Z'), JUSQUA = new Date('2026-11-29T00:00:00Z');
const run = (id: string, x: Partial<RunCause> = {}): RunCause => ({ id, repo: '/p/aether', etat: 'integre', debut: '2026-11-20T10:00:00Z', session: `s-${id}`,
  passes: [{ modele: 'opus' }], ...x });
const NC = (verdict: string) => ({ date: '2026-11-20', verdict });
const lignes = (runs: RunCause[], c4: Parameters<typeof lignesCausesV1>[0]['c4'] = null) => lignesCausesV1({ runs, depuis: DEPUIS, jusqua: JUSQUA, c4 });
const ligne = (runs: RunCause[], c: string, c4: Parameters<typeof lignesCausesV1>[0]['c4'] = null) => lignes(runs, c4).find((l) => l.startsWith(`- ${c} `))!;

describe('les 5 causes de la V1 : une ligne chacune, chiffres prêts à lire', () => {
  const runs: RunCause[] = [
    // L1 : livré en une session, deux portes vertes
    run('1', { lot: 'L1', travail: [{ debut: '2026-11-20T10:00:00Z', fin: '2026-11-20T11:00:00Z' }], portes: [{ ciblee: true, ok: true, duree_s: 300 }, { ciblee: false, ok: true, duree_s: 600 }] }),
    // L2 : rendu par une revue qui parle de la fiche, relancé (correction après revue), sur fable ; trois portes dans le 2e run
    run('2a', { lot: 'L2' }),
    run('2b', { lot: 'L2', correction_revue: true, revue: NC('non conforme : la fiche docs/specs/x/fiche.yaml a 3 écarts'), passes: [{ modele: 'opus' }, { modele: 'fable' }],
      travail: [{ debut: '2026-11-21T10:00:00Z', fin: '2026-11-21T12:00:00Z' }], debut: '2026-11-21T10:00:00Z', portes: [{ ciblee: false, ok: false, duree_s: 1200 }, { ciblee: false, ok: false, duree_s: 1200 }, { ciblee: false, ok: true, duree_s: 1200 }],
      reponses: [{ date: '2026-11-21T11:00:00Z', etat: 'porte-rouge' }, { date: '2026-11-21T11:30:00Z', etat: 'attente' }] }),
    // L3 : rendu par une revue sur la demande, puis clos à la main
    run('3a', { lot: 'L3' }), run('3b', { lot: 'L3', correction_revue: true, revue: NC('non conforme : le bouton demandé manque'), clos: { date: '2026-11-22' }, reponses: [] }),
    // L4 : porte rouge de spec check
    run('4', { lot: 'L4', corrections: [{ rouge: 'cadence spec check docs/specs/a/fiche.yaml\n✗ champ absent' }], reponses: [] }),
    run('hors', { lot: 'L9', debut: '2026-10-01T10:00:00Z' }), // hors de la fenêtre
  ];

  it('en-tête : runs et lots de la fenêtre', () => {
    expect(lignes(runs)[1]).toBe('Les 5 causes de l\'échec de la V1 (L919, D-41) : 6 run(s) de cadence run, 4 lot(s), sur la fenêtre');
  });
  it('C1 : lots rendus pour écart à une fiche (revue ou porte rouge qui en parle) contre écarts à la demande', () => {
    expect(ligne(runs, 'C1')).toBe('- C1 conformité à une fiche figée : 2 lot(s) rendu(s) pour écart à une fiche contre 1 pour écart à la demande, sur 4 lot(s)'
      + ' — V1 : 13 lots rendus pour verrou en 30 j ; visé : 0 pour une fiche');
  });
  it('C2 : sessions qui codent par lot et le modèle de chaque passe', () => {
    expect(ligne(runs, 'C2')).toBe('- C2 contexte découpé : sessions qui codent par lot : 1 pour 2 lot(s), 2 pour 2, 3 ou plus pour 0 (au plus 2 : aether L2) ;'
      + ' passes par modèle : opus 6, fable 1 — V1 : sessions Sonnet successives par lot ; visé : 1 session Opus par lot');
  });
  it('C3 : temps de porte par heure de travail, portes rouges par portée, runs à plus de 2 portes', () => {
    // L1 : 1 h, 900 s de porte ; L2b : 2 h, 3600 s de porte → 4500 s de porte pour 10 800 − 4500 = 6300 s de travail
    expect(ligne(runs, 'C3')).toBe('- C3 portes empilées : 5 porte(s) jouée(s) : 1 ciblée(s) dont 0 rouge(s) (sans rouge), 4 complète(s) dont 2 rouge(s) ;'
      + ' temps de porte 1,3 h pour 1,8 h de travail (0,71 h de porte par heure de travail) ; runs à plus de 2 portes : 1'
      + ' — V1 : 24 min de porte pour 4 min de travail, porte « fin de lot » à 0 rouge ; visé : 2 portes au plus par run');
  });
  it('C3 (revue L919) : l\'attente du lead avant un --reponse tardif et un --clore tardif ne comptent pas comme du travail', () => {
    // rendu porte rouge à 10:30, le lead répond à 15:00, la session reprend jusqu'à 15:20, rendu de nouveau, clos à 18:00 (la dernière écriture de l'état)
    const tardif = run('t', { lot: 'L5', etat: 'porte-rouge', debut: '2026-11-23T10:00:00Z', clos: { date: '2026-11-23T18:00:00Z' },
      reponses: [{ date: '2026-11-23T15:00:00Z', etat: 'porte-rouge' }], portes: [{ ciblee: false, ok: false, duree_s: 300 }, { ciblee: false, ok: false, duree_s: 300 }],
      travail: [{ debut: '2026-11-23T10:00:00Z', fin: '2026-11-23T10:30:00Z' }, { debut: '2026-11-23T15:00:00Z', fin: '2026-11-23T15:20:00Z' }] });
    expect(tempsTravail(tardif)).toBe(50 * 60); // et non 8 h, du départ à la clôture
    // 600 s de porte pour 3000 − 600 = 2400 s de travail
    expect(ligne([tardif], 'C3')).toContain('temps de porte 0,2 h pour 0,7 h de travail (0,25 h de porte par heure de travail) ;');
    // un état d'avant la revue ne note pas ses tronçons : hors de la mesure, et la ligne le dit
    const ancien = run('a', { lot: 'L6', portes: [{ ciblee: true, ok: true, duree_s: 60 }] });
    expect(tempsTravail(ancien)).toBeNull();
    expect(ligne([tardif, ancien], 'C3')).toContain('temps de porte 0,2 h pour 0,7 h de travail (0,25 h de porte par heure de travail)'
      + ' (travail noté sur 1 run(s) à porte sur 2, noté depuis la revue de L919) ;');
    expect(ligne([ancien], 'C3')).toContain('temps de porte 0,0 h pour un travail non mesuré (travail noté sur 0 run(s) à porte sur 1');
  });
  it('C4 : lignes de v2/ et options ajoutées sans rapport de banc ; sans git : non mesuré', () => {
    const c4 = { ajoutees: 120, retirees: 30, lignes: 7000, budget: 7206, optionsAjoutees: [['bench --x', 'docs/v2/banc.md'], ['run --y', 'docs/v2/mesures/y.md']] as [string, string][] };
    expect(ligne(runs, 'C4', c4)).toBe('- C4 mécanismes sans mesure : v2/ +120 −30 lignes sur la fenêtre (7000 aujourd\'hui, budget 7206) ; options ajoutées : 2, dont 1 sans rapport de banc (bench --x)'
      + ' — V1 : src de 6 400 à 39 300 lignes en un mois, 27 options ; visé : aucune option sans rapport de banc');
    expect(ligne(runs, 'C4')).toMatch(/^- C4 mécanismes sans mesure : non mesuré \(historique git de v2\/ illisible\)/);
  });
  it('C5 : gestes du lead par lot (relances, réponses hors question, clôtures), vraies questions à part', () => {
    expect(ligne(runs, 'C5')).toBe('- C5 lead qui rattrape la machine : 4 geste(s) du lead sur 4 lot(s) (1,00 par lot : relances 2, réponses hors question 1, clôtures 1) ;'
      + ' vraies questions à Sylvain : 1 ; réponses notées sur 3 run(s) sur 6 (notées depuis L919) — V1 : 12 interventions sur 8 demandes ; visé : 0 hors vraie question');
  });
  it('fenêtre vide : des zéros, jamais une erreur', () => {
    const l = lignes([]);
    expect(l).toHaveLength(7);
    expect(l.find((x) => x.startsWith('- C3 '))).toContain('temps de porte 0,0 h pour un travail non mesuré');
    expect(l.find((x) => x.startsWith('- C5 '))).toContain('0 geste(s) du lead sur 0 lot(s) (n/d par lot');
  });
});

describe('lecture : états de cadence run et historique de v2/', () => {
  it('lireRuns ignore un fichier illisible ou qui n\'est pas un état ; la date du fichier (repoussée par --clore) n\'est pas lue', () => {
    const d = dossierTemp('runs-l919-');
    writeFileSync(join(d, 'a-1.json'), JSON.stringify({ id: '1', debut: '2026-11-20T10:00:00Z', etat: 'integre' }));
    utimesSync(join(d, 'a-1.json'), new Date('2026-11-20T12:00:00Z'), new Date('2026-11-20T12:00:00Z'));
    writeFileSync(join(d, 'a-3.json'), '{ illisible');
    writeFileSync(join(d, 'verrou.json'), JSON.stringify({ id: 'x', repo: '/p', fichier: '/p/x.json' }));
    writeFileSync(join(d, 'a-1.verrou'), '{}');
    expect(lireRuns(d)).toEqual([{ id: '1', debut: '2026-11-20T10:00:00Z', etat: 'integre' }]);
    expect(lireRuns(join(d, 'absent'))).toEqual([]);
  });
  it('c4DuDepot : lignes ajoutées et retirées de v2/src et v2/hooks depuis la fenêtre, options apparues', () => {
    const d = dossierTemp('depot-l919-'), g = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: d, env: { ...process.env, GIT_COMMITTER_DATE: a.at(-1)!, GIT_AUTHOR_DATE: a.at(-1)! } });
    mkdirSync(join(d, 'v2', 'src'), { recursive: true }); mkdirSync(join(d, 'v2', 'hooks'));
    writeFileSync(join(d, 'v2', 'budget.json'), JSON.stringify({ noyau: { total: 100 }, mesure: { total: 50 } }));
    writeFileSync(join(d, 'v2', 'options.json'), JSON.stringify({ options: { 'bench --a': 'docs/v2/banc.md' } }));
    writeFileSync(join(d, 'v2', 'src', 'a.ts'), 'a\nb\nc\n');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: d }); g('add', '.'); g('commit', '-qm', 'base', '--date', '2026-10-20T10:00:00Z');
    writeFileSync(join(d, 'v2', 'src', 'a.ts'), 'a\nc\nd\ne\n'); writeFileSync(join(d, 'v2', 'hooks', 'h.mjs'), 'x\n'); writeFileSync(join(d, 'v2', 'src', 'a.d.ts'), 'type x = 1;\n');
    writeFileSync(join(d, 'v2', 'options.json'), JSON.stringify({ options: { 'bench --a': 'docs/v2/banc.md', 'bench --b': 'docs/v2/banc.md' } }));
    g('add', '.'); g('commit', '-qm', 'suite', '--date', '2026-11-20T10:00:00Z');
    expect(c4DuDepot(d, DEPUIS)).toEqual({ ajoutees: 3, retirees: 1, lignes: 7, budget: 150, optionsAjoutees: [['bench --b', 'docs/v2/banc.md']] });
    expect(c4DuDepot(dossierTemp('pas-git-l919-'), DEPUIS)).toBeNull();
  });
});

describe('cadence run note les réponses du lead (C5), et bench bilan rend les 5 lignes', () => {
  let t = Date.parse('2026-11-20T08:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime((t += 60_000)); });
  afterEach(() => { vi.useRealTimers(); });
  it('--reponse note la réponse et l\'état repris ; le bilan lit les états à côté du dépôt', async () => {
    const repo = depot(), exec = fauxClaude([commite('a.txt'), commite('b.txt'), commite('fait.txt')]); // travail et correction du run rouges, la réponse du lead le rend vert
    const e1 = executerRun({ repo, demande: 'x', lot: 'L7', exec, out: () => {} });
    expect(e1.etat).toBe('porte-rouge');
    vi.setSystemTime(t + 30 * 60_000);
    const e2 = repondreRun(e1.id, repo, 'corrige', { exec, out: () => {} });
    expect(e2.etat).toBe('integre');
    const etat = JSON.parse(readFileSync(e2.fichier, 'utf8')) as Etat;
    expect(etat.reponses).toEqual([{ date: new Date(t + 30 * 60_000).toISOString(), etat: 'porte-rouge' }]);
    // revue L919 : un tronçon de travail par passage (lancement, puis reprise par --reponse), sans les 30 min d'attente du lead entre les deux
    const lance = new Date(t).toISOString(), repris = new Date(t + 30 * 60_000).toISOString();
    expect(etat.travail).toEqual([{ debut: lance, fin: lance }, { debut: repris, fin: repris }]);
    const racine = dossierTemp('banc-l919-'), io = ioTest({ BENCH_ROOT: racine }); io.now = () => new Date('2026-11-29T00:00:00Z');
    expect(await bench(['bilan'], io, repo)).toBe(0);
    const i = io.sortie.findIndex((l) => l.startsWith('Les 5 causes de l\'échec de la V1'));
    expect(io.sortie[i]).toContain(': 1 run(s) de cadence run, 1 lot(s), sur la fenêtre');
    expect(io.sortie.slice(i + 1).map((l) => l.slice(0, 5))).toEqual(['- C1 ', '- C2 ', '- C3 ', '- C4 ', '- C5 ']);
    expect(io.sortie[i + 3]).toContain('3 porte(s) jouée(s) : 0 ciblée(s) dont 0 rouge(s), 3 complète(s) dont 2 rouge(s)');
    expect(io.sortie[i + 5]).toContain('1 geste(s) du lead sur 1 lot(s) (1,00 par lot : relances 0, réponses hors question 1, clôtures 0) ; vraies questions à Sylvain : 0 —');
  });
});
