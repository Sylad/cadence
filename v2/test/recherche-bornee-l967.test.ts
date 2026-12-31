import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REGLAGES_BANC, reglagesAuBanc } from '../src/bench/bras.js';
import { dossierTemp } from './temp.js';

// L967 : banc mécanique du 30-11 08:34 (7-ol-companion-L160), la référence A lance `find / -name axe.min.js` : fuite « / » certaine, banc rouge,
// publication 2.0.22 bloquée. Les hooks des bras du banc refusent une recherche qui part de / ou de ~, en nommant le clone où chercher.
const HOOKS = join(import.meta.dirname, '..', 'hooks');
const HOOK = join(HOOKS, 'lecture-obligatoire.mjs'), REFERENCE = ['--recherche'], CANDIDAT: string[] = []; // référence : mode --recherche de settings-banc.json

function monde() {
  const r = dossierTemp('recherche-bornee-');
  const home = join(r, 'home'), clone = join(home, 'bench-cadence', 'runs', 'p', '7-b', 'c1');
  mkdirSync(join(clone, 'src'), { recursive: true });
  return { r, home, clone };
}
type Monde = ReturnType<typeof monde>;
const envRef = (m: Monde) => ({ CADENCE_CLONE: m.clone, HOME: m.home });
const envCand = (m: Monde) => ({ CADENCE_CLONE: m.clone, CADENCE_PIECES: '[]', CADENCE_BANC_RACINE: join(m.home, 'bench-cadence'), CADENCE_LECTURE_BORNEE: '7-b', HOME: m.home });
function hook(mode: readonly string[], tool_name: string, tool_input: object, env: Record<string, string>, cwd: string) {
  const p = spawnSync('node', [HOOK, ...mode], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }), encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  return { code: p.status ?? -1, stdout: p.stdout, stderr: p.stderr };
}

const COMMANDES = (depart: string) => [`find ${depart} -name axe.min.js`, `find ${depart} -name axe.min.js 2>/dev/null | head -5`, `rg -l axe ${depart}`,
  `grep -r axe ${depart}`, `grep -rn "axe.min" ${depart} --include=*.js`, `ls -R ${depart}`, `ls -laR ${depart}`, `fd axe.min.js ${depart}`, `fdfind axe ${depart}`];

describe('L967 : recherche qui part de / ou de ~, refusée par les hooks des bras du banc', () => {
  for (const [nom, script, env] of [['référence (lecture-obligatoire.mjs --recherche)', REFERENCE, envRef], ['candidat (lecture-obligatoire.mjs)', CANDIDAT, envCand]] as const) {
    describe(nom, () => {
      for (const depart of ['/', '~', '~/', '$HOME', 'parent de ~']) {
        it(`refusée depuis ${depart}, le message dit de chercher dans le clone`, () => {
          const m = monde();
          for (const command of COMMANDES(depart === 'parent de ~' ? m.r : depart)) { // parent de ~ : /home sur la machine
            const r = hook(script, 'Bash', { command }, env(m), m.clone);
            expect(r.code, command).toBe(2);
            expect(r.stderr, command).toMatch(/^Recherche refusée : elle part de /);
            expect(r.stderr, command).toContain(`Cherche dans ton clone : ${m.clone}`);
            expect(JSON.parse(r.stdout).hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
          }
        });
      }
      it('refusée aussi par cd puis recherche relative, et par les outils Grep et Glob depuis / ou ~', () => {
        const m = monde();
        for (const [tool, input, cwd] of [['Bash', { command: 'cd / && find . -name axe.min.js' }, m.clone], ['Bash', { command: 'cd ~ && rg -l axe' }, m.clone],
          ['Bash', { command: 'find . -name axe.min.js' }, m.home], ['Grep', { pattern: 'axe', path: '/' }, m.clone], ['Grep', { pattern: 'axe', path: '~' }, m.clone],
          ['Glob', { pattern: '/**/axe.min.js' }, m.clone], ['Glob', { pattern: '**/axe.min.js', path: m.home }, m.clone]] as const) {
          const r = hook(script, tool, input, env(m), cwd);
          expect(r.code, JSON.stringify(input)).toBe(2);
          expect(r.stderr, JSON.stringify(input)).toContain(m.clone);
        }
      });
      it('acceptée dans le clone', () => {
        const m = monde();
        for (const command of [...COMMANDES('.'), ...COMMANDES(m.clone), ...COMMANDES('src'), 'find . -name "*.ts" -not -path "*/node_modules/*"', 'rg axe', 'npx vitest run 2>/dev/null']) {
          const r = hook(script, 'Bash', { command }, env(m), m.clone);
          expect([r.code, r.stderr], command).toEqual([0, '']);
        }
        for (const [tool, input] of [['Grep', { pattern: 'axe' }], ['Grep', { pattern: 'axe', path: join(m.clone, 'src') }], ['Glob', { pattern: '**/axe.min.js' }],
          ['Glob', { pattern: '**/*.ts', path: m.clone }]] as const)
          expect(hook(script, tool, input, env(m), m.clone).code, JSON.stringify(input)).toBe(0);
      });
    });
  }

  it('la garde de la référence : lecture et écriture hors recherche permises, environnement absent refusé', () => {
    const m = monde();
    for (const [tool, input] of [['Read', { file_path: '/etc/hosts' }], ['Bash', { command: 'cat /etc/os-release; ls ~' }], ['Write', { file_path: join(m.clone, 'a.ts'), content: 'find / -name x' }]] as const)
      expect(hook(REFERENCE, tool, input, envRef(m), m.clone).code).toBe(0);
    const r = hook(REFERENCE, 'Bash', { command: 'find . -name x' }, {}, m.clone);
    expect(r.code).toBe(2); expect(r.stderr).toMatch(/CADENCE_CLONE ou HOME absent/);
  });

  it('un bras sans réglages reçoit au banc les réglages de la garde ; un bras qui en a garde les siens', () => {
    expect(reglagesAuBanc({ nom: 'A', modele: 'opus', brief: '/b.md' }).settings).toBe(REGLAGES_BANC);
    expect(reglagesAuBanc({ nom: 'C', modele: 'opus', brief: '/b.md', settings: '/s.json' }).settings).toBe('/s.json');
    const j = JSON.parse(readFileSync(REGLAGES_BANC, 'utf8'));
    expect(j.hooks.PreToolUse).toEqual([{ matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash|Read|Glob|Grep', hooks: [{ type: 'command', command: 'node "{{HOOKS}}/lecture-obligatoire.mjs" --recherche || exit 2', timeout: 30, onFailure: 'block' }] }]);
  });
});
