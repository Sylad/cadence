import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { initCadence, run } from '../src/cli.js';
import { validateConfig } from '../src/config/config-set.js';
import { readGardes } from '../src/gardes/gardes-config.js';
import { readLeadArret, readLeadReprise } from '../src/lead/arret.js';
import { readBounds } from '../src/hook/bounds.js';
import { readSessionConfig } from '../src/session/session-config.js';
import { gitRepo, lancer, tempDir, testPackage } from './helpers.js';

// L922/t1 (H10, H11, R3, R4, P1, P11, S2) : cadence init, le socle ; L922/t12 (R1, R2) : les règles de domaine posées à la demande.
const ENV = { RAF_TODAY: '2026-12-10', CADENCE_MAX_SESSIONS: '5', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '300000' };
async function init(cwd: string, args: string[] = [], env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await initCadence(args, { cwd, env: { ...ENV, CADENCE_HOME: tempDir(), CLAUDE_CONFIG_DIR: tempDir(), PATH: '', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-10T09:00:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const lire = (f: string) => readFileSync(f, 'utf8');

describe('L922/t1 — cadence init dans un projet neuf', () => {
  it('raf init, puis cadence.yaml (gardes, échéances, tassement, borne de CLAUDE.md), règles génériques dans CLAUDE.md, tmp/ ignoré', async () => {
    const dir = gitRepo();
    const r = await init(dir, ['--project', 'demo']);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, '.cadence', 'raf.yaml'))).toBe(true);
    expect(lire(join(dir, '.cadence', 'raf.yaml'))).toMatch(/^project: "demo"$/m);
    const yaml = join(dir, 'cadence.yaml');
    expect(r.out).toMatch(/cadence\.yaml : gardes, lead, session, securite, bounds, docs posés/);
    expect(readGardes(yaml).on.size).toBe(6);
    expect(parse(lire(yaml)).gardes).toEqual({ processus: 'on', arret: 'on', heure: 'on', compactage: 'on', modeleAgents: 'on', connexion: 'on' });
    // revue L922/t13 : les échéances en commentaire seulement, aucun arrêt actif ; décommentées, elles se lisent
    expect(parse(lire(yaml)).lead).toBeUndefined();
    expect(readLeadArret(dir)).toBeNull();
    expect(lire(yaml)).toMatch(/^# lead:\n#   arret: "19:30\/20:00"/m);
    writeFileSync(yaml, lire(yaml).replace(/^# lead:\n#   arret: (\S+).*\n#   reprise: (\S+).*$/m, 'lead:\n  arret: $1\n  reprise: $2'));
    expect(readLeadArret(dir)).toEqual([1170, 1200]);
    expect(readLeadReprise(dir)).toBe(360);
    expect(readSessionConfig(yaml).memoire).toEqual({ tasser: true });
    expect(readBounds(yaml)).toEqual([{ paths: ['CLAUDE.md'], lines: 120, tests: [] }]);
    expect(lire(yaml)).toMatch(/^# securite:\n#   commande: npm audit --json/m);
    expect(() => validateConfig(yaml, dir)).not.toThrow();
    const claude = lire(join(dir, 'CLAUDE.md'));
    expect(claude).toMatch(/^# demo\n\n<!-- cadence:regles -->\n## Règles de travail/);
    for (const regle of ['Besoin d\'abord, mécanisme ensuite', 'Registre des demandes', 'raf demande new', 'Temporaires hors du dépôt', 'CLAUDE.md mince', 'Arrêt à heure fixe', 'kill -- -<numéro>']) {
      expect(claude).toContain(regle);
    }
    expect(lire(join(dir, '.gitignore'))).toMatch(/^tmp\/$/m);
    // la vérification suit, et dit ce qui manque sur cette machine (ici : ni greffon ni cadence sur le PATH)
    expect(r.out).toMatch(/⚠ greffon cadence activé dans aucun réglage/);
    expect(r.out).toMatch(/· gardes : processus on · arret on/);
  });

  it('rejoué : n\'écrit rien de plus ; un fichier déjà là est gardé et complété, jamais écrasé', async () => {
    const dir = gitRepo();
    await init(dir);
    const avant = ['cadence.yaml', 'CLAUDE.md', '.gitignore', '.cadence/raf.yaml', 'README.md'].map((f) => lire(join(dir, f)));
    const r = await init(dir);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/plan : déjà là/);
    expect(r.out).toMatch(/CLAUDE\.md : bloc regles déjà posé/);
    expect(['cadence.yaml', 'CLAUDE.md', '.gitignore', '.cadence/raf.yaml', 'README.md'].map((f) => lire(join(dir, f)))).toEqual(avant);

    const autre = gitRepo();
    writeFileSync(join(autre, 'cadence.yaml'), 'gardes:\n  heure: off\nbounds:\n  - paths: [README.md]\n    lines: 80\n');
    writeFileSync(join(autre, 'CLAUDE.md'), '# Mon projet\n\nMa règle à moi.\n');
    const r2 = await init(autre);
    expect(r2.out).toMatch(/cadence\.yaml : gardes déjà là, gardé/);
    expect(r2.out).toMatch(/cadence\.yaml : bounds déjà là, gardé/);
    expect(readGardes(join(autre, 'cadence.yaml')).on).toEqual(new Set());
    expect(readBounds(join(autre, 'cadence.yaml'))).toEqual([{ paths: ['README.md'], lines: 80, tests: [] }]);
    expect(lire(join(autre, 'cadence.yaml'))).toMatch(/^gardes:\n  heure: off\nbounds:/);
    expect(lire(join(autre, 'CLAUDE.md'))).toMatch(/^# Mon projet\n\nMa règle à moi\.\n\n<!-- cadence:regles -->/);
    expect(() => validateConfig(join(autre, 'cadence.yaml'), autre)).not.toThrow();
  });

  it('un projet sous un dossier de lead garde les échéances du dossier ; un dossier hors git n\'a pas de plan', async () => {
    const lead = tempDir();
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\nlead:\n  arret: "18:30"\n');
    const dir = gitRepo(lead);
    const r = await init(dir);
    expect(parse(lire(join(dir, 'cadence.yaml'))).lead).toBeUndefined();
    expect(r.out).toMatch(/lead non posé, les échéances se lisent dans le cadence\.yaml du dossier parent/);
    const horsGit = tempDir();
    const r2 = await init(horsGit);
    expect(r2.out).toMatch(/plan : aucun \(dossier hors git/);
    expect(existsSync(join(horsGit, '.cadence', 'raf.yaml'))).toBe(false);
    expect(parse(lire(join(horsGit, 'cadence.yaml'))).gardes.processus).toBe('on');
    expect(existsSync(join(horsGit, '.gitignore'))).toBe(false);
  });

  it('revue L922/t13 : rejoué, le bloc lead en commentaire n\'est pas recopié', async () => {
    const dir = gitRepo();
    await init(dir);
    await init(dir);
    expect(lire(join(dir, 'cadence.yaml')).match(/^# lead:$/gm)).toHaveLength(1);
  });

  it('revue L922/t13 : la borne de CLAUDE.md est mesurée avant d\'être posée, jamais déjà dépassée', async () => {
    const court = gitRepo();
    await init(court);
    expect(readBounds(join(court, 'cadence.yaml'))).toEqual([{ paths: ['CLAUDE.md'], lines: 120, tests: [] }]);
    const long = gitRepo();
    writeFileSync(join(long, 'CLAUDE.md'), `# Long\n\n${'une règle\n'.repeat(200)}`);
    const r = await init(long);
    const n = lire(join(long, 'CLAUDE.md')).split('\n').length; // compté comme la porte des bornes, après le bloc regles
    expect(n).toBeGreaterThan(200);
    expect(readBounds(join(long, 'cadence.yaml'))).toEqual([{ paths: ['CLAUDE.md'], lines: n, tests: [] }]);
    expect(r.out).toContain(`cadence.yaml : borne de CLAUDE.md posée à ${n} lignes (sa longueur), cible 120`);
    expect(lire(join(long, 'cadence.yaml'))).toMatch(new RegExp(`lines: ${n} +# mesuré à ${n} lignes par cadence init ; cible 120`));
  });

  it('refuse un argument en trop, une option avec --verifier, un cadence.yaml qui n\'est pas une table', async () => {
    expect((await init(gitRepo(), ['quoi'])).code).toBe(2);
    expect((await init(gitRepo(), ['--verifier', '--regles', 'carte'])).err).toMatch(/--verifier ne prend aucune autre option/);
    const dir = gitRepo();
    writeFileSync(join(dir, 'cadence.yaml'), '- une liste\n');
    const r = await init(dir);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/une table yaml attendue/);
  });
});

describe('L922/t12 — cadence init --regles carte|ecran', () => {
  it('pose les règles d\'une carte et le skill d\'écran à la demande, une fois ; rien sans l\'option', async () => {
    const dir = gitRepo();
    await init(dir);
    expect(lire(join(dir, 'CLAUDE.md'))).not.toMatch(/cadence:regles-carte|cadence:regles-ecran/);
    expect(existsSync(join(dir, '.claude', 'skills', 'regles-ecran'))).toBe(false);
    const r = await init(dir, ['--regles', 'carte', '--regles', 'ecran']);
    expect(r.out).toMatch(/CLAUDE\.md : bloc regles-carte ajouté/);
    expect(r.out).toMatch(/CLAUDE\.md : bloc regles-ecran ajouté/);
    expect(r.out).toMatch(/skill regles-ecran : posé/);
    const claude = lire(join(dir, 'CLAUDE.md'));
    expect(claude.match(/^\d+\. \*\*/gm)).toHaveLength(13); // les treize invariants d'une carte
    expect(claude).toMatch(/charger le skill `regles-ecran`/);
    const skill = lire(join(dir, '.claude', 'skills', 'regles-ecran', 'SKILL.md'));
    expect(skill).toMatch(/^---\nname: regles-ecran\ndescription: /);
    expect(skill).toMatch(/## Contrôles avant « fini »/);
    const r2 = await init(dir, ['--regles', 'ecran']);
    expect(r2.out).toMatch(/bloc regles-ecran déjà posé/);
    expect(r2.out).toMatch(/skill regles-ecran : déjà là, gardé/);
    expect(lire(join(dir, 'CLAUDE.md'))).toBe(claude);
  });

  it('refuse un jeu de règles inconnu avant d\'écrire quoi que ce soit', async () => {
    const dir = gitRepo();
    const r = await init(dir, ['--regles', 'meteo']);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--regles meteo inconnu \(attendu : carte, ecran\)/);
    expect(existsSync(join(dir, 'cadence.yaml'))).toBe(false);
  });
});

describe('L922 — mesure : un projet neuf avec cadence init a les mécanismes génériques actifs sans geste', () => {
  it('après le seul cadence init, chaque garde agit dans le projet ; arret et heure attendent les échéances décommentées', async () => {
    const dir = gitRepo();
    await init(dir);
    const home = tempDir();
    const hook = async (name: string, input: Record<string, unknown>, now = new Date(2026, 11, 10, 20, 5)) => {
      const out: string[] = [];
      await run(['claude-hook', name], { cwd: dir, env: { CADENCE_HOME: home }, out: (l) => out.push(l), err: () => {}, now: () => now,
        stdin: () => JSON.stringify({ cwd: dir, session_id: 's', ...input }) });
      return out.join('\n');
    };
    const bash = (command: string) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
    expect(await hook('processus', bash('pkill -f vite'))).toMatch(/"permissionDecision":"deny"/);
    expect(await hook('arret', bash('cadence run "x"'))).toBe(''); // lead.arret en commentaire : rien n'est arrêté
    expect(await hook('heure', { hook_event_name: 'UserPromptSubmit' }, new Date(2026, 11, 10, 17, 23))).toBe('');
    const yaml = join(dir, 'cadence.yaml');
    writeFileSync(yaml, lire(yaml).replace(/^# lead:\n#   arret: (\S+).*\n#   reprise: (\S+).*$/m, 'lead:\n  arret: $1\n  reprise: $2'));
    expect(await hook('arret', bash('cadence run "x"'))).toMatch(/"permissionDecision":"deny".*de 20:00 à 06:00/);
    expect(await hook('arret', bash('cadence run "x"'), new Date(2026, 11, 10, 10))).toBe('');
    expect(await hook('heure', { hook_event_name: 'UserPromptSubmit' }, new Date(2026, 11, 10, 17, 23))).toMatch(/il est 17:23 · 19:30 dans 2 h 07 min/);
    expect(await hook('compactage', { hook_event_name: 'PreCompact' })).toMatch(/^Consigne de compactage/);
    expect(JSON.parse(await hook('modele-agent', { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'Explore', prompt: 'p' } })).hookSpecificOutput.updatedInput.model).toBe('haiku');
    // les hooks du greffon branchent chacune de ces gardes
    const hooks = lire('hooks/hooks.json');
    for (const g of ['processus', 'arret', 'heure', 'compactage', 'modele-agent']) expect(hooks).toContain(`cadence claude-hook ${g}`);
  });

  it('bin/cadence.js : « cadence init » est le socle, « raf init » reste le plan seul', async () => {
    const pkg = testPackage();
    const dir = gitRepo();
    const env = { ...process.env, ...ENV, CLAUDE_CONFIG_DIR: tempDir() };
    const r = await lancer(process.execPath, [join(pkg, 'bin', 'cadence.js'), 'init', '--no-hook'], { cwd: dir, env });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/plan créé : .*raf\.yaml[\s\S]*cadence\.yaml : gardes/);
    const seul = gitRepo();
    const r2 = await lancer(process.execPath, [join(pkg, 'bin', 'raf.js'), 'init', '--no-hook'], { cwd: seul, env });
    expect(r2.status).toBe(0);
    expect(existsSync(join(seul, 'CLAUDE.md'))).toBe(false);
    expect(existsSync(join(seul, 'cadence.yaml'))).toBe(false);
  });
});
