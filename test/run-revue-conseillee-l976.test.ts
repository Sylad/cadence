// L976 (D-52) : à la fin d'un run intégré, cadence run imprime la revue conseillée : sonnet pour un petit lot sans écran, opus sinon.
// Revue r1 (M2) : la fin du run et `cadence lead tour` mesurent LA MÊME chose — les commits du lot non encore revus (src/review/review-advice.ts lotReviewAdvice) —
// le run la lit par `raf commits <lot> --revue` sur le dépôt intégré. Ce test vit à la racine : il lui faut le vrai raf, celui du paquet jetable.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../v2/src/run/run.js';
import { depot, fauxClaude, git, io } from '../v2/test/run-outils.js';
import { planLoader } from '../src/plan/plan-config.js';
import { tourRow } from '../src/lead/lead.js';
import { lotReviewAdvice, reviewAdviceLine, tourReviewLines } from '../src/review/review-advice.js';
import { testPackage } from './helpers.js';

const plan = (champs: string) => `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Bouton\n    status: todo\n${champs}`;
const lignes = (n: number, mot = 'l') => Array.from({ length: n }, (_, i) => `${mot}${i}`).join('\n') + '\n';
const commiter = (cwd: string, msg: string) => { git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', msg); };
function avec(repo: string, fichiers: Record<string, string>, msg = 'plan'): string {
  for (const [f, t] of Object.entries(fichiers)) { mkdirSync(join(repo, f, '..'), { recursive: true }); writeFileSync(join(repo, f), t); }
  commiter(repo, msg);
  return repo;
}
const travail = (fichiers: Record<string, string>) => (cwd: string) => {
  writeFileSync(join(cwd, 'fait.txt'), 'ok');
  for (const [f, t] of Object.entries(fichiers)) { mkdirSync(join(cwd, f, '..'), { recursive: true }); writeFileSync(join(cwd, f), t); }
  commiter(cwd, 'feat(L1): bouton');
};
const raf = () => join(testPackage(), 'bin/raf.js');
function lancer(repo: string, fichiers: Record<string, string>) {
  const o = io();
  const e = executerRun({ repo, demande: 'Rends le bouton plus clair', lot: 'L1', raf: raf(), exec: fauxClaude([travail(fichiers)], []), out: o.out, attendre: null });
  return { e, journal: o.l.join('\n'), etat: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat };
}

describe('L976 : la fin de cadence run dit la revue conseillée', () => {
  it('petit lot sans écran : « revue conseillée : sonnet — n lignes, pas d écran », dans le journal et le détail de l état', () => {
    const r = lancer(avec(depot(), { '.cadence/raf.yaml': plan('') }), { 'src/a.ts': lignes(41) });
    expect(r.e.etat).toBe('integre');
    // 41 lignes + fait.txt (1) ; le plan touché par le commit « démarré » n'est pas dans le compte
    expect(r.journal).toContain('revue conseillée : sonnet — 42 lignes, pas d\'écran (1 commit non revu)');
    expect(r.etat.detail).toContain('revue conseillée : sonnet — 42 lignes, pas d\'écran'); // au détail de l'état integre, lu par le lead
  });

  it('lot visible : opus, quelle que soit la taille', () => {
    const r = lancer(avec(depot(), { '.cadence/raf.yaml': plan('    visible: true\n') }), { 'src/a.ts': 'x\n' });
    expect(r.journal).toContain('revue conseillée : opus — lot visible');
  });

  it('100 lignes et plus : opus ; un chemin de review.fullPaths : opus', () => {
    const r = lancer(avec(depot(), { '.cadence/raf.yaml': plan('') }), { 'src/a.ts': lignes(99) });
    expect(r.journal).toContain('revue conseillée : opus — 100 lignes (seuil 100)');
    const yaml = 'porte:\n  test: test -f fait.txt\nreview:\n  fullPaths: [moteur/]\n';
    const s = lancer(avec(depot(), { '.cadence/raf.yaml': plan(''), 'cadence.yaml': yaml }), { 'moteur/a.ts': 'x\n' });
    expect(s.journal).toContain('revue conseillée : opus — touche moteur/a.ts (review.fullPaths)');
  });

  it('un run non intégré n imprime pas de conseil', () => {
    const o = io();
    const e = executerRun({ repo: avec(depot(), { '.cadence/raf.yaml': plan('') }), demande: 'rien', lot: 'L1', raf: raf(), exec: fauxClaude([() => {}], []), out: o.out, attendre: null });
    expect(e.etat).toBe('sans-commit');
    expect(o.l.join('\n')).not.toContain('revue conseillée');
  });

  it('revue r1 (M2) : la fin du run et le tour donnent la même réponse sur le même dépôt — les commits du lot non revus, pas ceux du run seul', () => {
    // 70 lignes du lot déjà sur main, jamais revues (un premier run, ou un commit du lead), puis un run qui en ajoute 40
    const repo = avec(depot(), { '.cadence/raf.yaml': plan('').replace('status: todo', 'status: doing') }); // le tour ne lit que les lots en cours
    avec(repo, { 'src/avant.ts': lignes(70, 'a') }, 'feat(L1): premier passage');
    const r = lancer(repo, { 'src/b.ts': lignes(39, 'b') });
    expect(r.e.etat).toBe('integre');
    const ligneRun = r.etat.detail!.split('\n').find((l) => l.startsWith('revue conseillée : '));
    // le run seul aurait dit « sonnet — 40 lignes » ; le lot non revu fait 110 lignes, deux commits
    expect(ligneRun).toBe('revue conseillée : opus — 110 lignes (seuil 100) (2 commits non revus)');
    const conseil = lotReviewAdvice(planLoader(repo)(), repo, 'L1')!;
    expect(ligneRun).toBe(reviewAdviceLine(conseil));
    const row = tourRow(repo, '2026-11-30');
    expect(tourReviewLines([row])).toEqual([`revue en attente · ${row.project}:L1 (2 commits) · revue conseillée : opus — 110 lignes (seuil 100)`]);
  });
});
