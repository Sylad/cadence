// L1312 : une session de cadence run ne charge que ce qu'elle utilise. Tout se lit sur les arguments RÉELLEMENT passés à `claude` par executerRun et
// repondreRun, et sur les fichiers qu'ils désignent. Formes reprises de vraies sources : `.claude.json` (mcpServers, projects.<dépôt>.mcpServers) écrit par
// `claude mcp add`, `.mcp.json` à plat d'un plugin, commandes rangées en sous-dossier (`sous:x`), relevées sur Claude Code 2.1.358
// (docs/mesures/socle-run-2026-11-28.md, « L1312 »). Toute la configuration est jetable (CLAUDE_CONFIG_DIR temporaire).
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateConfig } from '../../src/config/config-set.js';
import { OUTILS_AU_CHOIX, OUTILS_DE_BASE, SKILLS_INTEGRES } from '../../scripts/chargement-session.mjs';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { OUTILS_DU_LEAD } from '../src/socle.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const ecrire = (f: string, t: string) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };
const valeur = (a: string[], o: string) => a[a.indexOf(o) + 1];
interface Vu { args: string[]; outils: string[]; mcp: Record<string, unknown> | null; mode?: number; reglages: Record<string, unknown>; env: NodeJS.ProcessEnv }
/** Ce qu'une session a reçu, lu pendant qu'elle tourne : les fichiers partent avec le worktree d'un run intégré. */
function voir(args: string[], env: NodeJS.ProcessEnv): Vu {
  const f = args.includes('--mcp-config') ? valeur(args, '--mcp-config') : null;
  return { args, outils: valeur(args, '--tools').split(','), mcp: f ? JSON.parse(readFileSync(f, 'utf8')).mcpServers : null, ...(f ? { mode: statSync(f).mode & 0o777 } : {}),
    reglages: JSON.parse(readFileSync(valeur(args, '--settings'), 'utf8')), env };
}
/** Le chargement seul : ce qui doit rester le même d'un tour à l'autre. */
const chargement = (v: Vu) => ({ apres: v.args.slice(v.args.indexOf('--output-format')), mcp: v.mcp, reglages: v.reglages });
const commiteTout = (repo: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'config'); };
/** Un dépôt dont cadence.yaml porte `session` sous run.session. */
function projet(session = '', fichiers: Record<string, string> = {}): string {
  const repo = depot();
  if (session) writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nrun:\n  session:\n${session.split('\n').map((l) => `    ${l}`).join('\n')}\n`);
  for (const [f, t] of Object.entries(fichiers)) ecrire(join(repo, f), t);
  if (session || Object.keys(fichiers).length) commiteTout(repo);
  return repo;
}
function jouer(repo: string, plus: Partial<Parameters<typeof executerRun>[0]> = {}): { vu: Vu; e: Etat } {
  let vu: Vu | undefined;
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([(cwd, a, env) => { vu = voir(a, env); commite('fait.txt')(cwd); }]), out: () => {}, ...plus });
  expect(e.etat, e.detail).toBe('integre');
  return { vu: vu!, e };
}
/** Refusé avant toute session : ni worktree, ni branche, ni réglages, ni état laissés. */
function refuseSansReste(repo: string, message: string | RegExp): void {
  let appels = 0;
  expect(() => executerRun({ repo, demande: 'x', exec: fauxClaude([() => { appels++; }]), out: () => {} })).toThrow(message);
  expect(appels).toBe(0);
  expect(git(repo, 'branch', '--list', 'cadence/run-*')).toBe('');
  expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  const runs = join(dirname(repo), '.cadence-run');
  expect(existsSync(runs) ? readdirSync(runs).filter((f) => /reglages|\.json$/.test(f)) : []).toEqual([]);
}

describe('L1312 : ce que charge une session de cadence run', () => {
  const avant = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CADENCE_HOME: process.env.CADENCE_HOME };
  let conf = '', plugin = '';
  beforeEach(() => {
    conf = dossierTemp('claude-conf-'); plugin = dossierTemp('plugin-playwright-');
    ecrire(join(conf, 'CLAUDE.md'), 'Règles de l\'utilisateur : pour un écran, charge le skill `interface-utilisable`.\n');
    // dossier-a : son en-tête déclare un autre nom ; Claude Code le nomme d'après son dossier
    ecrire(join(conf, 'skills', 'dossier-a', 'SKILL.md'), '---\nname: nom-declare\ndescription: x\n---\n');
    ecrire(join(conf, 'skills', 'interface-utilisable', 'SKILL.md'), '---\nname: interface-utilisable\ndescription: x\n---\n');
    ecrire(join(conf, 'commands', 'sous', 'bilan.md'), 'Bilan.\n');
    ecrire(join(conf, '.claude.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://docs.invalid/mcp', headers: { Authorization: 'Bearer SECRET-DOCS' } }, nuage: { command: 'nuage' } } }));
    ecrire(join(plugin, '.mcp.json'), JSON.stringify({ playwright: { command: 'npx', args: ['@playwright/mcp@latest', '--config', '${CLAUDE_PLUGIN_ROOT}/pw.json'] } }));
    ecrire(join(conf, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'playwright@claude-plugins-official': [{ scope: 'user', installPath: plugin }] } }));
    ecrire(join(conf, 'settings.json'), JSON.stringify({ enabledPlugins: { 'playwright@claude-plugins-official': true }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] } }));
    process.env.CLAUDE_CONFIG_DIR = conf; process.env.CADENCE_HOME = dossierTemp('cadence-home-');
  });
  afterEach(() => { for (const [k, v] of Object.entries(avant)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

  it('critère 1, par défaut : les seuls outils de lecture, d\'écriture, Bash et Agent, aucun serveur MCP, aucun skill, même cité par la demande ou un CLAUDE.md', () => {
    const { vu } = jouer(projet(), { demande: 'Crée fait.txt avec le skill interface-utilisable' });
    expect(vu.outils).toEqual(['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'Agent']);
    expect(vu.args).toContain('--strict-mcp-config');
    expect(vu.args).not.toContain('--mcp-config');
    expect(vu.args).toContain('--disable-slash-commands');
    expect(vu.reglages.skillOverrides).toBeUndefined();
  });

  it('le prompt suit -p et une option suit chaque liste : --tools et --mcp-config n\'avalent ni le prompt ni rien d\'autre', () => {
    const { vu } = jouer(projet('keepMcpServers: [docs]\nkeepSkills: [dossier-a]'));
    expect(vu.args[0]).toBe('-p');
    expect(vu.args[1]).toContain('Crée fait.txt');
    for (const o of ['--tools', '--mcp-config', '--disallowedTools', '--settings']) expect(vu.args[vu.args.indexOf(o) + 2], o).toMatch(/^--/);
  });

  it('critère 2, keepTools : ajoutés aux outils de base ; un nom inconnu, un outil du lead, Skill ou un outil MCP refusés en citant la clé, par le run et la validation', () => {
    expect(jouer(projet('keepTools: [WebSearch, Read, WebFetch]')).vu.outils).toEqual([...OUTILS_DE_BASE, 'WebSearch', 'WebFetch']);
    const yaml = join(dossierTemp('valide-'), 'cadence.yaml');
    for (const o of ['WebSerch', 'Skill', 'mcp__docs', 'websearch', ...OUTILS_DU_LEAD]) {
      const attendu = `run.session.keepTools : outil inconnu « ${o} » (attendu : ${OUTILS_AU_CHOIX.join(', ')} ;`;
      writeFileSync(yaml, `run:\n  session:\n    keepTools: [${o}]\n`);
      expect(() => validateConfig(yaml, dirname(yaml))).toThrow(attendu);
    }
    refuseSansReste(projet('keepTools: [WebSerch]'), 'run.session.keepTools : outil inconnu « WebSerch »');
  });

  it('critère 2, keepSkills : l\'outil Skill revient, tous les autres skills et commandes sont coupés par leur nom de dossier, ceux du projet et de Claude Code compris', () => {
    const repo = projet('keepSkills: [dossier-a, sous:bilan]', { '.claude/skills/du-projet/SKILL.md': '---\nname: du-projet\ndescription: x\n---\n', '.claude/commands/cmd.md': 'x\n' });
    const { vu } = jouer(repo);
    expect(vu.outils).toEqual([...OUTILS_DE_BASE, 'Skill']);
    expect(vu.args).not.toContain('--disable-slash-commands');
    expect(vu.reglages.skillOverrides).toEqual(Object.fromEntries(['interface-utilisable', 'du-projet', 'cmd', ...SKILLS_INTEGRES].map((n) => [n, 'off'])));
  });

  it('critère 2 : un skill inconnu, dont le nom déclaré dans l\'en-tête, est refusé en citant la clé et les noms trouvés ; le remède (le nom du dossier) passe', () => {
    refuseSansReste(projet('keepSkills: [nom-declare]'), /cadence\.yaml : run\.session\.keepSkills : skill inconnu « nom-declare » \(trouvés : .*\bdossier-a\b.*le nom est celui du dossier/);
    jouer(projet('keepSkills: [dossier-a]'));
    jouer(projet('keepSkills: [code-review]'));
  });

  it('critère 2, keepMcpServers : le seul serveur nommé, sa définition dans un fichier 0400, son secret ni dans les arguments ni dans l\'état', () => {
    const { vu, e } = jouer(projet('keepMcpServers: [docs]'));
    expect(vu.mcp).toEqual({ docs: { type: 'http', url: 'https://docs.invalid/mcp', headers: { Authorization: 'Bearer SECRET-DOCS' } } });
    expect(vu.mode).toBe(0o400);
    expect(vu.args).toContain('--strict-mcp-config');
    expect(vu.outils).toEqual([...OUTILS_DE_BASE, 'ToolSearch']);
    expect(vu.reglages.deniedMcpServers).toBeUndefined(); // il bloquerait aussi un serveur de --mcp-config
    expect(JSON.stringify(vu.args) + readFileSync(e.fichier, 'utf8')).not.toContain('SECRET-DOCS');
    expect(existsSync(dirname(valeur(vu.args, '--mcp-config')))).toBe(false); // parti avec le worktree du run intégré
  });

  it('critère 2 : un serveur se trouve en portée locale du dépôt, au .mcp.json du projet, chez l\'utilisateur, puis dans un plugin gardé ; le premier gagne', () => {
    const repo = projet('keepMcpServers: [docs, base, playwright]', { '.mcp.json': JSON.stringify({ mcpServers: { base: { command: 'du-projet' }, docs: { command: 'du-projet' } } }) });
    const etat = JSON.parse(readFileSync(join(conf, '.claude.json'), 'utf8'));
    writeFileSync(join(conf, '.claude.json'), JSON.stringify({ ...etat, projects: { [repo]: { mcpServers: { base: { command: 'local' } } }, '/ailleurs': { mcpServers: { docs: { command: 'autre-projet' } } } } }));
    expect(jouer(repo).vu.mcp).toEqual({ base: { command: 'local' }, docs: { command: 'du-projet' },
      playwright: { command: 'npx', args: ['@playwright/mcp@latest', '--config', `${plugin}/pw.json`] } });
  });

  it('critère 2 : un serveur inconnu est refusé avant tout worktree, en citant la clé, les noms trouvés et où ils ont été cherchés', () => {
    refuseSansReste(projet('keepMcpServers: [doc]'), /cadence\.yaml : run\.session\.keepMcpServers : serveur MCP inconnu « doc » \(trouvés : docs, nuage, playwright ; cherchés dans \.mcp\.json/);
  });

  it('un serveur déclaré dans un .mcp.json non commité : présent dans l\'arbre principal, absent du worktree, refusé sans rien laisser', () => {
    const repo = projet('keepMcpServers: [base]');
    ecrire(join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { base: { command: 'x' } } }));
    refuseSansReste(repo, 'run.session.keepMcpServers : serveur MCP inconnu « base »');
    refuseSansReste(repo, `il est dans l'arbre de ${repo}, pas dans le commit dont part le run : commite-le`);
    refuseSansReste(repo, `${join(repo, 'cadence.yaml')} : `); // le fichier du dépôt, pas celui d'un worktree déjà retiré
    commiteTout(repo);
    expect(jouer(repo).vu.mcp).toEqual({ base: { command: 'x' } });
  });
  it('un skill du projet non commité : même refus, même remède, et le commit le lève', () => {
    const repo = projet('keepSkills: [maison]');
    ecrire(join(repo, '.claude', 'skills', 'maison', 'SKILL.md'), '---\nname: maison\ndescription: x\n---\n');
    refuseSansReste(repo, /skill inconnu « maison ».*pas dans le commit dont part le run : commite-le/);
    commiteTout(repo);
    expect(jouer(repo).vu.outils).toContain('Skill');
  });
  it('un .mcp.json ou un .claude.json mal formé est nommé, sans citer son contenu ; sans serveur gardé, il ne gêne pas', () => {
    refuseSansReste(projet('keepMcpServers: [base]', { '.mcp.json': '{ "mcpServers": { "base": SECRET } }' }), /\.mcp\.json : JSON mal formé(?!.*SECRET)/);
    expect(jouer(projet('', { '.mcp.json': '{ SECRET' })).e.etat).toBe('integre');
    writeFileSync(join(conf, '.claude.json'), '{ SECRET');
    refuseSansReste(projet('keepMcpServers: [docs]'), /\.claude\.json : JSON mal formé(?!.*SECRET)/);
  });
  it('critère 3 : la session change ou retire .mcp.json et run.loop, le tour suivant reçoit les définitions et les agents du lancement', () => {
    ecrire(join(conf, 'agents', 'code-reviewer.md'), '---\nname: cadence:code-reviewer\n---\n');
    for (const apres of ['{ "mcpServers": { "base": { "command": "APRES" } } }', null]) {
      const repo = projet('freshFix: false\nkeepMcpServers: [base]', { '.mcp.json': '{ "mcpServers": { "base": { "command": "AVANT" } } }' }), vus: Vu[] = [];
      writeFileSync(join(repo, 'cadence.yaml'), `${readFileSync(join(repo, 'cadence.yaml'), 'utf8')}  loop: true\n`);
      commiteTout(repo);
      executerRun({ repo, demande: 'Crée fait.txt', out: () => {}, exec: fauxClaude([
        (cwd, a, env) => {
          vus.push(voir(a, env));
          if (apres) writeFileSync(join(cwd, '.mcp.json'), apres); else unlinkSync(join(cwd, '.mcp.json'));
          writeFileSync(join(cwd, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\n');
          commiteTout(cwd);
        },
        (cwd, a, env) => { vus.push(voir(a, env)); commite('fait.txt')(cwd); }]) });
      expect(vus).toHaveLength(2);
      expect(vus[0].mcp).toEqual({ base: { command: 'AVANT' } });
      expect(vus[0].reglages).not.toHaveProperty('permissions'); // l'agent de la boucle n'est pas refusé
      expect(chargement(vus[1])).toEqual(chargement(vus[0]));
    }
  });

  it('critère 3 : le tour de correction (session neuve ou reprise) part avec les options du premier tour, même si la session a changé cadence.yaml entre-temps', () => {
    for (const freshFix of [true, false]) {
      const repo = projet(`keepMcpServers: [docs]\nkeepSkills: [dossier-a]\nkeepTools: [WebSearch]\nfreshFix: ${freshFix}`), vus: Vu[] = [];
      const e = executerRun({ repo, demande: 'Crée fait.txt', out: () => {}, exec: fauxClaude([
        (cwd, a, env) => { vus.push(voir(a, env)); writeFileSync(join(cwd, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nrun:\n  session:\n    freshFix: ${!freshFix}\n    bashOutputMax: 20000\n`); commite('autre.txt')(cwd); },
        (cwd, a, env) => { vus.push(voir(a, env)); commite('fait.txt')(cwd); }]) });
      expect(e.etat, e.detail).toBe('integre');
      expect(vus).toHaveLength(2);
      expect(vus[1].args.includes('--resume')).toBe(!freshFix);
      expect(chargement(vus[1])).toEqual(chargement(vus[0]));
    }
  });

  it('critère 3 : --reponse part avec les options du premier tour ; un état écrit avant L1312 lit le cadence.yaml du worktree', () => {
    for (const ancien of [false, true]) {
      const repo = projet('keepMcpServers: [docs]\nkeepTools: [WebSearch]'), vus: Vu[] = [];
      const e = executerRun({ repo, demande: 'Crée fait.txt', out: () => {}, exec: fauxClaude([(cwd, a, env) => { vus.push(voir(a, env)); writeFileSync(`${cwd}.question.md`, 'Quoi ?'); }]) });
      expect(e.etat).toBe('attente');
      expect(e.chargement).toMatchObject({ keepMcpServers: ['docs'], keepTools: ['WebSearch'] });
      if (ancien) { const lu = JSON.parse(readFileSync(e.fichier, 'utf8')); delete lu.chargement; writeFileSync(e.fichier, JSON.stringify(lu)); }
      else writeFileSync(join(e.worktree, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\n');
      const f = repondreRun(e.id, repo, 'fait', { out: () => {}, exec: fauxClaude([(cwd, a, env) => { vus.push(voir(a, env)); commite('fait.txt')(cwd); }]) });
      expect(f.etat, f.detail).toBe('integre');
      expect(vus[1].args).toContain('--resume');
      expect(chargement(vus[1])).toEqual(chargement(vus[0]));
    }
  });

  it('un serveur gardé retiré de la machine entre deux tours : la reprise échoue en le nommant, elle ne part pas avec d\'autres options', () => {
    const repo = projet('keepMcpServers: [docs]'); let appels = 0;
    const e = executerRun({ repo, demande: 'x', out: () => {}, exec: fauxClaude([(cwd) => { writeFileSync(`${cwd}.question.md`, 'Quoi ?'); }]) });
    const etat = readFileSync(join(conf, '.claude.json'), 'utf8');
    writeFileSync(join(conf, '.claude.json'), '{}');
    const f = repondreRun(e.id, repo, 'va', { out: () => {}, exec: fauxClaude([() => { appels++; }]) });
    expect(f.etat).toBe('echec');
    expect(f.detail).toContain('run.session.keepMcpServers : serveur MCP inconnu « docs » (trouvés : playwright ;');
    expect(appels).toBe(0);
    writeFileSync(join(conf, '.claude.json'), etat); // remis : la même reprise passe
    expect(repondreRun(e.id, repo, 'va', { out: () => {}, exec: fauxClaude([commite('fait.txt')]) }).etat).toBe('integre');
  });

  // L1312 (revue du 31-12, défaut 2) : chaque nom gardé est revérifié avant chaque session, un skill comme un serveur MCP.
  const skillDe = (dossier: string, nom: string) => join(dossier, 'skills', nom, 'SKILL.md');
  for (const [quoi, nom, fichier] of [
    ['un skill de l\'utilisateur', 'dossier-a', () => skillDe(conf, 'dossier-a')],
    ['une commande de l\'utilisateur', 'sous:bilan', () => join(conf, 'commands', 'sous', 'bilan.md')],
    ['un skill d\'un plugin gardé', 'playwright:piloter', () => skillDe(plugin, 'piloter')],
  ] as const) {
    it(`${quoi} gardé puis retiré de la machine entre deux tours : la reprise échoue en le nommant, elle ne part pas sans lui`, () => {
      ecrire(skillDe(plugin, 'piloter'), '---\nname: piloter\ndescription: x\n---\n');
      const repo = projet(`keepSkills: ['${nom}']`); let appels = 0;
      const e = executerRun({ repo, demande: 'x', out: () => {}, exec: fauxClaude([(cwd) => { writeFileSync(`${cwd}.question.md`, 'Quoi ?'); }]) });
      expect(e.etat, e.detail).toBe('attente');
      const contenu = readFileSync(fichier(), 'utf8');
      unlinkSync(fichier());
      const f = repondreRun(e.id, repo, 'va', { out: () => {}, exec: fauxClaude([() => { appels++; }]) });
      expect(f.etat).toBe('echec');
      expect(f.detail).toContain(`run.session.keepSkills : skill inconnu « ${nom} »`);
      expect(appels).toBe(0);
      writeFileSync(fichier(), contenu); // remis : la même reprise passe
      expect(repondreRun(e.id, repo, 'va', { out: () => {}, exec: fauxClaude([commite('fait.txt')]) }).etat).toBe('integre');
    });
  }

  it('un skill gardé retiré de la machine pendant le premier tour : la correction après porte rouge ne part pas sans lui', () => {
    for (const freshFix of [true, false]) {
      ecrire(skillDe(conf, 'dossier-a'), '---\nname: dossier-a\ndescription: x\n---\n');
      let appels = 0;
      const e = executerRun({ repo: projet(`keepSkills: [dossier-a]\nfreshFix: ${freshFix}`), demande: 'Crée fait.txt', out: () => {}, exec: fauxClaude([
        (cwd) => { unlinkSync(skillDe(conf, 'dossier-a')); commite('autre.txt')(cwd); },
        () => { appels++; }]) });
      expect(e.etat).toBe('echec');
      expect(e.detail).toContain('run.session.keepSkills : skill inconnu « dossier-a »');
      expect(appels).toBe(0);
    }
  });

  it('un skill ou une commande du projet que la session retire elle-même : le tour suivant part, comme pour un .mcp.json qu\'elle change', () => {
    for (const [nom, fichier] of [['maison', '.claude/skills/maison/SKILL.md'], ['sous:outil', '.claude/commands/sous/outil.md']]) {
      const vus: Vu[] = [];
      const e = executerRun({ repo: projet(`keepSkills: ['${nom}']`, { [fichier]: '---\ndescription: x\n---\n' }), demande: 'Crée fait.txt', out: () => {}, exec: fauxClaude([
        (cwd, a, env) => { vus.push(voir(a, env)); git(cwd, 'rm', '-q', fichier); commiteTout(cwd); },
        (cwd, a, env) => { vus.push(voir(a, env)); commite('fait.txt')(cwd); }]) });
      expect(e.etat, e.detail).toBe('integre');
      expect(vus).toHaveLength(2);
      expect(vus[1].outils).toContain('Skill');
    }
  });

  describe('critère 4 : chaque garde reste, sur les arguments réellement passés', () => {
    const lancer = (session = '') => jouer(projet(session, { 'CLAUDE.md': 'Règles du projet.\n', '.cadence/connaissances.md': '# Connaissances\n\n- Piège vécu : PIEGE-UNIQUE.\n', 'maquette.md': 'Maquette.\n' }),
      { complet: true, pieces: ['maquette.md'] });

    it('hooks du projet et de l\'utilisateur : ni --bare, ni --setting-sources, ni --safe-mode, ni disableAllHooks', () => {
      const { vu } = lancer();
      for (const o of ['--bare', '--setting-sources', '--safe-mode']) expect(vu.args.some((x) => x.startsWith(o)), o).toBe(false);
      expect(vu.reglages).not.toHaveProperty('disableAllHooks');
      expect(vu.reglages).not.toHaveProperty('allowManagedHooksOnly');
      expect(vu.env.CLAUDE_CONFIG_DIR).toBe(conf);
    });
    it('CLAUDE.md de l\'utilisateur et du projet : non exclus, prompt système non remplacé', () => {
      const { vu, e } = lancer(), exclus = (vu.reglages.claudeMdExcludes ?? []) as string[];
      expect(exclus).not.toContain(join(conf, 'CLAUDE.md'));
      expect(exclus.filter((f) => f.startsWith(e.worktree))).toEqual([]);
      expect(vu.args.some((x) => /^--(append-)?system-prompt/.test(x))).toBe(false);
    });
    it('connaissances.md : dans le prompt', () => { expect(lancer().vu.args[1]).toContain('PIEGE-UNIQUE'); });
    it('pièces : nommées dans le prompt et données au hook de lecture obligatoire', () => {
      const { vu } = lancer();
      expect(vu.args[1]).toContain('maquette.md');
      expect(JSON.parse(vu.env.CADENCE_PIECES!).map((p: string) => basename(p))).toContain('maquette.md');
      expect(JSON.stringify(vu.reglages.hooks)).toContain('lecture-obligatoire.mjs');
    });
    it('gardes de Bash et d\'écriture : premier plan, captures, hôte et refus de cadence dans les hooks ; push, publication et cluster interdits', () => {
      for (const session of ['', 'keepTools: [WebSearch]\nkeepSkills: [dossier-a]\nkeepMcpServers: [docs]']) {
        const { vu } = lancer(session), hooks = JSON.stringify((vu.reglages.hooks as { PreToolUse: unknown[] }).PreToolUse);
        for (const h of ['premier-plan.mjs', 'captures-hors-depot.mjs', 'commandes-hote.mjs', 'cadence-permise.mjs']) expect(hooks, h).toContain(h);
        const interdits = valeur(vu.args, '--disallowedTools').split(',');
        expect(interdits).toEqual(expect.arrayContaining(['Bash(git push:*)', 'Bash(npm publish:*)', 'Bash(kubectl:*)', 'Bash(helm:*)', ...OUTILS_DU_LEAD]));
        expect(vu.env.KUBECONFIG).toBe('/dev/null');
      }
    });
  });

  it('critère 5 : un lot visible garde Bash pour Playwright ; run.session.keepMcpServers: [playwright] lui rend le serveur du plugin', () => {
    expect(jouer(projet()).vu.outils).toContain('Bash');
    expect(Object.keys(jouer(projet('keepMcpServers: [playwright]')).vu.mcp!)).toEqual(['playwright']);
  });
});
