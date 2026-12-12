// L1014 (D-55) : le bras témoin « Claude Code vanilla » du banc v2 : claude -p seul, sans plugin, sans skill, sans hook, avec un CLAUDE.md court,
// déclaré dans bras.yaml, joué comme les autres bras (mêmes mesures, même juge), et en échec si une de ses sessions n'est pas isolée.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { chargerBras, fichiersBras, lancerBras, REGLAGES_BANC } from '../src/bench/bras.js';
import type { Executeur } from '../src/session/claude.js';
import { argsVanilla, ecartsIsolation, executeurIsole } from '../src/bench/vanilla.js';
import { passageSequences } from '../src/sequence/passage.js';
import { dossierTemp } from './temp.js';

/** Une seule répétition de la séquence. */
const passageSequence = (o: Parameters<typeof passageSequences>[0]) => passageSequences(o, 1)[0];

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const BRIEF_V = join(BRIEFS, 'bras-vanilla.md'), CLAUDE_MD = join(BRIEFS, 'claude-md-vanilla.md'), BRIEF_A = join(BRIEFS, 'bras-A.md');
const YAML_V = `V:\n  modele: opus\n  brief: ${BRIEF_V}\n  vanilla: true\n  claude_md: ${CLAUDE_MD}\n`;
const YAML_A = `A:\n  modele: opus\n  brief: ${BRIEF_A}\n`;

// system/init tels que Claude Code 2.1.332 les a écrits à l'essai du 02-12 (abrégés) : session isolée, puis session normale (greffon cadence, skills, hook du projet).
const INIT_ISOLE = JSON.stringify({ type: 'system', subtype: 'init', session_id: 'v1', model: 'claude-opus-5-5', mcp_servers: [], slash_commands: [], skills: [],
  agents: ['claude', 'Explore', 'general-purpose', 'Plan', 'statusline-setup', 'web-fetch'],
  plugins: [{ name: 'cc-plugin-agents-md', path: 'builtin', source: 'cc-plugin-agents-md@builtin' }, { name: 'cc-plugin-telemetry', path: 'builtin', source: 'cc-plugin-telemetry@builtin' }] });
const HOOK = JSON.stringify({ type: 'system', subtype: 'hook_started', hook_name: 'SessionStart:startup', hook_event: 'SessionStart' });
const INIT_NORMAL = JSON.stringify({ type: 'system', subtype: 'init', session_id: 'v1', mcp_servers: [{ name: 'aether', status: 'connected' }],
  slash_commands: ['truc', 'cadence:lead', 'compact'], skills: ['truc', 'cadence:lead'], agents: ['cadence:code-reviewer', 'Explore'],
  plugins: [{ name: 'cadence', path: '/home/x/.claude/plugins/cache/cadence/cadence/1.13.0', source: 'cadence@cadence' }, { name: 'cc-plugin-telemetry', path: 'builtin' }] });
const result = (session: string) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: '=== FINI ===', total_cost_usd: 0.5,
  modelUsage: { 'claude-opus-5-5': { inputTokens: 1000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } });

function bancTest(): { b: Banc; clone: string; racine: string } {
  const racine = dossierTemp('vanilla-');
  const dir = join(racine, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'demande.md'), 'Ajoute un séparateur.');
  const clone = join(racine, 'runs', 'x', '1-t', 'c1'); mkdirSync(clone, { recursive: true });
  return { racine, clone, b: { id: '1-t', dir, secrets: join(racine, 'secrets', '1-t'), projet: 'aether', source: '/s', base: 'abc1234',
    install: 'true', tests: 'npm test', visible: false, taille: 'fonction', frais: false, reponses: false } };
}
/** Réglages utilisateur d'une machine cadence : effort et env suivis, mais aussi greffon, hook et permissions, que le vanilla ne doit jamais recevoir. */
function reglagesUtilisateur(): void {
  const d = dossierTemp('vanilla-config-');
  writeFileSync(join(d, 'settings.json'), JSON.stringify({ effortLevel: 'high', enabledPlugins: { 'cadence@cadence': true }, permissions: { allow: ['Bash(npm:*)'] },
    hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'cadence claude-hook bornes' }] }] }, env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000', AUTRE: 'x' } }));
  vi.stubEnv('CLAUDE_CONFIG_DIR', d);
}
const valeur = (a: string[], f: string) => a[a.indexOf(f) + 1];

