// L1041 : le niveau de `cadence release` suit le CHANGELOG. Vécu 03-12 : 2.0.0 → 2.0.22 tout en patch malgré 14 sections Added.
// Les entrées en attente dictent un plancher (Added → minor ; Removed ou entrée **Breaking** → major) ; plus bas, --force-niveau et sa
// raison, écrite dans la section de la version.
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { commit, gitRepo } from './helpers.js';

const CHANGELOG = '# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old fix.\n';

/** Un dépôt à fragments (`changelog.d/`), ou sans (`unreleased` écrit sous [Unreleased]) ; chaque fragment par son lot. */
function depot(fragments: Record<string, string>, unreleased = ''): string {
  const dir = gitRepo();
  const put = (f: string, t: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t); };
  put('v2/bin/cadence2.js', "console.log(\"banc vert sur l'empreinte test\");\n"); // un major passe la garde du banc de v2 (≥ 2.0.0)
  put('package.json', '{\n  "name": "acme-l1041",\n  "version": "1.2.3",\n  "private": true\n}\n');
  put('CHANGELOG.md', CHANGELOG.replace('## [Unreleased]\n', `## [Unreleased]\n${unreleased}`));
  if (Object.keys(fragments).length > 0) put('changelog.d/README.md', 'mode d’emploi\n');
  for (const [lot, text] of Object.entries(fragments)) put(`changelog.d/${lot}.md`, text);
  execFileSync('git', ['add', '.'], { cwd: dir });
  commit(dir, 'chore: initial');
  return dir;
}

function release(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const code = run(['release', ...argv], { cwd: dir, env: { RAF_TODAY: '2026-12-10' }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => new Date('2026-12-10T09:00:00') }) as number;
  return { code, out: out.join('\n'), changelog: readFileSync(join(dir, 'CHANGELOG.md'), 'utf8') };
}

const ADDED = '### Added\n\n- `cadence suivant` picks the next lot (L931).\n';
const FIXED = '### Fixed\n\n- A fix (L12).\n';
const REMOVED = '### Removed\n\n- `raf did` (L1040).\n';
const BREAKING = '### Changed\n\n- **Breaking**: the key `deliver.verify` is now a list (L50).\n';

describe('L1041 — cadence release : le niveau suit le CHANGELOG', () => {
  it('R1 — un « ### Added » en attente : patch refusé (code 2), le refus nomme minor, le fragment et l’option ; rien n’est écrit', () => {
    const dir = depot({ L931: ADDED, L12: FIXED });
    const r = release(dir, 'patch');
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/patch refusé — le CHANGELOG dicte minor : « ### Added » dans changelog\.d\/L931\.md/);
    expect(r.out).not.toContain('L12.md');
    expect(r.out).toContain('cadence release minor');
    expect(r.out).toContain('--force-niveau');
    expect(r.changelog).toBe(CHANGELOG);
    expect(existsSync(join(dir, 'changelog.d/L931.md'))).toBe(true);
    expect(release(dir, 'patch', '--dry-run').code).toBe(2);
  });

  it('R2 — minor passe avec un Added, et la sortie dit le niveau et ce qui le dicte', () => {
    const r = release(depot({ L931: ADDED, L12: FIXED }), 'minor', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('niveau : minor, celui que dicte le CHANGELOG (« ### Added » dans changelog.d/L931.md)');
  });

  it('R3 — un « ### Removed » : patch et minor refusés (major attendu), major passe', () => {
    const dir = depot({ L1040: REMOVED, L931: ADDED });
    for (const bump of ['patch', 'minor']) {
      const r = release(dir, bump, '--dry-run');
      expect(r.code, bump).toBe(2);
      expect(r.out, bump).toMatch(new RegExp(`${bump} refusé — le CHANGELOG dicte major : « ### Removed » dans changelog\\.d/L1040\\.md`));
    }
    expect(release(dir, 'major', '--dry-run').code).toBe(0);
  });

  it('R4 — une entrée « **Breaking** » (rupture d’une surface garantie), sous n’importe quelle rubrique : major attendu', () => {
    const dir = depot({ L50: BREAKING });
    const r = release(dir, 'minor', '--dry-run');
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/minor refusé — le CHANGELOG dicte major : une entrée « \*\*Breaking\*\* » \(rupture d'une surface garantie de docs\/stabilite\.md\) dans changelog\.d\/L50\.md/);
    expect(release(depot({ L50: BREAKING.replace('**Breaking**', '**BREAKING CHANGE**') }), 'minor', '--dry-run').code).toBe(2);
    expect(release(dir, 'major', '--dry-run').code).toBe(0);
  });

  it('R5 — le mot « breaking » au milieu d’une entrée ne compte pas : un correctif reste un patch', () => {
    expect(release(depot({ L12: '### Fixed\n\n- The **breaking** change of 2.0 is reverted (L12).\n' }), 'patch', '--dry-run').code).toBe(0);
  });

  it('R6 — --force-niveau "<raison>" : patch publié sous minor, la raison écrite sous le titre de la version et dite à la sortie', () => {
    const dir = depot({ L931: ADDED });
    const r = release(dir, 'patch', '--force-niveau', 'hotfix pressé, la nouveauté est cachée derrière un drapeau');
    expect(r.code).toBe(0);
    expect(r.out).toContain('niveau : patch forcé sous minor (« ### Added » dans changelog.d/L931.md) — raison : hotfix pressé, la nouveauté est cachée derrière un drapeau');
    expect(r.changelog).toContain('## [1.2.4] - 2026-12-10\n\n> Released as a patch although its entries call for a minor (Added): hotfix pressé, la nouveauté est cachée derrière un drapeau\n\n### Added\n\n- `cadence suivant`');
  });

  it('R7 — --force-niveau refusé vide, ou sans objet (le niveau demandé suffit déjà : la note mentirait)', () => {
    const dir = depot({ L931: ADDED });
    const vide = release(dir, 'patch', '--force-niveau', ' ');
    expect(vide.code).toBe(2);
    expect(vide.out).toMatch(/--force-niveau demande sa raison/);
    const inutile = release(dir, 'minor', '--force-niveau', 'pour voir');
    expect(inutile.code).toBe(2);
    expect(inutile.out).toMatch(/--force-niveau sans objet — minor est au moins le niveau que dicte le CHANGELOG \(minor\)/);
    expect(inutile.changelog).toBe(CHANGELOG);
  });

  it('R8 — un niveau plus haut que celui du CHANGELOG reste permis, et la sortie le dit', () => {
    const r = release(depot({ L12: FIXED }), 'major', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('niveau : major, au-dessus du patch que dicte le CHANGELOG (ni « ### Added », ni « ### Removed », ni entrée « **Breaking** »)');
  });

  it('R9 — sans changelog.d/, les entrées sous [Unreleased] dictent le niveau de la même façon', () => {
    const dir = depot({}, `\n${ADDED}\n`);
    const r = release(dir, 'patch', '--dry-run');
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/« ### Added » dans CHANGELOG\.md \[Unreleased\]/);
    expect(release(dir, 'minor', '--dry-run').code).toBe(0);
  });

  it('R10 — --suite seul (la reprise) refuse --force-niveau : le niveau se décide à la préparation', () => {
    const r = release(depot({ L12: FIXED }), '--suite', '--force-niveau', 'x');
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/--force-niveau se donne à la préparation/);
  });
});
