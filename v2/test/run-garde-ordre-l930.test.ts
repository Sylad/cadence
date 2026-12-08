import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import type { Suivant } from '../src/run/creneau.js';
import { commite, depot, fauxClaude } from './run-outils.js';

// L930 : garde de l'ordre priority:. Vécu 27-11 : le lead a lancé maritime UXW-46 alors que codex et blue-fleet, plus haut dans priority:, avaient des lots
// tirables dans des dépôts libres. Un run neuf lit `cadence suivant` ; un lot rendu dans un projet placé plus haut refuse le lancement, sauf --hors-ordre.
// Mesure : aucun run lancé hors ordre sans --hors-ordre.
const avec = (repo: string, next: { project: string; lot: string; dir: string } | null, order: { project: string; dir: string }[]): Suivant =>
  () => ({ code: next ? 0 : 1, sortie: JSON.stringify({ next: next && { ...next, title: 'Titre', kind: 'neuf' }, order, slots: { free: 1, cap: 3 } }) });

async function lancer(repo: string, suivant: Suivant, extra: string[] = [], env: Record<string, string> = {}) {
  const out: string[] = [], err: string[] = [];
  const code = await cmdRun(['Crée fait.txt', '--lot', 'L1', ...extra], { cwd: repo, env, out: (x) => out.push(x), err: (x) => err.push(x), now: () => new Date() },
    fauxClaude([commite('fait.txt')]), suivant);
  return { code, out, err };
}

/** Un dépôt `projet` sous un dossier de lead dont priority: met `codex` devant ; rend le dépôt et l'ordre que cadence suivant rendrait. */
function lead() {
  const repo = depot(), parent = dirname(repo);
  writeFileSync(join(parent, 'cadence.yaml'), 'priority:\n  - codex\n  - projet\n  - fonds\n');
  const order = [{ project: 'codex', dir: join(parent, 'codex') }, { project: 'projet', dir: repo }, { project: 'fonds', dir: join(parent, 'fonds') }];
  return { repo, parent, order };
}

const etats = (parent: string) => (existsSync(join(parent, '.cadence-run')) ? readdirSync(join(parent, '.cadence-run')).filter((f) => f.endsWith('.json')) : []);

describe('garde de l\'ordre priority: au lancement de cadence run (L930)', () => {
  it('un projet placé plus haut a le prochain lot tirable : ⚠, code 1, prochain dans l\'ordre nommé, rien créé', async () => {
    const { repo, parent, order } = lead();
    const r = await lancer(repo, avec(repo, { project: 'codex', lot: 'L109', dir: order[0].dir }, order));
    expect(r.code).toBe(1);
    const err = r.err.join('\n').split('\n');
    expect(err[0]).toBe('⚠ hors ordre : codex est avant projet dans priority: et a un lot tirable dans un dépôt libre — prochain dans l\'ordre : codex:L109 « Titre »');
    expect(err[1]).toContain('--hors-ordre');
    expect(err[1]).toContain(`cd ${order[0].dir} && cadence run --lot L109`);
    expect(etats(parent)).toEqual([]); // ni état, ni worktree : la session n'a pas été lancée
  });

  it('--hors-ordre : le run part, la sortie dit qu\'il est hors ordre', async () => {
    const { repo, parent, order } = lead();
    const r = await lancer(repo, avec(repo, { project: 'codex', lot: 'L109', dir: order[0].dir }, order), ['--hors-ordre']);
    expect(r.code).toBe(0);
    expect(r.out[0]).toMatch(/^⚠ hors ordre : codex est avant projet .* ; lancé quand même \(--hors-ordre\)$/);
    expect(etats(parent)).toHaveLength(1);
  });

  it('le prochain lot est dans ce projet, ou dans un projet placé plus bas : le run part sans ligne de garde', async () => {
    for (const next of [(o: ReturnType<typeof lead>) => ({ project: 'projet', lot: 'L2', dir: o.repo }), (o: ReturnType<typeof lead>) => ({ project: 'fonds', lot: 'L11', dir: o.order[2].dir })]) {
      const l = lead();
      const r = await lancer(l.repo, avec(l.repo, next(l), l.order));
      expect(r.code).toBe(0);
      expect([...r.out, ...r.err].filter((x) => x.includes('hors ordre') || x.includes('L930'))).toEqual([]);
    }
  });

  it('rien à tirer, ou cadence suivant en erreur : le run part ; l\'erreur est dite', async () => {
    const l = lead();
    expect((await lancer(l.repo, avec(l.repo, null, l.order))).code).toBe(0);
    const m = lead();
    const r = await lancer(m.repo, () => ({ code: 2, sortie: 'boum' }));
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe(`garde de l'ordre (L930) non vérifiée : cadence suivant illisible (boum) — à lire : cadence suivant ${m.parent}`);
  });

  it('sans priority: au dossier parent, ou lancé par le moteur (CADENCE_RUN_ORDRE) : cadence suivant n\'est pas lu au lancement', async () => {
    const appels: string[] = [];
    const compte: Suivant = (p) => { appels.push(p); return { code: 1, sortie: JSON.stringify({ next: null, reason: 'rien' }) }; };
    const sans = depot();
    writeFileSync(join(dirname(sans), 'cadence.yaml'), 'lead:\n  chain: off\n');
    expect((await lancer(sans, compte)).code).toBe(0);
    const moteur = lead();
    writeFileSync(join(moteur.parent, 'cadence.yaml'), 'priority: [codex, projet]\nlead:\n  chain: off\n');
    expect((await lancer(moteur.repo, compte, [], { CADENCE_RUN_ORDRE: 'moteur' })).code).toBe(0);
    expect(appels).toEqual([]);
  });
});
