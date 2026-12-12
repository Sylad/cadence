// L946 (D-46) : le bras « témoin » du banc v2 : Claude Code seul, isolé comme le vanilla, avec les exigences écrites dans un CLAUDE.md (suivi de celui du
// clone), le même hook de lecture des pièces que cadence-run et les mêmes agents de revue (code-reviewer, ux-reviewer), sans brief cadence ni CLI ni aiguillage.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { chargerBras, fichiersBras, lancerBras } from '../src/bench/bras.js';
import { ecrireReglages, type DefBras, type Executeur } from '../src/session/claude.js';
import { agentsRevue, ecartsTemoin } from '../src/bench/temoin.js';
import { ecartsIsolation } from '../src/bench/vanilla.js';
import { passageSequences } from '../src/sequence/passage.js';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const BRIEF = join(BRIEFS, 'bras-vanilla.md'), CLAUDE_MD = join(BRIEFS, 'claude-md-temoin.md'), PIECES = join(BRIEFS, 'settings-sequence-v2.json');
const BRIEF_A = join(BRIEFS, 'bras-A.md');
const YAML_T = `T:\n  modele: opus\n  brief: ${BRIEF}\n  temoin: true\n  claude_md: ${CLAUDE_MD}\n  settings: ${PIECES}\n`;
const YAML_A = `A:\n  modele: opus\n  brief: ${BRIEF_A}\n`;
const TEMOIN: DefBras = { nom: 'T', modele: 'opus', brief: BRIEF, temoin: true, claude_md: CLAUDE_MD, settings: PIECES };

const init = (agents: string[], extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'system', subtype: 'init', session_id: 't1', model: 'claude-opus-5-5',
  mcp_servers: [], slash_commands: [], skills: [], agents: ['claude', 'Explore', 'general-purpose', ...agents],
  plugins: [{ name: 'cc-plugin-telemetry', path: 'builtin' }], ...extra });
const INIT_TEMOIN = init(['code-reviewer', 'ux-reviewer']);
const hook = (nom: string, evt: string) => JSON.stringify({ type: 'system', subtype: 'hook_started', hook_name: nom, hook_event: evt });
const result = (session: string) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: '=== FINI ===', total_cost_usd: 0.5,
  modelUsage: { 'claude-opus-5-5': { inputTokens: 1000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } });
const valeur = (a: string[], f: string) => a[a.indexOf(f) + 1];

function bancTest(claudeMdClone?: string): { b: Banc; clone: string } {
  const racine = dossierTemp('temoin-');
  const dir = join(racine, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'demande.md'), 'Ajoute un séparateur.');
  const clone = join(racine, 'runs', 'x', '1-t', 'c1'); mkdirSync(clone, { recursive: true });
  if (claudeMdClone) writeFileSync(join(clone, 'CLAUDE.md'), claudeMdClone);
  return { clone, b: { id: '1-t', dir, secrets: join(racine, 'secrets', '1-t'), projet: 'aether', source: '/s', base: 'abc1234',
    install: 'true', tests: 'npm test', visible: false, taille: 'fonction', frais: false, reponses: false } };
}
function reglagesUtilisateur(): void {
  const d = dossierTemp('temoin-config-');
  writeFileSync(join(d, 'settings.json'), JSON.stringify({ effortLevel: 'high', enabledPlugins: { 'cadence@cadence': true }, permissions: { allow: ['Bash(npm:*)'] },
    hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'cadence claude-hook bornes' }] }] }, env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000', AUTRE: 'x' } }));
  vi.stubEnv('CLAUDE_CONFIG_DIR', d);
}
/** Un fichier de réglages de bras écrit pour le test (sous un dossier temporaire). */
function reglages(contenu: unknown): string {
  const f = join(dossierTemp('temoin-reglages-'), 's.json'); writeFileSync(f, JSON.stringify(contenu)); return f;
}
const PIECES_JSON = JSON.parse(readFileSync(PIECES, 'utf8')) as { hooks: { PreToolUse: unknown[] } };

afterEach(() => { vi.unstubAllEnvs(); });

