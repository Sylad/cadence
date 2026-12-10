// L1016 (revue 5cb96bf0, majeur) : le lead ajoute le piège « Pitfall: » de la revue à .cadence/connaissances.md et le commite avec le plan, après
// `raf done` (« plan: Lx terminé »). Ce commit cite le lot : s'il comptait comme travail du lot, l'audit dirait « Lx est terminé avec 1 commit(s)
// postérieur(s) à sa revue de code » alors que le hook pre-push (isPlanSideOnly, `.cadence/**`) le laisse passer. isPlanOnly le range dans le plan.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { isPlanOnly } from '../src/plan/audit.js';
import { planLoader } from '../src/plan/plan-config.js';
import { gitRepo } from './helpers.js';

function rafOn(today: string, dir: string, ...argv: string[]) {
  const out: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: today }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => new Date(`${today}T09:30:00`) });
  return { code, out: out.join('\n') };
}

/** Écrit chaque fichier et commite tout l'arbre sous `message` ; rend le sha. */
function change(dir: string, files: Record<string, string>, message: string, date: string) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', message], { cwd: dir, stdio: 'ignore', env });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

/** Un lot L1 relu conforme puis terminé, sous la porte de revue. */
function lotTermine() {
  const dir = gitRepo();
  rafOn('2026-09-28', dir, 'init', '--project', 'demo', '--no-hook');
  rafOn('2026-09-28', dir, 'add', 'Un');
  change(dir, { 'README.md': 'demo\n' }, 'chore: init', '2026-09-27T10:00:00');
  rafOn('2026-09-28', dir, 'review', 'enable');
  rafOn('2026-09-28', dir, 'start', 'L1');
  change(dir, { 'src/un.ts': 'export const un = 1;\n' }, 'feat(L1): travail', '2026-09-28T10:00:00');
  expect(rafOn('2026-09-28', dir, 'review', 'L1', 'conforme').code).toBe(0);
  expect(rafOn('2026-09-29', dir, 'done', 'L1').code).toBe(0);
  return dir;
}

const PIEGE = '# Connaissances du projet\n\n- Les tests du front veulent TZ=UTC.\n';
const planOnly = (dir: string, sha: string) => isPlanOnly(sha, planLoader(dir)(), dir);
const posterieurARevue = (dir: string) => rafOn('2026-09-30', dir, 'check').out.includes('L1 est terminé avec');

describe('L1016 — le piège commité avec le plan n\'est pas du travail du lot', () => {
  it('plan + .cadence/connaissances.md après raf done : commit de plan, ni « postérieur à sa revue » ni commit du lot', () => {
    const dir = lotTermine();
    const sha = change(dir, { '.cadence/connaissances.md': PIEGE }, 'plan: L1 terminé', '2026-09-29T11:00:00');
    expect(planOnly(dir, sha)).toBe(true);
    expect(posterieurARevue(dir)).toBe(false);
    expect(rafOn('2026-09-30', dir, 'commits', 'L1').out).not.toContain('plan: L1 terminé');
  });

  it('le fichier de connaissances avec du code : travail du lot, l\'audit demande une nouvelle revue', () => {
    const dir = lotTermine();
    const sha = change(dir, { '.cadence/connaissances.md': PIEGE, 'src/deux.ts': 'export const deux = 2;\n' }, 'plan: L1 terminé', '2026-09-29T11:00:00');
    expect(planOnly(dir, sha)).toBe(false);
    expect(posterieurARevue(dir)).toBe(true);
  });

  it('un fichier voisin de .cadence/ n\'est pas pris pour celui des connaissances', () => {
    for (const voisin of ['.cadence/connaissances.md.bak', '.cadence/autre/connaissances.md']) {
      const dir = lotTermine();
      expect(planOnly(dir, change(dir, { [voisin]: PIEGE }, 'plan: L1 terminé', '2026-09-29T11:00:00'))).toBe(false);
    }
  });
});
