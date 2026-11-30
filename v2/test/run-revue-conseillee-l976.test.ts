// L976 (D-52) : à la fin d'un run intégré, cadence run imprime la revue conseillée (scripts/revue-conseillee.mjs) : sonnet pour un petit lot sans écran,
// opus sinon. Mesurée sur les commits que le run a intégrés seulement (pas le commit « démarré » du plan, pas les commits déjà sur la cible).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { depot, fauxClaude, git, io } from './run-outils.js';

const plan = (champs: string) => `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Bouton\n    status: todo\n${champs}`;
const lignes = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n') + '\n';
function avec(repo: string, fichiers: Record<string, string>): string {
  for (const [f, t] of Object.entries(fichiers)) { mkdirSync(join(repo, f, '..'), { recursive: true }); writeFileSync(join(repo, f), t); }
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
  return repo;
}
const travail = (fichiers: Record<string, string>) => (cwd: string) => {
  writeFileSync(join(cwd, 'fait.txt'), 'ok');
  for (const [f, t] of Object.entries(fichiers)) { mkdirSync(join(cwd, f, '..'), { recursive: true }); writeFileSync(join(cwd, f), t); }
  git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'feat(L1): bouton');
};
function lancer(repo: string, fichiers: Record<string, string>) {
  const o = io();
  const e = executerRun({ repo, demande: 'Rends le bouton plus clair', lot: 'L1', exec: fauxClaude([travail(fichiers)], []), out: o.out, attendre: null });
  return { e, journal: o.l.join('\n'), etat: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat };
}

describe('L976 : la fin de cadence run dit la revue conseillée', () => {
  it('petit lot sans écran : « revue conseillée : sonnet — n lignes, pas d écran », dans le journal et le détail de l état', () => {
    const r = lancer(avec(depot(), { '.cadence/raf.yaml': plan('') }), { 'src/a.ts': lignes(41) });
    expect(r.e.etat).toBe('integre');
    // 41 lignes + fait.txt (1) ; le plan touché par le commit « démarré » n'est ni dans le compte, ni dans les commits du run
    expect(r.journal).toContain('revue conseillée : sonnet — 42 lignes, pas d\'écran');
    expect(r.etat.detail).toContain('revue conseillée : sonnet — 42 lignes, pas d\'écran'); // au détail de l'état integre, lu par le lead
  });

  it('lot visible : opus, quelle que soit la taille', () => {
    const r = lancer(avec(depot(), { '.cadence/raf.yaml': plan('    visible: true\n') }), { 'src/a.ts': 'x\n' });
    expect(r.journal).toContain('revue conseillée : opus — lot visible');
  });

  it('100 lignes et plus : opus ; un chemin de review.fullPaths : opus', () => {
    const r = lancer(avec(depot(), { '.cadence/raf.yaml': plan('') }), { 'src/a.ts': lignes(99) });
    expect(r.journal).toContain('revue conseillée : opus — 100 lignes (seuil 100)');
    const yaml = 'orchestrate:\n  test: test -f fait.txt\nreview:\n  fullPaths: [moteur/]\n';
    const s = lancer(avec(depot(), { '.cadence/raf.yaml': plan(''), 'cadence.yaml': yaml }), { 'moteur/a.ts': 'x\n' });
    expect(s.journal).toContain('revue conseillée : opus — touche moteur/a.ts (review.fullPaths)');
  });

  it('un run non intégré n imprime pas de conseil', () => {
    const o = io();
    const e = executerRun({ repo: avec(depot(), { '.cadence/raf.yaml': plan('') }), demande: 'rien', lot: 'L1', exec: fauxClaude([() => {}], []), out: o.out, attendre: null });
    expect(e.etat).toBe('sans-commit');
    expect(o.l.join('\n')).not.toContain('revue conseillée');
  });
});