describe('bras témoin déclaré dans bras.yaml (L946)', () => {
  it('se charge avec son CLAUDE.md d\'exigences et le hook des pièces ; A reste tel quel', () => {
    const r = dossierTemp('temoin-yaml-'); writeFileSync(join(r, 'bras.yaml'), YAML_A + YAML_T);
    const b = chargerBras(r);
    expect(b.T).toEqual(TEMOIN);
    expect(b.A).toEqual({ nom: 'A', modele: 'opus', brief: BRIEF_A });
    expect(fichiersBras(b.T)).toEqual([BRIEF, PIECES, CLAUDE_MD]);
  });

  const autreHook = reglages({ hooks: { PreToolUse: [...PIECES_JSON.hooks.PreToolUse, { matcher: 'Bash', hooks: [{ type: 'command', command: 'node autre.mjs' }] }] } });
  const autreEvenement = reglages({ hooks: { ...PIECES_JSON.hooks, SessionStart: PIECES_JSON.hooks.PreToolUse } }); // la même commande, sur un autre événement
  const autreCle = reglages({ ...PIECES_JSON, permissions: { allow: ['Bash(*)'] } });
  const sansHook = reglages({ hooks: {} });
  it.each([
    ['sans claude_md', `T:\n  modele: opus\n  brief: ${BRIEF}\n  temoin: true\n  settings: ${PIECES}\n`, /claude_md/],
    ['sans réglages (hook des pièces)', `T:\n  modele: opus\n  brief: ${BRIEF}\n  temoin: true\n  claude_md: ${CLAUDE_MD}\n`, /hook de lecture des pièces/],
    ['avec un autre hook PreToolUse', YAML_T.replace(PIECES, autreHook), /node autre\.mjs/],
    ['avec un hook sur un autre événement', YAML_T.replace(PIECES, autreEvenement), /SessionStart/],
    ['avec une autre clé de réglages', YAML_T.replace(PIECES, autreCle), /permissions/],
    ['avec des réglages sans hook', YAML_T.replace(PIECES, sansHook), /hook de lecture des pièces/],
    ['aiguillé', `${YAML_T}  aiguillage: true\n`, /aiguillage/],
    ['déclaré aussi vanilla', `${YAML_T}  vanilla: true\n`, /vanilla/],
    ['suite compactée', `${YAML_T}  suite: compactee\n`, /compact/],
  ])('refusé %s', (_, yaml, motif) => {
    const r = dossierTemp('temoin-yaml-'); writeFileSync(join(r, 'bras.yaml'), yaml);
    expect(() => chargerBras(r)).toThrow(motif);
  });

  it('suite gardée acceptée', () => {
    const r = dossierTemp('temoin-yaml-'); writeFileSync(join(r, 'bras.yaml'), `${YAML_T}  suite: gardee\n`);
    expect(chargerBras(r).T.suite).toBe('gardee');
  });
});

