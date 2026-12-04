// L1059 : second relecteur externe optionnel. Une commande déclarée sous review.second de cadence.yaml relit, en parallèle de la revue et sur le même
// brief, les lots visibles et la 1re passe des lots à logique d'états ; jamais au-delà de la 2e passe, jamais sur un lot de doc ou de plan seul ;
// au plus `cap` relectures par fenêtre glissante, au-delà la revue seule suffit et la sortie le dit. Clé absente : aucun appel, rien ne change.
// Critères tirés de la fiche du lot (raf show L1059) : chaque test compte les appels réels d'une commande factice, pas une décision interne.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { validateConfig } from '../src/config/config-set.js';
import { lireRevue } from '../scripts/revue-conseillee.mjs';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' });
const PLAN = (champs = '') => `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: T\n    status: doing\n${champs}`;
/** La commande factice : elle ajoute son entrée standard (le brief) au journal d'appels du dossier de test et écrit un rapport. */
const COMMANDE = 'cat >> "$APPELS"; echo "--- $CADENCE_RELECTURE_LOT" >> "$APPELS"; echo "rapport du second relecteur"';

/** Un dépôt avec plan, cadence.yaml et un commit du lot L1 sur `fichiers` ; le brief de la revue écrit hors du dépôt. */
function depot(o: { yaml?: string; plan?: string; fichiers?: Record<string, string> } = {}) {
  const d = gitRepo();
  mkdirSync(join(d, '.cadence'));
  writeFileSync(join(d, '.cadence/raf.yaml'), o.plan ?? PLAN());
  writeFileSync(join(d, 'cadence.yaml'), o.yaml ?? `review:\n  second:\n    command: '${COMMANDE}'\n    statePaths: [src/etats/]\n`);
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'init');
  for (const [f, t] of Object.entries(o.fichiers ?? { 'src/a.ts': 'x\n' })) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), t); }
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'feat(L1): travail');
  const hors = tempDir();
  const brief = join(hors, 'brief-L1.md');
  writeFileSync(brief, 'BRIEF DE LA REVUE DE L1\n');
  return { d, hors, brief, home: join(hors, 'home'), appels: join(hors, 'appels.txt') };
}