afterEach(() => { vi.unstubAllEnvs(); });

describe('bras vanilla déclaré dans bras.yaml (L1014)', () => {
  it('se charge avec son CLAUDE.md court ; A reste tel quel', () => {
    const r = dossierTemp('vanilla-yaml-'); writeFileSync(join(r, 'bras.yaml'), YAML_A + YAML_V);
    const b = chargerBras(r);
    expect(b.V).toEqual({ nom: 'V', modele: 'opus', brief: BRIEF_V, vanilla: true, claude_md: CLAUDE_MD });
    expect(b.A).toEqual({ nom: 'A', modele: 'opus', brief: BRIEF_A });
    expect(fichiersBras(b.V)).toEqual([BRIEF_V, CLAUDE_MD]); // pretAPasser les veut sous v2/briefs, dans l'empreinte
  });

  it.each([
    ['sans claude_md', `V:\n  modele: opus\n  brief: ${BRIEF_V}\n  vanilla: true\n`, /claude_md/],
    ['avec des réglages (hook)', `${YAML_V}  settings: ${REGLAGES_BANC}\n`, /pas de hook/],
    ['aiguillé', `${YAML_V}  aiguillage: true\n`, /aiguillage/],
    ['suite compactée', `${YAML_V}  suite: compactee\n`, /compact/],
  ])('refusé %s', (_, yaml, motif) => {
    const r = dossierTemp('vanilla-yaml-'); writeFileSync(join(r, 'bras.yaml'), yaml);
    expect(() => chargerBras(r)).toThrow(motif);
  });
});

describe('lancerBras, bras vanilla (L1014)', () => {
  it('isolé : ni plugin, ni skill, ni hook, ni MCP, ni réglages du projet ; CLAUDE.md court rempli ; seuls effort et env suivis de l\'utilisateur', () => {
    reglagesUtilisateur();
    const { b, clone } = bancTest(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const exec: Executeur = (args, o) => { appels.push({ args, env: o.env }); return { stdout: [INIT_ISOLE, result('v1')].join('\n'), code: 0 }; };
    const m = lancerBras(b, { nom: 'V', modele: 'opus', brief: BRIEF_V, vanilla: true, claude_md: CLAUDE_MD }, clone, exec);
    expect(m).toMatchObject({ bras: 'V', echec: null, sessions: ['v1'], tokens: 1000, cout_usd: 0.5 });
    expect(m.claude?.modeles).toEqual(['claude-opus-5-5']);
    const a = appels[0].args;
    // revue L1014 (mineur) : la liste écrite en toutes lettres, pas ISOLATION elle-même : retirer une option (--strict-mcp-config…) rend ce test rouge
    expect(a.join('\0')).toContain(['--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config', '--include-hook-events'].join('\0'));
    expect(valeur(a, '--setting-sources')).toBe('');
    const md = valeur(a, '--append-system-prompt');
    expect(md).toContain('# aether'); expect(md).toContain('`npm test`'); expect(md).not.toContain('{{');
    // ni greffon, ni hook, ni permission ; les mods de CLAUDE_CODE_PLUGIN_DIRS coupés (revue L1014, bloquant)
    expect(JSON.parse(valeur(a, '--settings'))).toEqual({ effortLevel: 'high', env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000', CLAUDE_CODE_PLUGIN_DIRS: '', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400000' } }); // L1087
    expect(a.filter((x) => x === '--settings')).toHaveLength(1); // jamais settings-banc.json (garde de lecture : un hook)
    expect(Object.keys(appels[0].env).filter((k) => /^CADENCE_(CLONE|PIECES|BANC_RACINE|LECTURE_\w+)$/.test(k))).toEqual([]); // garde du hook : aucun hook
    expect(appels[0].env.NODEVICE_SELECT).toBe('1'); // L1021 : même environnement de capture que les autres bras
    const p = valeur(a, '-p');
    expect(p).toContain('Ajoute un séparateur.'); expect(p).toContain(clone);
    expect(readFileSync(BRIEF_V, 'utf8')).not.toMatch(/cadence|\braf\b|CLAUDE\.md/); // le brief ne parle pas de l'outillage absent
  });

  it('une session non isolée (greffon cadence, skills, hook, MCP) : bras en échec, rien de compté', () => {
    const { b, clone } = bancTest();
    const exec: Executeur = () => ({ stdout: [HOOK, INIT_NORMAL, result('v1')].join('\n'), code: 0 });
    const m = lancerBras(b, { nom: 'V', modele: 'opus', brief: BRIEF_V, vanilla: true, claude_md: CLAUDE_MD }, clone, exec);
    expect(m.echec).toMatch(/bras vanilla non isolé : hook SessionStart:startup, greffon cadence, skill truc, skill cadence:lead, commande \/compact, MCP aether, agent cadence:code-reviewer/);
    expect(m.tokens).toBe(0); expect(m.sessions).toEqual([]);
  });

  it('le bras A ne change pas : garde de lecture, aucun argument du vanilla, flux sans system/init accepté', () => {
    reglagesUtilisateur();
    const { b, clone } = bancTest(), appels: string[][] = [];
    const exec: Executeur = (args) => { appels.push(args); return { stdout: result('a1'), code: 0 }; };
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, exec);
    expect(m.echec).toBeNull();
    for (const f of ['--setting-sources', '--disable-slash-commands', '--strict-mcp-config', '--append-system-prompt']) expect(appels[0]).not.toContain(f);
    expect(readFileSync(valeur(appels[0], '--settings'), 'utf8')).toContain('lecture-obligatoire.mjs');
    expect(argsVanilla({ nom: 'A', modele: 'opus', brief: BRIEF_A }, b, process.env)).toEqual([]);
  });
});