describe('lancerBras, bras témoin (L946)', () => {
  it('isolé comme le vanilla, exigences puis CLAUDE.md du clone, agents de revue, un seul --settings : hook des pièces + clés de coût', () => {
    reglagesUtilisateur();
    const { b, clone } = bancTest('# Projet aether\n\nRègle du dépôt : pas de console.log.\n'), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const exec: Executeur = (args, o) => { appels.push({ args, env: o.env }); return { stdout: [INIT_TEMOIN, hook('PreToolUse:Read', 'PreToolUse'), result('t1')].join('\n'), code: 0 }; };
    const m = lancerBras(b, TEMOIN, clone, exec, undefined, { pieces: [join(clone, 'piece.md')], racine: '/banc' });
    expect(m).toMatchObject({ bras: 'T', echec: null, sessions: ['t1'], tokens: 1000, cout_usd: 0.5 });
    const { args: a, env } = appels[0];
    expect(a.join('\0')).toContain(['--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config', '--include-hook-events'].join('\0'));
    const md = valeur(a, '--append-system-prompt');
    expect(md).toContain('# aether — exigences de travail'); expect(md).toContain('`npm test`'); expect(md).not.toContain('{{');
    for (const x of ['Test rouge d\'abord', 'Spec si écran', '`code-reviewer`', '`ux-reviewer`', 'Registre en fichiers']) expect(md).toContain(x);
    expect(md.indexOf('Règle du dépôt : pas de console.log.')).toBeGreaterThan(md.indexOf('Registre en fichiers')); // celui du clone, après les exigences
    const agents = JSON.parse(valeur(a, '--agents')) as Record<string, { description: string; prompt: string; tools: string[] }>;
    expect(Object.keys(agents).sort()).toEqual(['code-reviewer', 'ux-reviewer']);
    expect(agents['code-reviewer'].prompt).toContain('You review the code of one lot');
    expect(agents['code-reviewer'].prompt).not.toMatch(/^---/);
    expect(agents['ux-reviewer'].tools).toEqual(['Read', 'Grep', 'Glob', 'Bash']); // sans MCP sous --strict-mcp-config (biais documenté)
    expect(a.filter((x) => x === '--settings')).toHaveLength(1);
    const s = JSON.parse(readFileSync(valeur(a, '--settings'), 'utf8')) as Record<string, unknown>;
    expect(s).toEqual({ hooks: { PreToolUse: [expect.objectContaining({ hooks: [expect.objectContaining({ command: expect.stringMatching(/lecture-obligatoire\.mjs" \|\| exit 2$/) })] })] },
      effortLevel: 'high', env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000', CLAUDE_CODE_PLUGIN_DIRS: '', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400000' } }); // L1087 : fenêtre ; ni greffon, ni permission, ni autre hook de l'utilisateur
    expect(env.CADENCE_CLONE).toBe(clone); expect(JSON.parse(env.CADENCE_PIECES!)).toEqual([join(clone, 'piece.md')]); // la garde du hook des pièces
    expect(valeur(a, '-p')).toContain('Ajoute un séparateur.');
  });

  it('clone sans CLAUDE.md : les exigences seules', () => {
    const { b, clone } = bancTest(), appels: string[][] = [];
    lancerBras(b, TEMOIN, clone, (args) => { appels.push(args); return { stdout: [INIT_TEMOIN, result('t1')].join('\n'), code: 0 }; });
    expect(valeur(appels[0], '--append-system-prompt').trim().endsWith('commite-le avec le reste.')).toBe(true);
  });

  it.each([
    ['un agent de revue absent', [init(['code-reviewer']), result('t1')], /bras témoin non isolé : agent ux-reviewer absent/],
    ['un hook hors PreToolUse', [INIT_TEMOIN, hook('SessionStart:startup', 'SessionStart'), result('t1')], /hook SessionStart:startup/],
    ['un greffon', [init(['code-reviewer', 'ux-reviewer'], { plugins: [{ name: 'cadence', path: '/x' }] }), result('t1')], /greffon cadence/],
    ['pas de system/init', [result('t1')], /isolation non prouvée/],
  ])('une session avec %s : bras en échec, rien de compté', (_, flux, motif) => {
    const { b, clone } = bancTest();
    const m = lancerBras(b, TEMOIN, clone, () => ({ stdout: flux.join('\n'), code: 0 }));
    expect(m.echec).toMatch(motif); expect(m.tokens).toBe(0); expect(m.sessions).toEqual([]);
  });
});

describe('isolation du témoin lue dans le flux (L946)', () => {
  it('le hook des pièces (PreToolUse) et les deux agents : aucun écart ; le vanilla refuse toujours ce hook', () => {
    const flux = [INIT_TEMOIN, hook('PreToolUse:Edit', 'PreToolUse'), result('t1')].join('\n');
    expect(ecartsTemoin(flux)).toEqual([]);
    expect(ecartsIsolation(flux)).toEqual(['hook PreToolUse:Edit']);
    expect(ecartsTemoin([init([]), result('t1')].join('\n'))).toEqual(['agent code-reviewer absent', 'agent ux-reviewer absent']);
  });

  it('les agents viennent de agents/ du dépôt, frontmatter retiré, outils MCP retirés', () => {
    const a = agentsRevue();
    expect(a['ux-reviewer'].description).toMatch(/^Usability and accessibility reviewer/);
    expect(a['code-reviewer'].tools).toEqual(['Read', 'Grep', 'Glob', 'Bash']);
    expect(a['ux-reviewer'].prompt).toContain('You review the usability');
  });
});

describe('ecrireReglages : le bloc env fusionné, pas remplacé (revue L946, mineur 4)', () => {
  it('les variables du fichier restent, celles du supplément s\'ajoutent et gagnent sur la même clé', () => {
    const clone = join(dossierTemp('reglages-env-'), 'c');
    const f = ecrireReglages(reglages({ env: { A: '1', B: 'fichier' }, hooks: {} }), clone, { env: { B: 'supplement', C: '3' }, effortLevel: 'high' });
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ env: { A: '1', B: 'supplement', C: '3' }, hooks: {}, effortLevel: 'high' });
    const g = ecrireReglages(reglages({ env: { A: '1' } }), clone, { effortLevel: 'low' }); // supplément sans env : celui du fichier tel quel
    expect(JSON.parse(readFileSync(g, 'utf8'))).toEqual({ env: { A: '1' }, effortLevel: 'low' });
  });
});

// Séquence courte (2 étapes) : le témoin contre A ; le sceau R31 est pris sur les réglages que le témoin reçoit vraiment (hook + clés de coût).
const sh = (cwd: string, cmd: string) => execFileSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' });
const GIT = 'git -c user.email=t@t -c user.name=t';
const SUITE = `const o=process.argv.find(x=>x.startsWith('--outputFile=')).slice(13);require('fs').writeFileSync(o,JSON.stringify({testResults:[{name:'t',status:'passed',
assertionResults:[{ancestorTitles:[],title:'x',status:'passed'}]}]}));`;
function sequenceCourte(): string {
  const r = dossierTemp('seq-temoin-');
  const src = join(r, 'projet'); mkdirSync(join(src, 'src'), { recursive: true });
  writeFileSync(join(src, 'suite.cjs'), SUITE); writeFileSync(join(src, 'src', 'app.js'), '1');
  sh(src, `git init -q -b main && git add . && ${GIT} commit -qm base`);
  const d = join(r, 'sequences', 's1'), s = join(r, 'secrets', 'sequences', 's1');
  for (const k of [1, 2]) { mkdirSync(join(d, 'etapes', String(k)), { recursive: true }); writeFileSync(join(d, 'etapes', String(k), 'demande.md'), `demande ${k}`); }
  mkdirSync(s, { recursive: true }); for (const f of ['c1.ts', 'c2.ts', 'reg.ts']) writeFileSync(join(s, f), 'x');
  writeFileSync(join(d, 'sequence.yaml'), `projet: p\nsource: ${src}\nbase: main\ninstall: "true"\ntests: "true"
suite_projet: { vitest_json: "node suite.cjs --outputFile=<sortie>/r-<k>.json", build: "true" }
etapes:
  - { k: 1, lot: L1, demande: etapes/1/demande.md, taille: fonction }
  - { k: 2, lot: L2, demande: etapes/2/demande.md, taille: retouche }\n`);
  writeFileSync(join(s, 'sequence-secrets.yaml'), 'caches:\n  1: { fichiers: [c1.ts], commande: v1 }\n  2: { fichiers: [c2.ts], commande: v2 }\nregression: { a_partir_de: 2, fichiers: [reg.ts], commande: vr }\n');
  writeFileSync(join(r, 'bras.yaml'), YAML_A + YAML_T);
  return r;
}

describe('séquence courte : témoin contre A (L946)', () => {
  it('les deux bras jouent chaque étape ; aucun contournement R31 pour le témoin malgré ses clés de coût', () => {
    reglagesUtilisateur();
    const r = sequenceCourte(); let n = 0;
    const exec: Executeur = (args, o) => {
      const p = valeur(args, '-p'), j = /dans (\S+\.json)/.exec(p);
      if (j) {
        const meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
        writeFileSync(j[1], JSON.stringify(j[1].endsWith('meca.json') ? { X: meca, Y: meca, remplaces: [] }
          : { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'na', raisons: '' }));
        return { stdout: JSON.stringify({ session_id: 'j', total_cost_usd: 0, modelUsage: {} }), code: 0 };
      }
      const c = o.cwd, nom = `${c.slice(-2)}-${/demande (\d)/.exec(p)![1]}`;
      writeFileSync(join(c, 'src', `${nom}.js`), 'v'); sh(c, `git add -A && ${GIT} commit -qm ${nom}`);
      const s = `s${++n}`;
      return { stdout: [args.includes('--agents') ? INIT_TEMOIN.replace('"t1"', `"${s}"`) : '', result(s)].join('\n'), code: 0 };
    };
    const res = passageSequences({ racine: r, id: 's1', ref: 'A', cand: 'T', juge: 'opus', exec, maintenant: new Date('2026-12-08T13:00:00Z'),
      empreinte: 'e1', home: r, out: () => {}, pret: () => null, jscpd: ['false'], tirage: () => 0 }, 1)[0];
    expect(res.clones).toEqual({ c1: 'A', c2: 'T' });
    for (const b of ['A', 'T']) {
      expect(res.etapes[b]).toHaveLength(2);
      for (const e of res.etapes[b]) { expect(e.mesure.echec).toBeNull(); expect(e.fuites.filter((f) => f.startsWith('contournement'))).toEqual([]); }
    }
  });
});
