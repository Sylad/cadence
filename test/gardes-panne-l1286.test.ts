import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { verifierGardes } from '../src/gardes/verifier.js';
import { tempDir } from './helpers.js';

// L1286 : une garde en panne refuse l'appel. Source : le hooks/hooks.json publié, et la doc de Claude Code (hooks.md, « onFailure », ≥ 2.1.295) : est une
// panne un code autre que 0 ou 2, un délai dépassé, un programme introuvable. Chaque commande est jouée dans un vrai sh avec un faux `cadence`.
interface Hook { command: string; timeout?: number; onFailure?: string }
const HOOKS = (JSON.parse(readFileSync('hooks/hooks.json', 'utf8')) as { hooks: Record<string, { matcher?: string; hooks: Hook[] }[]> }).hooks;
const GARDES = ['Bash processus', 'Bash pipe', 'Bash arret', 'Agent|Task arret', 'Agent|Task modele-agent'];
const garde = (cle: string): Hook => {
  const [matcher, nom] = cle.split(' ');
  return HOOKS.PreToolUse!.find((g) => g.matcher === matcher)!.hooks.find((h) => h.command.includes(`cadence claude-hook ${nom}`))!;
};
/** Ce que Claude Code fait du hook : laisse passer, ou refuse (code 2, ou panne avec onFailure: block). */
function verdict(h: Hook, corps: string | null, input = '{}', attente = 2000): { refuse: boolean; stdout: string } {
  const bin = tempDir();
  if (corps !== null) {
    // ulimit -t 1 : le faux programme se borne seul (1 s de calcul), car le délai ci-dessous ne tue que sh et laisse son fils.
    writeFileSync(join(bin, 'cadence'), `#!/bin/sh\nulimit -t 1\n${corps}\n`);
    chmodSync(join(bin, 'cadence'), 0o755);
  }
  const r = spawnSync('/bin/sh', ['-c', h.command], { input, encoding: 'utf8', timeout: attente, env: { PATH: bin } });
  return { refuse: r.status === 2 || (r.status !== 0 && h.onFailure === 'block'), stdout: r.stdout };
}

describe('L1286 — hooks/hooks.json : la panne d\'une garde', () => {
  it.each(GARDES)('%s : plantée, tuée ou trop lente, refuse ; saine, laisse passer ; cadence absent, laisse passer en silence', (cle) => {
    const h = garde(cle);
    expect(verdict(h, 'exit 1').refuse).toBe(true);
    expect(verdict(h, 'kill -9 $$').refuse).toBe(true);
    expect(verdict(h, 'while :; do :; done', '{}', 300).refuse).toBe(true);
    expect(verdict(h, 'exit 0').refuse).toBe(false);
    expect(verdict(h, null)).toEqual({ refuse: false, stdout: '' });
    expect(h.timeout).toBe(30);
  });

  // Le délai de spawnSync tue sh, pas le faux cadence qu'il a lancé : sans borne propre, chaque passage laissait 5 boucles à 100 % d'un cœur.
  it('le faux cadence d\'une garde trop lente se borne seul : il s\'arrête après que le délai a tué sh', async () => {
    const pid = join(tempDir(), 'pid');
    expect(verdict(garde('Bash pipe'), `echo $$ >'${pid}'\nwhile :; do :; done`, '{}', 300).refuse).toBe(true);
    const faux = Number(readFileSync(pid, 'utf8'));
    const vivant = () => { try { return process.kill(faux, 0); } catch { return false; } };
    try {
      for (let i = 0; i < 400 && vivant(); i++) await new Promise((r) => setTimeout(r, 50));
      expect(vivant(), `le faux cadence (pid ${faux}) tourne encore 20 s après le délai`).toBe(false);
    } finally {
      if (vivant()) process.kill(faux, 'SIGKILL');
    }
  });

  it('les rappels ne bloquent jamais : aucun onFailure, code 0 quand cadence plante', () => {
    const gardes = GARDES.map((c) => garde(c));
    const rappels = Object.values(HOOKS).flat().flatMap((g) => g.hooks).filter((h) => !gardes.some((g) => g.command === h.command));
    expect(rappels.length).toBeGreaterThanOrEqual(7);
    for (const h of rappels) {
      expect(h.onFailure).toBeUndefined();
      expect(verdict(h, 'exit 1').refuse, h.command).toBe(false);
    }
  });

  it('un rappel posé à côté des gardes ne retarde pas leur refus : tout hook PreToolUse a un délai, au plus celui des gardes', () => {
    // Vu sur Claude Code 2.1.358 avec un cadence figé : les gardes coupées à 30 s, l'appel attendait encore `attente`, sans délai (600 s par défaut).
    for (const h of HOOKS.PreToolUse!.flatMap((g) => g.hooks)) expect(h.timeout ?? 600, h.command).toBeLessThanOrEqual(30);
  });

  it('cadence absent du PATH : dit une fois au début de la session, à l\'utilisateur et à Claude, pas après un compactage', () => {
    const h = HOOKS.SessionStart![0]!.hooks[0]!;
    const dit = JSON.parse(verdict(h, null, '{"hook_event_name":"SessionStart","source":"startup"}').stdout) as { systemMessage: string; hookSpecificOutput: Record<string, string> };
    expect(dit.systemMessage).toMatch(/cadence absent du PATH.*npm i -g @sylad\/cadence/);
    expect(dit.hookSpecificOutput).toEqual({ hookEventName: 'SessionStart', additionalContext: dit.systemMessage });
    expect(verdict(h, null, '{"hook_event_name":"SessionStart","source":"compact"}')).toEqual({ refuse: false, stdout: '' });
    expect(verdict(h, 'exit 0', '{"source":"startup"}')).toEqual({ refuse: false, stdout: '' });
  });
});

