// L1234, note du plan du 18-12 (commentaire du pro sur #91, vécu L284) : un `cadence run --fond` rendu au plafond de coût du lot dès son lancement
// répondait « lancé en arrière-plan », code 0 ; le refus n'allait qu'au journal du run détaché (58 min de place vide). Le lanceur le lit avant de se
// détacher : le refus s'écrit au terminal, code non nul, et rien n'est détaché.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { rendreAuPlafond as auPlafond } from '../../scripts/depart-run.mjs';
import { DEPART, executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const rendreAuPlafond = (a: Parameters<typeof auPlafond>[0]) => auPlafond(a, DEPART);
const NC = (jour: string, commit: string) => ({ date: jour, verdict: 'non conforme : test manquant', commit });
/** Un dépôt au plafond `plafond` $, et deux runs intégrés du lot L1 (0,10 $ chacun) qui ont vu chacun une revue non conforme : le 3e escalade vers Fable. */
function lotEscalade(plafond: string): string {
  const repo = depot();
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nrun:\n  escalationCostCap: ${plafond}\n`);
  git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plafond');
  const raf = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(raf, "if (process.argv[2] === 'list') console.log(JSON.stringify([{ id: 'L1', status: 'doing' }]));\n");
  for (const [i, f] of ['fait.txt', 'b.txt'].entries()) {
    const e = executerRun({ id: `2026113008000${i}-1`, repo, demande: 'x', lot: 'L1', raf, exec: fauxClaude([commite(f)]), out: () => {} });
    expect(e.etat).toBe('integre');
    writeFileSync(e.fichier, JSON.stringify({ ...JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, revue: NC(`2026-11-1${i}`, `c${i}`) }));
  }
  return repo;
}
const ioTest = (cwd: string) => { const l: string[] = [], err: string[] = []; return { l, err, io: { cwd, env: {}, out: (x: string) => l.push(x), err: (x: string) => err.push(x), now: () => new Date() } }; };
const journaux = (repo: string) => readdirSync(join(dirname(repo), '.cadence-run')).filter((f) => f.startsWith('fond-'));

describe('L1234 : cadence run --fond refusé au plafond de coût du lot', () => {
  it('au plafond : le refus est écrit au terminal, code 1, jamais « lancé en arrière-plan » ; aucun journal, aucune session, l\'état plafond-cout est noté', async () => {
    const repo = lotEscalade('0.15'), t = ioTest(repo), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    expect(await cmdRun(['x', '--lot', 'L1', '--fond'], t.io, fauxClaude([], appels))).toBe(1);
    const dit = [...t.l, ...t.err].join('\n');
    expect(dit).not.toContain('arrière-plan');
    expect(dit).toContain('plafond de coût du lot L1 atteint (L971) : 0.20 $ cumulés sur 2 runs ≥ 0.15 $ (run.escalationCostCap) : escalade vers Fable refusée');
    expect(journaux(repo)).toEqual([]); // rien n'est détaché
    expect(appels).toHaveLength(0);
    const rendu = etats(repo).filter((e) => e.etat === 'plafond-cout');
    expect(rendu).toHaveLength(1);
    expect(dit).toContain(`cadence run ${rendu[0].id} : plafond-cout · 0 s · 0.00 $`);
    expect(rendu[0]).toMatchObject({ cout_usd: 0, plafond: { cumul_usd: 0.2, plafond_usd: 0.15, au_lancement: true } });
    expect(existsSync(rendu[0].worktree)).toBe(false);
  });

  it('L1276 : --fond dit au terminal le mot de la demande sans document joint et son --piece, pas au seul journal', async () => {
    const repo = lotEscalade('0.15'), t = ioTest(repo);
    writeFileSync(join(repo, 'cadence.yaml'), `${readFileSync(join(repo, 'cadence.yaml'), 'utf8')}references:\n  run:\n    - { mots: [worktree], docs: [carte.md] }\n`);
    writeFileSync(join(repo, 'carte.md'), '# carte\n');
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), 'version: 1\nproject: x\nprefix: L\nlots:\n  - { id: L1, title: Un bouton, status: doing }\n');
    await cmdRun(['projet et worktree homonyme', '--lot', 'L1', '--fond'], t.io, fauxClaude([], []));
    expect(t.l.join('\n')).toContain('cadence run : mot de la demande absent du lot, document non joint (pour le joindre, relancer avec) : « worktree » → --piece carte.md');
    expect(journaux(repo)).toEqual([]);
  });

  it('sous le plafond : rendreAuPlafond ne rend rien, n\'écrit ni état ni ligne (le lanceur se détache comme avant)', () => {
    const repo = lotEscalade('0.25'), l: string[] = [], avant = etats(repo).length;
    expect(rendreAuPlafond({ repo, demande: 'x', lot: 'L1', out: (x) => l.push(x) })).toBeNull();
    expect(l).toEqual([]);
    expect(etats(repo)).toHaveLength(avant);
  });

  it('au plafond, le modèle choisi (--modele opus) n\'est pas rendu : le run part, sans escalade (L971), donc rien n\'est refusé avant de se détacher', () => {
    const repo = lotEscalade('0.15'), l: string[] = [];
    expect(rendreAuPlafond({ repo, demande: 'x', lot: 'L1', modele: 'opus', modeleRaison: '--modele', out: (x) => l.push(x) })).toBeNull();
    expect(rendreAuPlafond({ repo, demande: 'x', lot: 'L1', out: (x) => l.push(x) })?.etat).toBe('plafond-cout'); // le même lot, modèle par défaut : rendu
  });

  it('sans lot : rien ne se compte, rien n\'est rendu', () => {
    expect(rendreAuPlafond({ repo: lotEscalade('0.15'), demande: 'x', out: () => {} })).toBeNull();
  });
});
