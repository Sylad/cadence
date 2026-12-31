// L1291 (arbitrage de L1276) : tous les lecteurs du plan d'un run lisent l'arbre principal. `raf add` écrit le plan sans le commiter : le worktree du run,
// ouvert sur HEAD, ne porte pas le lot. Le lot visible (entrée Nouveautés), l'étape maquette et les fiches le lisaient là, donc ne voyaient rien, quand les mots
// de references.run (L1276) le trouvaient. Source des données : l'entrée L1291 de .cadence/raf.yaml de ce dépôt, telle que `raf add` l'a écrite le 30-12
// (sa note, recopiée ici : le plan vivant évolue), avec les champs d'un lot à écran.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { executerRun, type Etat } from '../src/run/run.js';
import { depot, fauxClaude, git, io } from './run-outils.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
const prompt = (a: Appel) => a.args[a.args.indexOf('-p') + 1];
const TETE = 'version: 1\nproject: cadence\nprefix: L\nlots:\n  - id: L1276\n    title: "references.run : les mots se cherchent dans le lot"\n    status: done\n';
const lot = (champs: string) => `  - id: L1291\n    title: "les autres lecteurs du plan du run (lot visible, étape maquette, fiches, relecture du brief) lisent encore le plan commité du worktree"\n    status: todo\n    estimate: 1\n    created: 2026-12-30\n${champs}`;
const PLAN = '.cadence/raf.yaml';
const poser = (repo: string, f: string, texte: string) => { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), texte); };

/** Un dépôt dont le plan commité est `commite`, et le plan de l'arbre principal `vivant`, sans commit (null : retiré du disque). */
function projet(commite: string, vivant: string | null, fichiers: Record<string, string> = {}, plan = PLAN): string {
  const repo = depot();
  for (const [f, t] of Object.entries({ ...fichiers, [plan]: commite })) poser(repo, f, t);
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
  if (vivant === null) rmSync(join(repo, plan)); else poser(repo, plan, vivant);
  return repo;
}
const code = (cwd: string) => { writeFileSync(join(cwd, 'fait.txt'), 'ok'); git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'feat(L1291): fait'); };
function lancer(repo: string, o: { sansMaquette?: boolean; lot?: string } = {}) {
  const appels: Appel[] = [], j = io();
  const e = executerRun({ repo, demande: 'Montre le bilan du jour', lot: 'L1291', exec: fauxClaude([code], appels), out: j.out, attendre: null, ...o });
  const p = prompt(appels[0]);
  return { e: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, nouveautes: p.includes('Entrée Nouveautés (obligatoire)'), maquette: p.includes("Maquette d'abord (obligatoire)"),
    fiches: p.includes('`cadence spec check <fiche.yaml>`') };
}

describe('L1291 — un lot ajouté au plan sans commit est vu par tous les lecteurs du plan du run', () => {
  it('lot visible : l\'entrée Nouveautés est demandée, l\'état le dit', () => {
    const r = lancer(projet(TETE, TETE + lot('    visible: true\n')));
    expect(r).toMatchObject({ nouveautes: true, maquette: false, fiches: false });
    expect(r.e).toMatchObject({ lot_visible: true, nouveautes: { entrees: [], manquante: true } });
  });

  it('screen: page : la maquette d\'abord, le run attend l\'humain, sans fiche ; avec --sans-maquette, la spec', () => {
    const plan = TETE + lot('    visible: true\n    screen: page\n'), r = lancer(projet(TETE, plan));
    expect(r).toMatchObject({ nouveautes: true, maquette: true, fiches: false });
    expect(r.e.etat).toBe('attente');
    const sans = lancer(projet(TETE, plan), { sansMaquette: true });
    expect(sans).toMatchObject({ nouveautes: true, maquette: false, fiches: true });
  });

  it('spec: true, sur le lot ou sa sous-tâche, au plan nommé par cadence.yaml : cadence spec check est nommée et permise', () => {
    expect(lancer(projet(TETE, TETE + lot('    spec: true\n')))).toMatchObject({ fiches: true, nouveautes: false, e: { spec_check: true } });
    const tache = TETE + lot('    tasks:\n      - { id: t1, title: la fiche, status: todo, spec: true }\n'), nomme = { 'cadence.yaml': 'plan: docs/plan/raf.yaml\n' };
    expect(lancer(projet(TETE, tache, nomme, 'docs/plan/raf.yaml'), { lot: 'L1291/t1' })).toMatchObject({ fiches: true, e: { spec_check: true } });
  });

  it('dans l\'autre sens : le champ commité que l\'arbre principal ne porte plus ne compte plus', () => {
    const commite = TETE + lot('    visible: true\n    screen: page\n    spec: true\n');
    for (const vivant of [TETE + lot(''), TETE, null]) {
      const r = lancer(projet(commite, vivant));
      expect(r).toMatchObject({ nouveautes: false, maquette: false, fiches: false });
      expect(r.e.lot_visible).toBeUndefined();
    }
  });

  it('les fiches elles-mêmes se comptent dans le worktree : une fiche non commitée n\'y est pas, la session ne la lirait pas', () => {
    const plan = TETE + lot(''), fiche = 'docs/specs/bilan/fiche.yaml', repo = projet(plan, plan);
    poser(repo, fiche, 'ecran: bilan\n');
    expect(lancer(repo).fiches).toBe(false);
    expect(lancer(projet(plan, plan, { [fiche]: 'ecran: bilan\n' })).fiches).toBe(true);
  });

  it('--relire lit déjà l\'arbre principal : le relecteur reçoit le titre du lot non commité', async () => {
    const appels: Appel[] = [], err: string[] = [];
    await cmdRun(['--relire', 'Montre le bilan du jour', '--lot', 'L1291'], { cwd: projet(TETE, TETE + lot('')), env: {}, now: () => new Date(), out: () => {}, err: (l) => err.push(l) }, fauxClaude([() => {}], appels));
    expect(prompt(appels[0])?.replace(/\s+/g, ' '), err.join('\n')).toContain('les autres lecteurs du plan du run (lot visible, étape maquette, fiches, relecture du brief)');
  });
});