function relecture(r: ReturnType<typeof depot>, extra: string[] = [], now = new Date('2026-12-04T10:00:00Z')) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(['relecture', 'L1', '--brief', r.brief, ...extra], {
    cwd: r.d, env: { ...process.env, RAF_TODAY: '2026-12-04', CADENCE_HOME: r.home, APPELS: r.appels }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now,
  }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const appels = (r: ReturnType<typeof depot>) => (existsSync(r.appels) ? readFileSync(r.appels, 'utf8').split('\n').filter((l) => l.startsWith('--- ')).length : 0);

describe('L1059 : second relecteur externe optionnel', () => {
  it('clé review.second absente : aucun appel, la sortie le dit, rien n\'est écrit', () => {
    const r = depot({ yaml: 'docs: {}\n', plan: PLAN('    visible: true\n') });
    const s = relecture(r);
    expect(s.code).toBe(0);
    expect(appels(r)).toBe(0);
    expect(s.out).toContain('second relecteur : non lancé — aucun second relecteur déclaré (review.second absent de cadence.yaml)');
    expect(existsSync(r.home)).toBe(false);
  });

  it('lot visible, 1re passe : appel avec le brief de la revue sur l\'entrée standard, rapport séparé', () => {
    const r = depot({ plan: PLAN('    visible: true\n') });
    const s = relecture(r);
    expect(s.code).toBe(0);
    expect(appels(r)).toBe(1);
    expect(readFileSync(r.appels, 'utf8')).toBe('BRIEF DE LA REVUE DE L1\n--- L1\n');
    const rapport = join(r.hors, 'brief-L1.second-relecteur.md');
    expect(readFileSync(rapport, 'utf8')).toBe('rapport du second relecteur\n');
    expect(s.out).toContain('second relecteur : lancé — lot visible, passe 1 (1/8 en 5 h)');
    expect(s.out).toContain(`second relecteur : rapport dans ${rapport}`);
  });

  it('lot de doc seul, ou de plan seul : aucun appel, la raison est dite', () => {
    const doc = depot({ plan: PLAN('    visible: true\n'), fichiers: { 'docs/guide.md': 'x\n', 'README.md': 'y\n', 'changelog.d/L1.md': '### Added\n' } });
    expect(relecture(doc).out).toContain('non lancé — lot de doc seul');
    expect(appels(doc)).toBe(0);
    const plan = depot({ plan: PLAN('    visible: true\n'), fichiers: { '.cadence/demandes/D-1.json': '{}\n' } });
    expect(relecture(plan).out).toContain('non lancé — lot de plan seul');
    expect(appels(plan)).toBe(0);
  });

  it('3e passe : aucun appel, même sur un lot visible (--passe, ou compté au journal des passes du lot)', () => {
    const r = depot({ plan: PLAN('    visible: true\n') });
    expect(relecture(r, ['--passe', '3']).out).toContain('non lancé — passe 3 : jamais au-delà de la 2e passe');
    expect(appels(r)).toBe(0);
    const c = depot({ plan: PLAN('    visible: true\n') });
    relecture(c); relecture(c);
    expect(appels(c)).toBe(2);
    expect(relecture(c).out).toContain('non lancé — passe 3');
    expect(appels(c)).toBe(2);
  });

  it('lot à logique d\'états (statePaths) : relu à la 1re passe seulement ; un lot ni visible ni à états n\'est pas relu', () => {
    const e = depot({ fichiers: { 'src/etats/machine.ts': 'x\n' } });
    expect(relecture(e).out).toContain('lancé — lot à logique d\'états');
    expect(relecture(e).out).toContain('non lancé — lot à logique d\'états non visible, passe 2');
    expect(appels(e)).toBe(1);
    const n = depot();
    expect(relecture(n).out).toContain('non lancé — lot ni visible ni à logique d\'états');
    expect(appels(n)).toBe(0);
  });

  it('plafond atteint dans la fenêtre glissante : aucun appel et la sortie le dit ; hors fenêtre, il relance', () => {
    const r = depot({ plan: PLAN('    visible: true\n'), yaml: `review:\n  second:\n    command: '${COMMANDE}'\n    cap: 2\n    windowHours: 5\n` });
    const t = (h: number) => new Date(Date.parse('2026-12-04T10:00:00Z') + h * 3_600_000);
    relecture(r, ['--passe', '1'], t(0)); relecture(r, ['--passe', '1'], t(1));
    expect(appels(r)).toBe(2);
    const s = relecture(r, ['--passe', '1'], t(2));
    expect(s.code).toBe(0);
    expect(s.out).toContain('second relecteur : non lancé — plafond atteint (2 relectures sur 2 en 5 h) : la revue seule suffit');
    expect(appels(r)).toBe(2);
    // 5 h après la première, elle sort de la fenêtre : une place se libère
    expect(relecture(r, ['--passe', '1'], t(5.5)).out).toContain('lancé — lot visible, passe 1 (2/2 en 5 h)');
    expect(appels(r)).toBe(3);
  });

  it('relecteur indisponible (code non nul, limite d\'usage) : code 0, le lot n\'est pas bloqué, l\'échec ne compte pas au plafond', () => {
    const r = depot({ plan: PLAN('    visible: true\n'), yaml: "review:\n  second:\n    command: 'echo limite atteinte >&2; exit 3'\n    cap: 1\n" });
    const s = relecture(r, ['--passe', '1']);
    expect(s.code).toBe(0);
    expect(s.out).toContain('second relecteur indisponible (code 3 : limite atteinte) : la revue seule suffit, le lot n\'est pas bloqué');
    expect(relecture(r, ['--passe', '1']).out).toContain('lancé — lot visible');
  });

  it('la clé se valide avec cadence.yaml : forme mal formée refusée, défauts 8 relectures en 5 h', () => {
    expect(lireRevue({ second: { command: 'x' } }, 'c.yaml').second).toEqual({ command: 'x', statePaths: [], cap: 8, windowHours: 5, timeoutMinutes: 30 });
    expect(lireRevue({}, 'c.yaml').second).toBeUndefined();
    expect(() => lireRevue({ second: {} }, 'c.yaml')).toThrow('review.second.command');
    expect(() => lireRevue({ second: { command: 'x', cap: 0 } }, 'c.yaml')).toThrow('review.second.cap');
    expect(() => lireRevue({ second: { command: 'x', outil: 'y' } }, 'c.yaml')).toThrow('review.second.outil inconnu');
    const d = tempDir();
    writeFileSync(join(d, 'cadence.yaml'), 'review:\n  second:\n    command: x\n    statePaths: [../hors]\n');
    expect(() => validateConfig(join(d, 'cadence.yaml'), d)).toThrow('review.second.statePaths');
  });
});
