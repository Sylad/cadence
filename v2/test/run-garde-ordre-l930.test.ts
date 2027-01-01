import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { suivantCadence, type Suivant } from '../src/run/creneau.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';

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

  // L1121, vécu 09-12 18 h 37 : run alfred L4/t1 refusé sur Big-Blue au profit de cadence:L922, que `moteur.affinite` n'y laisse pas lancer
  describe('un lot que cette machine ne peut pas lancer (reserve, L1121)', () => {
    type N = { project: string; lot: string; dir: string; reserve?: string[] };
    /** `cadence suivant` (le premier lot) et `cadence suivant --tous` (la liste), comme le vrai les rend ; `appels` : ce qui a été lu. */
    const liste = (lots: N[], order: object[], appels: boolean[] = []): Suivant => (_p, tous = false) => {
      appels.push(tous);
      const l = lots.map((n) => ({ ...n, title: 'Titre', kind: 'neuf' }));
      return { code: l.length ? 0 : 1, sortie: JSON.stringify(tous ? { version: 1, lots: l, order } : { next: l[0] ?? null, order }) };
    };

    it('le premier lot est réservé à une autre machine, le suivant est dans ce projet : le run part, la sortie dit le lot passé', async () => {
      const { repo, order } = lead();
      const r = await lancer(repo, liste([{ project: 'codex', lot: 'L922', dir: order[0].dir, reserve: ['dark'] }, { project: 'projet', lot: 'L4', dir: repo }], order));
      expect([r.code, r.err]).toEqual([0, []]);
      expect(r.out[0]).toBe('ordre (L930) : codex:L922 passé, à lancer sur dark seulement (moteur.affinite)');
    });

    it('un autre lot, lançable ici, d\'un projet placé plus haut : refusé, et c\'est lui qui est nommé', async () => {
      const { repo, parent } = lead();
      const order = [{ project: 'cadence', dir: join(parent, 'cadence') }, { project: 'codex', dir: join(parent, 'codex') }, { project: 'projet', dir: repo }];
      const r = await lancer(repo, liste([{ project: 'cadence', lot: 'L922', dir: order[0].dir, reserve: ['dark'] }, { project: 'codex', lot: 'L109', dir: order[1].dir }], order));
      expect(r.code).toBe(1);
      expect(r.err.join('\n')).toContain('prochain dans l\'ordre : codex:L109 « Titre »');
      expect(r.err.join('\n')).not.toContain('L922');
    });

    it('avec le vrai cadence suivant (paquet construit depuis src) : réservé par moteur.affinite, le run part ; ouvert à cette machine, il est refusé', async () => {
      const bin = join(process.env.CADENCE_TEST_PACKAGE!, 'bin', 'cadence.js');
      const vrai: Suivant = (p, tous) => suivantCadence(p, bin, 60_000, tous);
      const { repo, parent } = lead(), codex = join(parent, 'codex');
      mkdirSync(join(codex, '.cadence'), { recursive: true });
      git(parent, 'init', '-q', '-b', 'main', codex);
      writeFileSync(join(codex, '.cadence', 'raf.yaml'), 'version: 1\nproject: codex\nprefix: L\nsince: 2026-12-01\nlots:\n  - id: L922\n    title: Titre\n    status: todo\n    created: 2026-12-01\n');
      mkdirSync(join(repo, '.cadence'));
      writeFileSync(join(repo, '.cadence', 'raf.yaml'), 'version: 1\nproject: projet\nprefix: L\nsince: 2026-12-01\nlots:\n  - id: L4\n    title: Titre\n    status: todo\n    created: 2026-12-01\n');
      git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
      const yaml = (machines: string) => writeFileSync(join(parent, 'cadence.yaml'), `priority: [codex, projet]
lead: { chain: off }
moteur:
  affinite: { codex: ${machines} }
  machines:
    - { id: big-blue, lancer: 'true', etat: registre }
    - { id: dark, lancer: 'true', etat: 'echo []' }
`);
      yaml('[dark, big-blue]');
      const refuse = await lancer(repo, vrai);
      expect(refuse.code).toBe(1);
      expect(refuse.err.join('\n')).toContain('prochain dans l\'ordre : codex:L922');
      yaml('[dark]');
      const part = await lancer(repo, vrai);
      expect(part.err).toEqual([]);
      expect(part.out[0]).toBe('ordre (L930) : codex:L922 passé, à lancer sur dark seulement (moteur.affinite)');
    });

    it('tous les lots sont réservés ailleurs : le run part', async () => {
      const { repo, order } = lead();
      expect((await lancer(repo, liste([{ project: 'codex', lot: 'L922', dir: order[0].dir, reserve: ['dark'] }], order))).code).toBe(0);
    });

    it('la liste n\'est lue que si le premier lot est réservé ; illisible, la garde se dit non vérifiée', async () => {
      const a = lead(), appels: boolean[] = [];
      expect((await lancer(a.repo, liste([{ project: 'codex', lot: 'L109', dir: a.order[0].dir }], a.order, appels))).code).toBe(1);
      expect(appels).toEqual([false]);
      const b = lead(), un = liste([{ project: 'codex', lot: 'L922', dir: b.order[0].dir, reserve: ['dark'] }], b.order);
      const r = await lancer(b.repo, (p, tous) => (tous ? { code: 2, sortie: 'boum' } : un(p)));
      expect(r.code).toBe(0);
      expect(r.out[0]).toBe(`garde de l'ordre (L930) non vérifiée : cadence suivant illisible (boum) — à lire : cadence suivant --tous ${b.parent}`);
    });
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
