// L953 : une session de cadence run lit l'issue citée par la demande. Vécu du 29-11 (L864, L910, tickets du compte pro) : `gh issue view` refusé par
// `Bash(gh:*)`, la session travaillait sur le seul titre du lot. gh est permis en lecture seule : le motif est levé et le hook cadence-permise.mjs refuse
// tout gh qui écrit. Joué comme L840 dans une session de run factice, par les deux gardes de Claude Code (motifs de --disallowedTools, puis hooks PreToolUse).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { OUTILS_INTERDITS } from '../src/session/claude.js';
import { ghHorsLecture, interditsDuRun } from '../../scripts/commandes-du-brief.mjs';
import { commite, depot, fauxClaude } from './run-outils.js';

type Hook = { matcher?: string; hooks: { command: string }[] };
const interdits = (a: string[]) => a[a.indexOf('--disallowedTools') + 1].split(',');
const preToolUse = (a: string[]) => (JSON.parse(readFileSync(a[a.indexOf('--settings') + 1], 'utf8')) as { hooks?: { PreToolUse?: Hook[] } }).hooks?.PreToolUse ?? [];

function verdict(args: string[], cwd: string, command: string): string {
  const motif = interdits(args).map((x) => /^Bash\((.*):\*\)$/.exec(x)?.[1]).find((p) => p && (command === p || command.startsWith(`${p} `)));
  if (motif) return `refusé (motif ${motif})`;
  for (const h of preToolUse(args).filter((x) => !x.matcher || new RegExp(`^(?:${x.matcher})$`).test('Bash'))) {
    for (const { command: c } of h.hooks) {
      const r = spawnSync('bash', ['-c', c], { cwd, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8' });
      if (r.status === 2) return `refusé (hook) ${r.stderr}`;
    }
  }
  return 'permis';
}

const LECTURES = ['gh issue view 42', 'gh issue view 42 --comments', 'gh issue view 42 -R org/depot --json title,body', 'gh issue list --state open',
  'gh pr view 7', 'gh pr diff 7', 'gh pr checks 7', 'gh repo view', 'gh run view 123 --log', 'gh search issues "panne"',
  'gh api repos/org/depot/issues/42', 'gh api repos/org/depot/issues/42/comments --paginate --jq ".[].body"', 'gh api -X GET repos/o/d/issues',
  'gh api --method=GET repos/o/d/issues -H "Accept: application/vnd.github+json"', '/usr/bin/gh issue view 42', 'GH_PAGER= gh issue view 42 | head',
  'gh issue view 42 2>&1 > issue.txt', 'git log -1 && gh issue view 42', 'echo "gh issue close 1"'];
const ECRITURES = ['gh issue close 42', 'gh issue comment 42 --body ok', 'gh issue create --title x', 'gh issue edit 42 --add-label x', 'gh pr merge 7',
  'gh pr create --fill', 'gh pr checkout 7', 'gh pr review 7 --approve', 'gh release create v1', 'gh repo delete o/d', 'gh auth token', 'gh auth login',
  'gh alias set v "issue view"', 'gh extension install x/y', 'gh secret set X', 'gh workflow run ci', 'gh', 'gh --version',
  'gh api repos/o/d/issues -f title=x', 'gh api repos/o/d/issues -F title=x', 'gh api repos/o/d/issues --field title=x', 'gh api repos/o/d/issues --raw-field=title=x',
  'gh api repos/o/d/issues --input corps.json', 'gh api -X POST repos/o/d/issues', 'gh api --method DELETE repos/o/d', 'gh api --method=PATCH repos/o/d',
  'gh api graphql -f query=x', 'gh api repos/o/d -H "X-HTTP-Method-Override: DELETE"', 'gh api', 'gh api repos/o/d autre', 'gh api -X',
  'gh issue view 42 && gh issue close 42', 'env GH_TOKEN=x gh issue close 1', 'sudo -u x gh pr merge 1', '$(gh issue close 1)', 'npx gh issue close 1'];

describe('L953 : gh en lecture seule dans une session de run', () => {
  it('ghHorsLecture : chaque lecture passe, chaque écriture est nommée par son segment', () => {
    for (const c of LECTURES) expect(ghHorsLecture(c, '/tmp'), c).toBeNull();
    for (const c of ECRITURES) expect(ghHorsLecture(c, '/tmp'), c).toMatch(/gh/);
    expect(ghHorsLecture('gh issue view 42 && gh issue close 42', '/tmp')).toBe('gh issue close 42');
  });

  it('interditsDuRun lève Bash(gh:*) et garde les autres interdits', () => {
    const i = interditsDuRun(OUTILS_INTERDITS);
    expect(i).not.toContain('Bash(gh:*)');
    expect(i).toEqual(expect.arrayContaining(['Bash(ssh:*)', 'Bash(git push:*)', 'Bash(kubectl:*)', 'Bash(cadence deliver:*)']));
  });

  it('session de run factice : gh issue view et gh api en GET permis, gh qui écrit refusé par le hook, cadence toujours borné', () => {
    const vus: Record<string, string> = {};
    const e = executerRun({ repo: depot(), demande: 'Corrige l\'issue #42', exec: fauxClaude([(cwd, args) => {
      for (const c of [...LECTURES, ...ECRITURES, 'cadence deliver', 'cadence analyse --ecrire']) vus[c] = verdict(args, cwd, c);
      commite('fait.txt')(cwd);
    }]), out: () => {} });
    expect(e.etat).toBe('integre');
    for (const c of LECTURES) expect(vus[c], c).toBe('permis');
    for (const c of ECRITURES) expect(vus[c], c).toMatch(/^refusé \(hook\)/);
    expect(vus['gh issue close 42']).toContain('gh est en lecture seule dans cette session');
    expect(vus['cadence deliver']).toBe('refusé (motif cadence deliver)');
    expect(vus['cadence analyse --ecrire']).toContain('les seules commandes cadence permises');
  });
});