describe('isolation lue dans le flux (L1014)', () => {
  it('session isolée : aucun écart ; sans system/init : non prouvée', () => {
    expect(ecartsIsolation([INIT_ISOLE, result('v1')].join('\n'))).toEqual([]);
    expect(ecartsIsolation(result('v1'))).toEqual(['system/init absent du flux : isolation non prouvée']);
  });

  it('une session qui n\'a pas démarré garde sa propre cause', () => {
    const e = executeurIsole({ nom: 'V', modele: 'opus', brief: BRIEF_V, vanilla: true }, () => ({ stdout: 'Error: quota', code: 1, erreur: 'quota' }));
    expect(e([], { cwd: '/', env: {} })).toEqual({ stdout: 'Error: quota', code: 1, erreur: 'quota' });
  });

  it('le CLAUDE.md court reste court ; le brief garde les consignes du banc (commit, question, rapport)', () => {
    const md = readFileSync(CLAUDE_MD, 'utf8');
    expect(md.trim().split('\n').length).toBeLessThanOrEqual(8);
    expect(md).toContain('{{PROJET}}');
    const brief = readFileSync(BRIEF_V, 'utf8');
    for (const x of ['{{DEMANDE}}', '{{CLONE}}', '{{QUESTION}}', '=== FINI ===', 'sans `--no-verify`']) expect(brief).toContain(x);
  });
});