async function hook(nom: string, stdin: string, cwd = tempDir()) {
  const out: string[] = [], err: string[] = [];
  const code = await run(['claude-hook', nom], { cwd, env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(2026, 11, 31, 12), stdin: () => stdin });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
/** Le même appel par le vrai binaire du hook : son dossier courant est celui de la session. */
function dansLeDossier<T>(dir: string, f: () => Promise<T>): Promise<T> {
  const avant = process.cwd;
  process.cwd = () => dir;
  return f().finally(() => { process.cwd = avant; });
}
const dossier = (yaml: string) => {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  return dir;
};
const TRONQUE = '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"comm';

describe('L1286 (L1185) — une garde qui ne lit pas son entrée refuse', () => {
  it.each(['', TRONQUE])('pipe, toujours actif : code 2 et la cause sur « %s »', async (s) => {
    const r = await hook('pipe', s);
    expect(r).toMatchObject({ code: 2, out: '' });
    expect(r.err).toMatch(/^refusé : la garde « cadence claude-hook pipe » est en panne \(.*JSON.*\)/);
  });

  it.each([['processus', 'processus'], ['arret', 'arret'], ['modele-agent', 'modeleAgents']])('%s : code 2 quand la garde est demandée, silence sinon', async (nom, cle) => {
    for (const s of ['', TRONQUE]) {
      expect(await dansLeDossier(dossier(`gardes:\n  ${cle}: on\n`), () => hook(nom, s))).toMatchObject({ code: 2, out: '', err: expect.stringContaining(`« cadence claude-hook ${nom} » est en panne`) });
      expect(await dansLeDossier(dossier(`gardes:\n  ${cle}: off\n`), () => hook(nom, s))).toEqual({ code: 0, out: '', err: '' });
      expect(await dansLeDossier(tempDir(), () => hook(nom, s))).toEqual({ code: 0, out: '', err: '' });
    }
  });

  it.each(['attente', 'retour', 'bornes', 'heure', 'compactage'])('%s, un rappel : silence et code 0', async (nom) => {
    const dir = dossier('gardes:\n  heure: on\n  compactage: on\n');
    for (const s of ['', TRONQUE]) expect(await dansLeDossier(dir, () => hook(nom, s))).toEqual({ code: 0, out: '', err: '' });
  });
});

describe('L1286 (L1185) — un réglage gardes: illisible n\'éteint pas les gardes', () => {
  const appel = (cwd: string, command: string) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command } });
  it.each([
    ['une valeur refusée', 'gardes:\n  processus: on\n  heure: peut-être\n'],
    ['une garde inconnue', 'gardes:\n  processus: on\n  procesus: on\n'],
    ['un YAML cassé', 'gardes:\n  processus: on\n  arret: [on\n'],
    ['gardes: qui n\'est pas un objet', 'gardes: on\n'],
  ])('%s : la garde processus refuse encore, une commande ordinaire passe, le vérificateur le dit', async (_cas, yaml) => {
    const dir = dossier(yaml);
    expect((await hook('processus', appel(dir, 'pkill -f vite'))).out).toMatch(/"permissionDecision":"deny"/);
    for (const nom of ['processus', 'arret']) expect(await hook(nom, appel(dir, 'ls'))).toEqual({ code: 0, out: '', err: '' });
    const w = verifierGardes(dir, { CLAUDE_CONFIG_DIR: tempDir() }).filter((c) => c.niveau === 'warn' && c.texte.startsWith('réglage gardes: illisible'));
    expect(w).toHaveLength(1);
    expect(w[0]!.texte).toContain('cadence.yaml');
  });

  it('une garde lue à off reste éteinte ; un cadence.yaml qu\'on ne peut pas ouvrir garde les gardes actives', async () => {
    const off = dossier('gardes:\n  processus: off\n  heure: peut-être\n');
    expect((await hook('processus', appel(off, 'pkill -f vite'))).out).toBe('');
    const dir = tempDir();
    mkdirSync(join(dir, 'cadence.yaml')); // un dossier : la lecture échoue pour tout utilisateur, root compris
    expect((await hook('processus', appel(dir, 'pkill -f vite'))).out).toMatch(/"permissionDecision":"deny"/);
  });
});
