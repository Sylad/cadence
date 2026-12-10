import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { definitionAgent } from '../scripts/banc-revue-exhaustivite.mjs';
import { AGENT_FILTRE, comparerClaudeMd, lireReleve, main, resumer, SANS_CLAUDE_MD, type Releve, type Revue } from '../scripts/precision-relecteurs.mjs';
import { buildArgs, buildLocalArgs, buildRetryArgs, readAgents, SANS_CLAUDE_MD as SANS_CLAUDE_MD_TS, type StepSpec } from '../src/session-claude/launch.js';
import { AGENTS_DIR } from '../src/skills.js';
import { tempDir } from './helpers.js';

// L1010 (idée d'elephant-goldfish-model, 02-12) : le filtre de L969 et le reference-verifier jugent sans les CLAUDE.md, le code-reviewer les garde.
// `omitClaudeMd: true` du frontmatter n'agit que sur un sous-agent ; lancé par `--agent`, l'agent est l'agent principal (L138, revérifié en
// Claude Code 2.1.337) : la session reçoit donc `claudeMdExcludes` dans son `--settings`. Aucune session claude n'est facturée ici.

const PATH_INITIAL = process.env.PATH;
afterEach(() => { process.env.PATH = PATH_INITIAL; });

/** Le `--settings` d'une ligne d'arguments, lu en JSON ; `null` sans `--settings`. */
const settings = (args: string[]): Record<string, unknown> | null => {
  const i = args.indexOf('--settings');
  return i < 0 ? null : (JSON.parse(args[i + 1]) as Record<string, unknown>);
};
/** Le JSON de `--agents`. */
const agentsJson = (args: string[]): Record<string, Record<string, unknown>> => JSON.parse(args[args.indexOf('--agents') + 1]) as Record<string, Record<string, unknown>>;

describe('L1010 — les agents qui jugent sans CLAUDE.md', () => {
  const agents = readAgents(AGENTS_DIR);
  const spec: StepSpec = {
    kind: 'ref', sessionId: '11111111-2222-4333-8444-555555555555', brief: 'B', model: 'sonnet', schema: { type: 'object' },
    agent: 'reference-verifier', cwd: '/doc', label: 'ref-x', permissionMode: 'auto', addDirs: ['/doc'], timeoutMs: 1000,
  };

  it('le frontmatter : reference-verifier et le filtre portent omitClaudeMd, pas le code-reviewer ni le reference-analyst', () => {
    expect(agents['reference-verifier']?.omitClaudeMd).toBe(true);
    expect(definitionAgent(readFileSync(AGENT_FILTRE, 'utf8')).omitClaudeMd).toBe(true);
    for (const garde of ['code-reviewer', 'reference-analyst']) expect(agents[garde]?.omitClaudeMd, garde).toBeUndefined();
    expect(SANS_CLAUDE_MD).toEqual(SANS_CLAUDE_MD_TS);
  });

  it('la session du reference-verifier (et sa relance) exclut tout CLAUDE.md, à côté des plugins coupés', () => {
    for (const args of [buildArgs({ ...spec, disablePlugins: ['x@y'] }, agents), buildRetryArgs({ ...spec, disablePlugins: ['x@y'] }, 'sid', agents)]) {
      expect(settings(args)).toEqual({ claudeMdExcludes: ['**/CLAUDE.md', '**/CLAUDE.local.md'], enabledPlugins: { 'x@y': false } });
      expect(agentsJson(args)['reference-verifier'].omitClaudeMd).toBe(true);
    }
    expect(settings(buildArgs(spec, agents))).toEqual({ claudeMdExcludes: SANS_CLAUDE_MD_TS });
  });

  it('le code-reviewer et le reference-analyst gardent les CLAUDE.md ; claude-local (--bare) n\'a pas de --settings', () => {
    for (const agent of ['code-reviewer', 'reference-analyst']) expect(settings(buildArgs({ ...spec, agent }, agents))?.claudeMdExcludes, agent).toBeUndefined();
    expect(buildLocalArgs(spec, agents)).not.toContain('--settings');
  });
});

/** Un faux `claude` qui note ses arguments et rend `reponse`. */
function fauxClaude(reponse: string, cout: number): string {
  const bin = tempDir();
  const journal = join(bin, 'journal.json');
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(journal)}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ result: ${JSON.stringify(reponse)}, total_cost_usd: ${cout} }));
`);
  chmodSync(join(bin, 'claude'), 0o755);
  process.env.PATH = `${bin}:${PATH_INITIAL}`;
  return journal;
}

const RAPPORT = '**Findings**\n\n1. **major** — `src/a.mjs:2`: wrong date.\n2. **minor** — src/b.mjs:3 long name.\n3. **blocking** — src/c.mjs:9 crash.\n\nVerdict: not compliant\n';
const json = (...s: string[]) => `\`\`\`json\n[${s.map((x, i) => `{"id":"C${i + 1}","statut":"${x}"}`).join(',')}]\n\`\`\``;