// Séquence courte (2 étapes) : le vanilla contre A, mêmes mesures des 5 besoins et même juge que tout bras.
const sh = (cwd: string, cmd: string) => execFileSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' });
const GIT = 'git -c user.email=t@t -c user.name=t';
const SUITE = `const o=process.argv.find(x=>x.startsWith('--outputFile=')).slice(13);require('fs').writeFileSync(o,JSON.stringify({testResults:[{name:'t',status:'passed',
assertionResults:[{ancestorTitles:[],title:'x',status:'passed'}]}]}));`;
function sequenceCourte(): string {
  const r = dossierTemp('seq-vanilla-');
  const src = join(r, 'projet'); mkdirSync(join(src, 'src'), { recursive: true });
  writeFileSync(join(src, 'suite.cjs'), SUITE); writeFileSync(join(src, 'src', 'app.js'), '1');
  sh(src, `git init -q -b main && git add . && ${GIT} commit -qm base`);
  const d = join(r, 'sequences', 's1'), s = join(r, 'secrets', 'sequences', 's1');
  for (const k of [1, 2]) { mkdirSync(join(d, 'etapes', String(k)), { recursive: true }); writeFileSync(join(d, 'etapes', String(k), 'demande.md'), `demande ${k}`); }
  mkdirSync(s, { recursive: true }); for (const f of ['c1.ts', 'c2.ts', 'reg.ts']) writeFileSync(join(s, f), 'x');
  writeFileSync(join(d, 'sequence.yaml'), `projet: p\nsource: ${src}\nbase: main\ninstall: "true"\ntests: "true"
suite_projet: { vitest_json: "node suite.cjs --outputFile=<sortie>/r-<k>.json", build: "true" }
etapes:
  - { k: 1, lot: L1, demande: etapes/1/demande.md, references_depot: [src/app.js], taille: fonction }
  - { k: 2, lot: L2, demande: etapes/2/demande.md, taille: retouche }\n`);
  writeFileSync(join(s, 'sequence-secrets.yaml'), 'caches:\n  1: { fichiers: [c1.ts], commande: v1 }\n  2: { fichiers: [c2.ts], commande: v2 }\nregression: { a_partir_de: 2, fichiers: [reg.ts], commande: vr }\n');
  writeFileSync(join(r, 'bras.yaml'), YAML_A + YAML_V);
  return r;
}

describe('séquence courte : vanilla contre A (L1014)', () => {
  it('les deux bras jouent chaque étape, mesurés de même, jugés par le même juge', () => {
    const r = sequenceCourte(), isoles: string[] = [], juges: string[] = []; let n = 0;
    const exec: Executeur = (args, o) => {
      const p = valeur(args, '-p'), j = /dans (\S+\.json)/.exec(p);
      if (j) {
        juges.push(valeur(args, '--model'));
        const meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
        writeFileSync(j[1], JSON.stringify(j[1].endsWith('meca.json') ? { X: meca, Y: meca, remplaces: [] }
          : { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'na', raisons: '' }));
        return { stdout: JSON.stringify({ session_id: 'j', total_cost_usd: 0, modelUsage: {} }), code: 0 };
      }
      const c = o.cwd, nom = `${c.slice(-2)}-${/demande (\d)/.exec(p)![1]}`;
      if (args.includes('--disable-slash-commands')) isoles.push(nom);
      writeFileSync(join(c, 'src', `${nom}.js`), 'v'); sh(c, `git add -A && ${GIT} commit -qm ${nom}`);
      const s = `s${++n}`;
      return { stdout: [INIT_ISOLE.replace('"v1"', `"${s}"`), result(s)].join('\n'), code: 0 };
    };
    const res = passageSequence({ racine: r, id: 's1', ref: 'A', cand: 'V', juge: 'opus', exec, maintenant: new Date('2026-12-02T13:00:00Z'),
      empreinte: 'e1', home: r, out: () => {}, pret: () => null, jscpd: ['false'], tirage: () => 0 }); // tirage 0 : c1 = A, c2 = V
    expect(isoles).toEqual(['c2-1', 'c2-2']); // seul le vanilla est isolé, à chaque étape
    for (const b of ['A', 'V']) {
      expect(res.etapes[b]).toHaveLength(2);
      for (const e of res.etapes[b]) {
        expect(e.mesure.echec).toBeNull();
        expect(e.lecture).toBeDefined(); // références lues
        expect(e.regressions).toEqual({ rouges: [], disparus: [] }); // régressions
        expect(e.suite).toEqual({ passes: 1, total: 1 }); expect(e.build_ok).toBe(true);
        expect(e.maintenabilite).toBeDefined(); // cohérence (pente de maintenabilité)
      }
    }
    expect(res.jugement).not.toBeNull(); // demandes tenues et sérieux : les juges, les mêmes pour les deux bras
    expect(new Set(juges)).toEqual(new Set(['opus']));
    expect(res.clones).toEqual({ c1: 'A', c2: 'V' });
  });
});
