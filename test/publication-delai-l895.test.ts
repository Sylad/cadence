import { describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { unpublished, unpublishedLine } from '../src/release/unpublished.js';
import { planLoader } from '../src/plan/plan-config.js';
import { commit, gitRepo, tempDir } from './helpers.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

/** Un lot natif écrit à la main : `finished` facultatif, titre libre (il peut citer une issue). */
const lot = (id: string, status: string, finished?: string, title = `Lot ${id}`) =>
  `  - id: ${id}\n    title: ${JSON.stringify(title)}\n    status: ${status}\n    estimate: 1\n${finished ? `    finished: ${finished}\n` : ''}`;

/**
 * Dépôt qui publie (package.json + tag v1.0.0 sur le premier commit) ; chaque lot de `worked` a un commit de travail après le tag,
 * daté du jour donné. Le CHANGELOG est écrit tel quel.
 */
function repo(lots: string, worked: Record<string, string>, changelog = '# Changelog\n\n## [Unreleased]\n'): string {
  const dir = gitRepo();
  mkdirSync(join(dir, '.cadence'));
  writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nsince: 2026-10-01\nlots:\n${lots}`);
  writeFileSync(join(dir, 'package.json'), '{"name":"demo","version":"1.0.0"}');
  writeFileSync(join(dir, 'CHANGELOG.md'), changelog);
  git(dir, 'add', '.');
  commit(dir, 'chore: plan', '2026-10-01T09:00:00');
  git(dir, 'tag', 'v1.0.0');
  for (const [id, day] of Object.entries(worked)) commit(dir, `feat(${id}): travail`, `${day}T10:00:00`);
  return dir;
}

async function tour(dir: string, today: string, env: NodeJS.ProcessEnv = {}, ...extra: string[]) {
  const out: string[] = [];
  const code = await run(['lead', 'tour', ...extra], {
    cwd: dir, env: { RAF_TODAY: today, CADENCE_HOME: tempDir(), PATH: '/usr/bin:/bin', ...env }, out: (l) => out.push(l), err: () => {},
    now: () => new Date(`${today}T09:00:00`),
  });
  return { code, out: out.join('\n') };
}

/** Un faux `gh` qui répond la liste d'issues donnée. */
function fakeGh(numbers: number[]): NodeJS.ProcessEnv {
  const bin = tempDir();
  const json = JSON.stringify(numbers.map((number) => ({ number, title: `Issue ${number}` })));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncat <<'EOF_JSON'\n${json}\nEOF_JSON\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { PATH: `${bin}:/usr/bin:/bin` };
}

const at = (dir: string, today: string) => unpublished(planLoader(dir)(), dir, today);

describe('L895 — âge des lots done non publiés au tour', () => {
  it('le plus ancien lot fini depuis plus de 3 jours : ⚠, son id, son âge et son jour de fin', async () => {
    const dir = repo(lot('L1', 'done', '2026-11-01') + lot('L2', 'done', '2026-11-04'), { L1: '2026-11-01', L2: '2026-11-04' });
    const { out } = await tour(dir, '2026-11-05');
    expect(out).toContain(' · ⚠ 2 lots done depuis le dernier tag v1.0.0 (L1, L2) — en service, non publiés, le plus ancien L1 fini il y a 4 j (2026-11-01) > 3 j : cadence release');
  });

  it('3 jours tout juste : la ligne compte les lots et dit l’âge, sans ⚠', async () => {
    const dir = repo(lot('L1', 'done', '2026-11-01'), { L1: '2026-11-01' });
    const { out } = await tour(dir, '2026-11-04');
    expect(out).toContain(' · 1 lot done depuis le dernier tag v1.0.0 (L1) — en service, non publié, le plus ancien L1 fini il y a 3 j (2026-11-01) : cadence release');
    expect(out).not.toMatch(/⚠ 1 lot done/);
  });

  it('fini le jour même : « fini aujourd’hui », sans ⚠', async () => {
    const dir = repo(lot('L1', 'done', '2026-11-04'), { L1: '2026-11-04' });
    expect((await tour(dir, '2026-11-04')).out).toContain('le plus ancien L1 fini aujourd\'hui (2026-11-04) :');
  });

  it('sans finished : le jour du dernier commit de travail du lot fait foi', () => {
    const dir = repo(lot('L1', 'done'), { L1: '2026-10-20' });
    commit(dir, 'fix(L1): reprise', '2026-10-25T10:00:00');
    expect(at(dir, '2026-11-01')).toMatchObject({ oldest: { lot: 'L1', since: '2026-10-25', days: 7 }, late: true });
  });

  it('le plus ancien se choisit sur le jour de fin, pas sur l’ordre du plan', () => {
    const dir = repo(lot('L1', 'done', '2026-11-03') + lot('L2', 'done', '2026-10-28'), { L1: '2026-11-03', L2: '2026-11-03' });
    expect(at(dir, '2026-11-03')?.oldest).toEqual({ lot: 'L2', since: '2026-10-28', days: 6 });
  });

  it('--json : unpublished porte oldest et late', async () => {
    const dir = repo(lot('L1', 'done', '2026-11-01'), { L1: '2026-11-01' });
    const rows = JSON.parse((await tour(dir, '2026-11-06', {}, '--json')).out);
    expect(rows[0].unpublished).toEqual({ tag: 'v1.0.0', lots: ['L1'], oldest: { lot: 'L1', since: '2026-11-01', days: 5 }, late: true });
  });
});

describe('L895 — âge médian fini → publié', () => {
  const changelog = [
    '# Changelog', '', '## [Unreleased]', '', '- pas encore (L9).', '',
    '## [1.0.2] - 2026-11-10', '', '- trois (L3), quatre (L4), finance L5 d’un autre projet.', '',
    '## [1.0.1] - 2026-11-02', '', '- deux (L2), et un rappel de L1.', '',
    '## [1.0.0] - 2026-08-01', '', '- un (L1), trop ancien pour la fenêtre.', '',
  ].join('\n');
  const lots = lot('L1', 'done', '2026-07-30') + lot('L2', 'done', '2026-10-31') + lot('L3', 'done', '2026-11-09')
    + lot('L4', 'done', '2026-11-03') + lot('L5', 'done', '2026-11-01') + lot('L8', 'done', '2026-11-10') + lot('L9', 'done', '2026-11-11');

  it('sur les lots publiés ces 30 jours, version la plus ancienne qui les cite ; [Unreleased] et projets frères exclus', () => {
    const dir = repo(lots, { L8: '2026-11-10' }, changelog);
    // L2 : 2 j, L3 : 1 j, L4 : 7 j → médiane 2 j sur 3 lots ; L1 publié en 1.0.0 (hors fenêtre), L5 cité pour un autre projet, L9 non publié
    expect(at(dir, '2026-11-12')?.median).toEqual({ days: 2, lots: 3 });
    expect(unpublishedLine(at(dir, '2026-11-12')!)).toContain(' · médiane fini → publié : 2 j (3 lots publiés en 30 j)');
  });

  it('un nombre pair de lots : la moyenne des deux du milieu, écrite avec une virgule', () => {
    const dir = repo(lots.replace('L5', 'L6'), { L8: '2026-11-10' }, changelog.replace('finance L5', 'L6'));
    // L6 fini le 01-11, publié le 10-11 : 9 j → âges 1, 2, 7, 9 → 4,5 j
    expect(at(dir, '2026-11-12')?.median).toEqual({ days: 4.5, lots: 4 });
    expect(unpublishedLine(at(dir, '2026-11-12')!)).toContain('médiane fini → publié : 4,5 j (4 lots');
  });

  it('aucune version datée dans la fenêtre : pas de médiane', () => {
    const dir = repo(lots, { L8: '2026-11-10' }, changelog);
    const u = at(dir, '2027-01-30')!;
    expect(u).not.toHaveProperty('median');
    expect(unpublishedLine(u)).not.toContain('médiane');
  });
});

describe('L895 — issues en attente de publication', () => {
  const RELEASED = '# Changelog\n\n## [Unreleased]\n\n## [1.0.1] - 2026-11-01\n\n- publié (L3).\n';

  it('les issues dont tous les lots sont done mais pas publiés se comptent à part, sans ligne d’issue chacune', async () => {
    const lots = lot('L1', 'done', '2026-11-02', 'Corriger (issue #7)') + lot('L2', 'done', '2026-11-03', 'Corriger (issues #8 et #9)')
      + lot('L3', 'done', '2026-10-30', 'Publié (issue #10)') + lot('L4', 'doing', undefined, 'En cours (issue #9)');
    const dir = repo(lots, { L1: '2026-11-02', L2: '2026-11-03' }, RELEASED);
    const { out } = await tour(dir, '2026-11-04', fakeGh([7, 8, 9, 10, 11]));
    expect(out).toContain(' · 2 issues ouvertes sur 5 sont en attente de publication (#7, #8) : L1, L2 done, pas encore publiés'
      + ' — pas du retard d\'avancement, à fermer après cadence release');
    expect(out).not.toMatch(/issue #7 «|issue #8 «/);
    expect(out).toContain('issue #10 « Issue 10 » · ouverte, mais L3 est publié');
    expect(out).toContain('issue #11 « Issue 11 » · ouverte, aucun lot du plan ne la cite');
    expect(out).not.toMatch(/issue #9 «|\(#7, #8, #9\)/); // L4 la tient encore : ni en attente, ni à fermer
  });

  it('une seule : au singulier ; un lot publié et un non publié pour la même issue : elle attend', async () => {
    const lots = lot('L1', 'done', '2026-11-02', 'Corriger (issue #7)') + lot('L3', 'done', '2026-10-30', 'Début (issue #7)');
    const dir = repo(lots, { L1: '2026-11-02' }, RELEASED);
    const { out } = await tour(dir, '2026-11-04', fakeGh([7]));
    expect(out).toContain(' · 1 issue ouverte sur 1 est en attente de publication (#7) : L1 done, pas encore publié —');
  });

  it('aucune issue en attente : pas de ligne', async () => {
    const dir = repo(lot('L1', 'todo', undefined, 'Corriger (issue #7)'), {}, RELEASED);
    expect((await tour(dir, '2026-11-04', fakeGh([7]))).out).not.toContain('en attente de publication');
  });
});