describe('L1010 — le filtre de L969, sans puis avec CLAUDE.md, sur les mêmes constats', () => {
  it('--filtrer : sans CLAUDE.md par défaut ; --avec-claude-md : même agent sans le drapeau, statuts rangés à part', () => {
    const d = tempDir();
    writeFileSync(join(d, 'r.md'), RAPPORT);
    const releve = join(d, 'releve.json');
    main(['--ajouter', releve, join(d, 'r.md'), '--lot', 'L1', '--relecteur', 'code-reviewer', '--bras', 'cadence']);

    let journal = fauxClaude(json('fonde', 'sans-defaut', 'fonde'), 0.1);
    expect(main(['--filtrer', releve, '--revue', '1', '--depot', d])).toMatch(/\(sans CLAUDE\.md\) : 2\/3 gardé/);
    let args = JSON.parse(readFileSync(journal, 'utf8')) as string[];
    expect(settings(args)).toEqual({ claudeMdExcludes: SANS_CLAUDE_MD });
    expect(agentsJson(args)['filtre-constats'].omitClaudeMd).toBe(true);

    journal = fauxClaude(json('fonde', 'fonde', 'sans-defaut'), 0.3);
    expect(main(['--filtrer', releve, '--revue', '1', '--depot', d, '--avec-claude-md'])).toMatch(/\(avec CLAUDE\.md\) : 2\/3 gardé/);
    args = JSON.parse(readFileSync(journal, 'utf8')) as string[];
    expect(args).not.toContain('--settings');
    expect(agentsJson(args)['filtre-constats']).not.toHaveProperty('omitClaudeMd');

    const [revue] = lireReleve(releve).revues;
    expect(revue.constats.map((c) => [c.filtre, c.filtreAvecClaudeMd])).toEqual([['fonde', 'fonde'], ['sans-defaut', 'fonde'], ['fonde', 'sans-defaut']]);
    expect(revue.filtre).toMatchObject({ claudeMd: false, coutUsd: 0.1 });
    expect(revue.filtreAvecClaudeMd).toMatchObject({ claudeMd: true, coutUsd: 0.3 });
    expect(main(['--filtrer', releve, '--revue', '1', '--depot', '/d', '--a-blanc', '--avec-claude-md'])).not.toContain('--settings');
    expect(main(['--filtrer', releve, '--revue', '1', '--depot', '/d', '--a-blanc'])).toContain('claudeMdExcludes');
  });

  const c = (id: string, gravite: 'blocking' | 'major' | 'minor', verite: Revue['constats'][number]['verite'], filtre: Revue['constats'][number]['filtre'], avec?: Revue['constats'][number]['filtre']) =>
    ({ id, gravite, lieu: null, texte: '', verite, filtre, ...(avec === undefined ? {} : { filtreAvecClaudeMd: avec }) });
  const session = (claudeMd: boolean | undefined, coutUsd: number) => ({ modele: 'sonnet', ...(claudeMd === undefined ? {} : { claudeMd }), coutUsd, dureeS: 1, reponse: '' });
  const revue = (constats: Revue['constats'], filtre: Revue['filtre'], avec?: Revue['filtre']): Revue => ({
    lot: 'L1', projet: null, bras: 'cadence', relecteur: 'code-reviewer', rapport: 'r.md', coutUsd: 1, dureeS: null, filtre, ...(avec ? { filtreAvecClaudeMd: avec } : {}), constats,
  });

  it('comparerClaudeMd : seulement les constats tranchés et filtrés par les deux bras ; un filtre d\'avant L1010 (sans claudeMd) ne compte pas', () => {
    const r1 = revue([
      c('C1', 'major', 'fonde', 'fonde', 'fonde'),
      c('C2', 'minor', 'sans-defaut', 'sans-defaut', 'fonde'),
      c('C3', 'blocking', 'fonde', 'sans-defaut', 'fonde'),
      c('C4', 'minor', 'sans-defaut', 'fonde', 'sans-defaut'),
      c('C5', 'minor', null, 'fonde', 'fonde'), // pas tranché
      c('C6', 'minor', 'fonde', 'fonde'), // le bras avec ne l'a pas filtré
    ], session(false, 0.2), session(true, 0.5));
    const ancien = revue([c('C1', 'major', 'fonde', 'fonde', 'sans-defaut')], session(undefined, 9), session(true, 9));
    expect(comparerClaudeMd([r1, ancien])).toEqual({
      revues: 1, constats: 4, fondes: 2, desaccords: 3,
      sans: { gardes: 2, precision: '50 %', perdus: 1, perdusGraves: 1, coutUsd: 0.2 },
      avec: { gardes: 3, precision: '67 %', perdus: 0, perdusGraves: 0, coutUsd: 0.5 },
    });
    expect(comparerClaudeMd([])).toMatchObject({ constats: 0, sans: { precision: 'n/d' }, avec: { precision: 'n/d' } });
  });

  it('--resumer ajoute la table de comparaison dès qu\'un bras avec CLAUDE.md a tourné, pas avant', () => {
    const seul: Releve = { revues: [revue([c('C1', 'major', 'fonde', 'fonde')], session(false, 0.2))] };
    expect(resumer(seul)).not.toContain('L1010');
    const deux: Releve = { revues: [revue([c('C1', 'major', 'fonde', 'fonde', 'sans-defaut')], session(false, 0.2), session(true, 0.5))] };
    const table = resumer(deux);
    expect(table).toContain('Filtre sans contre avec CLAUDE.md (L1010)');
    expect(table).toContain('| code-reviewer · cadence | 1 | 1 | 1 | 1 | 100 % | 0 (0) | 0 | n/d | 1 (1) | 1 | 0.20 | 0.50 |');
  });
});
