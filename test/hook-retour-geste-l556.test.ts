import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { run } from '../src/cli.js';
import { KILLED_GESTURE } from '../src/hook/geste.js';
import { growthRatio } from './helpers.js';

// L556 — le hook « retour → geste » : le refus d'une commande cadence/raf revient avec le geste exact, et un rappel contre la boucle d'attente.
async function hook(sub: string | null, stdin: string) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(sub === null ? ['claude-hook'] : ['claude-hook', sub], { cwd: process.cwd(), env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(), stdin: () => stdin });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const post = (command: string, stdout: string, extra: Record<string, unknown> = {}) => JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '' }, ...extra });
const failure = (command: string, error: string, extra: Record<string, unknown> = {}) => JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command }, error, ...extra });
const retour = (stdin: string) => hook('retour', stdin);
const context = (out: string): string => (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
const gestes = (out: string): string[] => context(out).split('\n').slice(1);
const CMD = 'cadence deliver';
// L853 (retrait des vagues R4) : les refus de cadence orchestrate (dépôt tenu, intégration, vague qui tourne, lot déjà dans la vague, budget), leurs gestes de
// reprise (resumeCommand, atWaveEnd, newWaveGesture) et les refus qui portaient déjà leur geste (R8) sont retirés avec les vagues ; reste l'option inconnue (R7)
// et le 137 (R5). Les cas génériques (segments, formes d'entrée, sortie, doublons, plafond, sous-agent, commandes lues) se jouent avec l'option inconnue.
const OPT = "raf: Unknown option '--bogus'";
const silent = { code: 0, out: '', err: '' };

describe('L556 — la table des gestes (R4)', () => {
  it('R4 — la table est exportée par src/hook/geste.ts (L855 : sortie de src/orchestrate/) et la commande claude-hook l’importe : aucun littéral « --resume --wave » dans le module du hook', () => {
    const hookSource = readFileSync(new URL('../src/hook/claude-hook.ts', import.meta.url), 'utf8');
    expect(hookSource).toMatch(/from '\.\/geste\.js'/);
    expect(hookSource).not.toContain('--resume --wave');
    expect(readFileSync(new URL('../src/hook/geste.ts', import.meta.url), 'utf8')).toMatch(/export function refusalGestures/);
  });
});

describe('L556 — la ligne d’avancement n’est pas un refus (R2)', () => {
  const PROGRESS = "orchestrate : depot : tenu par la vague w1 (pid 7) : attente de sa fin avant de reprendre l'intégration";
  it('R2 — la ligne « tenu par la vague w1 (pid 7) : attente de sa fin avant de reprendre l’intégration » seule : aucune sortie du hook', async () => {
    expect(await retour(post(CMD, PROGRESS))).toEqual(silent);
    expect(await retour(failure(CMD, `Exit code 2\n${PROGRESS}`))).toEqual(silent);
  });
  it('R2 — la même ligne suivie d’un vrai refus (option inconnue) : un seul geste, celui du refus', async () => {
    const r = await retour(post(CMD, `${PROGRESS}\n${OPT}`));
    expect(gestes(r.out)).toHaveLength(1);
    expect(gestes(r.out)[0]).toContain('--bogus');
  });
});

describe('L556 — les segments cadence/raf de la commande (R3)', () => {
  const REFUSAL = OPT;
  const speaks = async (command: string) => (await retour(post(command, REFUSAL))).out !== '';
  it('R3 — « cd x && cadence deliver » : segment reconnu, geste rendu', async () => {
    expect(await speaks('cd x && cadence deliver')).toBe(true);
  });
  it('R3 — « npx cadence deliver », « FOO=1 cadence verify » et « /opt/bin/cadence deliver » : reconnus', async () => {
    for (const c of ['npx cadence deliver', 'FOO=1 cadence verify', '/opt/bin/cadence deliver', 'raf done L1', 'ls | cadence verify', 'a;\ncadence deliver b']) expect(await speaks(c)).toBe(true);
  });
  it('L853 — « cadence orchestrate a:L1 » (retiré, code 2) n’est plus une commande lue : aucune sortie', async () => {
    expect(await speaks('cadence orchestrate a:L1')).toBe(false);
  });
  it('R3 — « echo cadence ; ls » et « grep raf notes.txt » avec un refus connu dans la sortie : aucune sortie du hook', async () => {
    expect(await speaks('echo cadence ; ls')).toBe(false);
    expect(await speaks('grep raf notes.txt')).toBe(false);
  });
  it('R3 — « cadencex orchestrate » : non reconnu, aucune sortie', async () => {
    expect(await speaks('cadencex orchestrate')).toBe(false);
  });
  it("R3 — « git commit -m 'cadence deliver : Unknown option' » : aucune sortie", async () => {
    expect(await retour(post("git commit -m 'cadence deliver : Unknown option'", `[main abc] cadence deliver : ${OPT}`))).toEqual(silent);
  });
});

describe('L556 — le code 137 (R5)', () => {
  it('R5 — « cadence deliver » et erreur « Exit code 137 » : le geste est la relance en tâche de fond (L853 : plus de reprise de vague)', async () => {
    const r = await retour(failure(CMD, 'Exit code 137'));
    expect(gestes(r.out)).toEqual([KILLED_GESTURE]);
  });
  it('R5 — « cadence verify --gate --sha HEAD » et « Exit code 137 » : le geste dit de relancer en tâche de fond', async () => {
    const r = await retour(failure('cadence verify --gate --sha HEAD', 'Exit code 137'));
    expect(gestes(r.out)[0]).toContain('relancer');
    expect(gestes(r.out)[0]).toContain('tâche de fond');
    expect(gestes(r.out)[0]).not.toContain('--resume');
  });
  it('R5 — « sleep 9 » et « Exit code 137 » : aucune sortie du hook', async () => {
    expect(await retour(failure('sleep 9', 'Exit code 137'))).toEqual(silent);
  });
  it('R5 — « Exit code 1370 » ou « Exit code 13 » : pas le code 137, aucune sortie', async () => {
    expect(await retour(failure(CMD, 'Exit code 1370'))).toEqual(silent);
    expect(await retour(failure(CMD, 'Exit code 13'))).toEqual(silent);
  });
  it('R5 — le code de sortie 137 de la réponse de l’outil (exit_code) rend le même geste', async () => {
    const r = await retour(JSON.stringify({ tool_input: { command: 'cadence verify --gate' }, tool_response: { stdout: '', exit_code: 137 } }));
    expect(gestes(r.out)).toEqual([KILLED_GESTURE]);
  });
});

describe('L556 — l’option inconnue (R7)', () => {
  it("R7 — « raf: Unknown option '--bogus'. To specify a positional argument … » : le geste cite --bogus et donne cadence --help", async () => {
    const r = await retour(failure('raf done L1 --bogus', "Exit code 2\nraf: Unknown option '--bogus'. To specify a positional argument starting with a '-', place it at the end of the command after '--'"));
    expect(gestes(r.out)).toHaveLength(1);
    expect(gestes(r.out)[0]).toContain('--bogus');
    expect(gestes(r.out)[0]).toContain('cadence --help');
  });
  it('R7 — « option inconnue : --lot » (raf add, L910) : le geste cite --lot et donne cadence --help', async () => {
    const r = await retour(failure('raf add x --lot L1', 'Exit code 2\nraf: option inconnue : --lot (seul raf demande new la lit) — raf add ne la lit pas'));
    expect(gestes(r.out)[0]).toContain('--lot');
    expect(gestes(r.out)[0]).toContain('cadence --help');
  });
  it('R7 — le geste ne contient jamais « orchestrate --help »', async () => {
    const r = await retour(failure('cadence deliver --help', 'Exit code 2\ndeliver : option inconnue : --help'));
    expect(context(r.out)).not.toContain('orchestrate --help');
  });
  it('R7 — « Unknown option » sans nom d’option lisible : le geste est cadence --help sans nom', async () => {
    const r = await retour(failure(CMD, 'Exit code 2\nraf: Unknown option'));
    expect(gestes(r.out)).toEqual(['cadence --help (la liste des commandes et de leurs options)']);
  });
});

describe('L556 — le hook ne gêne jamais (R9)', () => {
  it('R9 — retour, entrée vide : code 0, sortie standard et d’erreur vides', async () => {
    expect(await retour('')).toEqual(silent);
  });
  it('R9 — retour, « {pas du json » : code 0, rien d’imprimé', async () => {
    expect(await retour('{pas du json')).toEqual(silent);
  });
  it('R9 — retour (PostToolUse), tool_response absent : code 0, rien d’imprimé', async () => {
    expect(await retour(JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { command: CMD } }))).toEqual(silent);
  });
  it('R9 — retour (PostToolUseFailure), champ error absent : code 0, rien d’imprimé', async () => {
    expect(await retour(JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_input: { command: CMD } }))).toEqual(silent);
  });
  it('R9 — rappel, entrée vide, JSON invalide et tool_input.command absent : code 0, rien d’imprimé', async () => {
    expect(await hook('attente', '')).toEqual(silent);
    expect(await hook('attente', 'pas json')).toEqual(silent);
    expect(await hook('attente', JSON.stringify({ tool_input: {} }))).toEqual(silent);
    expect(await hook('attente', JSON.stringify({}))).toEqual(silent);
  });
  it('R9 — tool_input.command de type nombre : code 0, rien d’imprimé', async () => {
    expect(await hook('attente', JSON.stringify({ tool_input: { command: 12 } }))).toEqual(silent);
    expect(await retour(JSON.stringify({ tool_input: { command: 12 }, tool_response: OPT }))).toEqual(silent);
    expect(await retour(JSON.stringify({ tool_input: { command: CMD }, tool_response: { stdout: 5, stderr: [] }, error: {} }))).toEqual(silent);
  });
  it('R9 — une sortie de 5 Mo sans refus : code 0, rien d’imprimé, lue en temps linéaire (L686 : rapport de croissance, pas une durée)', async () => {
    // 50 000 lignes de 100 octets puis une seule ligne de 5 Mo ; le rapport entre n et 4n est proche de 4 si la lecture est linéaire, de 16 en carré.
    const ratio = await growthRatio(
      async (n) => {
        expect(await retour(post(CMD, `${'x'.repeat(99)}\n`.repeat(n)))).toEqual(silent);
        expect(await retour(post(CMD, 'y'.repeat(100 * n)))).toEqual(silent);
      },
      12_500,
      50_000,
    );
    expect(ratio).toBeLessThan(10);
  });
  it('R9 — cadence claude-hook sans sous-commande ou avec un nom inconnu : code 0, rien d’imprimé', async () => {
    const withRefusal = post(CMD, OPT);
    expect(await hook(null, withRefusal)).toEqual(silent);
    expect(await hook('inconnu', withRefusal)).toEqual(silent);
  });
});

describe('L556 — la commande retour lit les deux formes d’entrée (R11)', () => {
  const REFUSAL = OPT;
  it('R11 — PostToolUse avec tool_response.stdout portant un refus : le geste est rendu', async () => {
    expect((await retour(post(CMD, REFUSAL))).out).not.toBe('');
  });
  it('R11 — PostToolUse avec tool_response.stderr portant un refus : le geste est rendu', async () => {
    const r = await retour(JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { command: CMD }, tool_response: { stdout: '', stderr: REFUSAL } }));
    expect(gestes(r.out)).toHaveLength(1);
  });
  it('R11 — PostToolUseFailure avec error portant un refus : le geste est rendu avec hookEventName PostToolUseFailure', async () => {
    const r = await retour(failure(CMD, `Exit code 2\n${REFUSAL}`));
    expect(gestes(r.out)).toHaveLength(1);
    expect((JSON.parse(r.out) as { hookSpecificOutput: { hookEventName: string } }).hookSpecificOutput.hookEventName).toBe('PostToolUseFailure');
  });
  it('R11 — tool_response donné sous forme d’un texte seul : le geste est rendu', async () => {
    const r = await retour(JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { command: CMD }, tool_response: REFUSAL }));
    expect(gestes(r.out)).toHaveLength(1);
  });
});

describe('L556 — la forme de la sortie du hook (R12)', () => {
  it('R12 — la sortie est un JSON unique dont hookSpecificOutput.additionalContext commence par « retour → geste : »', async () => {
    const r = await retour(post(CMD, OPT));
    expect(r.out.split('\n')).toHaveLength(1);
    expect(context(r.out).startsWith('retour → geste :')).toBe(true);
    expect(r.err).toBe('');
  });
  it('R12 — hookEventName reprend celui de l’entrée (PostToolUse, PostToolUseFailure ou PreToolUse)', async () => {
    const event = (out: string) => (JSON.parse(out) as { hookSpecificOutput: { hookEventName: string } }).hookSpecificOutput.hookEventName;
    expect(event((await retour(post(CMD, OPT))).out)).toBe('PostToolUse');
    expect(event((await retour(failure(CMD, OPT))).out)).toBe('PostToolUseFailure');
    expect(event((await hook('attente', JSON.stringify({ hook_event_name: 'PreToolUse', tool_input: { command: 'while pgrep -f x; do :; done' } }))).out)).toBe('PreToolUse');
  });
  it('R12 — le rappel cite Monitor, cadence run --liste (L855 : plus cadence orchestrate --status, coupé) et la notification de fin, sans citer sleep comme solution', async () => {
    const r = await hook('attente', JSON.stringify({ hook_event_name: 'PreToolUse', tool_input: { command: 'while pgrep -f x; do sleep 5; done' } }));
    const text = context(r.out);
    expect(text.startsWith('rappel :')).toBe(true);
    expect(text).toContain('Monitor');
    expect(text).toContain('cadence run --liste');
    expect(text).not.toContain('orchestrate');
    expect(text).not.toContain('vague');
    expect(text).toContain('notification de fin');
    expect(text).not.toContain('sleep');
  });
});

describe('L556 — la boucle d’attente (R13)', () => {
  const reminded = async (command: string) => (await hook('attente', JSON.stringify({ hook_event_name: 'PreToolUse', tool_input: { command } }))).out !== '';
  it("R13 — « while pgrep -f 'cadence orchestrate' >/dev/null; do sleep 5; done » : le rappel est rendu", async () => {
    expect(await reminded("while pgrep -f 'cadence orchestrate' >/dev/null; do sleep 5; done")).toBe(true);
  });
  it('R13 — « until ! pgrep -af vitest; do sleep 2; done ; echo fini » : le rappel est rendu', async () => {
    expect(await reminded('until ! pgrep -af vitest; do sleep 2; done ; echo fini')).toBe(true);
    expect(await reminded('while pgrep -fl vitest; do sleep 2; done')).toBe(true);
  });
  it('R13 — « pgrep -f cadence » sans boucle : aucune sortie', async () => {
    expect(await reminded('pgrep -f cadence')).toBe(false);
  });
  it('R13 — « while read l; do echo $l; done < f » : aucune sortie', async () => {
    expect(await reminded('while read l; do echo $l; done < f')).toBe(false);
    expect(await reminded('while true; do pgrep -f x; done')).toBe(false);
    expect(await reminded('while pgrep x; do sleep 1; done')).toBe(false);
  });
  it("R13 — « grep -r 'while pgrep -f' docs » : le rappel est rendu (détection textuelle, faux positif accepté)", async () => {
    expect(await reminded("grep -r 'while pgrep -f' docs")).toBe(true);
  });
});

describe('L556 — plusieurs refus (R14)', () => {
  it('R14 — le même refus répété 50 fois : un seul geste', async () => {
    const r = await retour(post(CMD, `${OPT}\n`.repeat(50)));
    expect(gestes(r.out)).toHaveLength(1);
  });
  it('R14 — deux refus de motifs différents : deux gestes, dans l’ordre de la sortie', async () => {
    const r = await retour(post(CMD, "raf: Unknown option '--b'\nraf: option inconnue : --a"));
    expect(gestes(r.out)).toHaveLength(2);
    expect(gestes(r.out)[0]).toContain('--b');
    expect(gestes(r.out)[1]).toContain('--a');
  });
  it('R14 — huit refus distincts : cinq gestes', async () => {
    const out = Array.from({ length: 8 }, (_, i) => `raf: Unknown option '--o${i}'`).join('\n');
    expect(gestes((await retour(post(CMD, out))).out)).toHaveLength(5);
  });
});

describe('L556 — le sous-agent (R15)', () => {
  it('R15 — retour avec agent_id et un refus connu : aucune sortie', async () => {
    expect(await retour(post(CMD, OPT, { agent_id: 'a1' }))).toEqual(silent);
  });
  it('R15 — rappel avec agent_id et une boucle d’attente : aucune sortie', async () => {
    expect(await hook('attente', JSON.stringify({ agent_id: 'a1', tool_input: { command: 'while pgrep -f x; do :; done' } }))).toEqual(silent);
  });
  it('R15 — sans agent_id, les mêmes entrées rendent le geste et le rappel', async () => {
    expect((await retour(post(CMD, OPT))).out).not.toBe('');
    expect((await hook('attente', JSON.stringify({ tool_input: { command: 'while pgrep -f x; do :; done' } }))).out).not.toBe('');
  });
});

describe('L556 — hooks/hooks.json du plugin (R10)', () => {
  const file = JSON.parse(readFileSync(new URL('../hooks/hooks.json', import.meta.url), 'utf8')) as { hooks: Record<string, { matcher: string; hooks: { type: string; command: string }[] }[]> };
  const commandOf = (event: string): string => file.hooks[event]![0]!.hooks[0]!.command;
  it('R10 — hooks/hooks.json est un JSON valide, déclare les trois événements sur le matcher Bash et leurs commandes cadence claude-hook retour / attente', () => {
    // Refonte du 07-11 (rappel du banc) : SessionStart s'ajoute aux événements ; L922 : UserPromptSubmit (heure) et PreCompact (compactage).
    expect(Object.keys(file.hooks).sort()).toEqual(['PostToolUse', 'PostToolUseFailure', 'PreCompact', 'PreToolUse', 'SessionStart', 'UserPromptSubmit']);
    // SessionStart, UserPromptSubmit et PreCompact n'ont pas de matcher.
    for (const event of Object.keys(file.hooks).filter((e) => !['SessionStart', 'UserPromptSubmit', 'PreCompact'].includes(e))) {
      // L626 : PostToolUse porte en plus la ligne `bornes` (Write|Edit|MultiEdit) ; les lignes Bash restent une par événement, la première.
      expect(file.hooks[event]!.filter((h) => h.matcher === 'Bash')).toHaveLength(1);
      expect(file.hooks[event]![0]!.matcher).toBe('Bash');
      expect(file.hooks[event]![0]!.hooks[0]!.type).toBe('command');
    }
    // L922/t3 : la ligne `heure` sur tous les outils, après 16 h seulement
    expect(file.hooks.PostToolUse!.map((h) => h.matcher)).toEqual(['Bash', 'Write|Edit|MultiEdit', '*']);
    expect(commandOf('PostToolUse')).toContain('cadence claude-hook retour');
    expect(commandOf('PostToolUseFailure')).toContain('cadence claude-hook retour');
    expect(commandOf('PreToolUse')).toContain('cadence claude-hook attente');
  });
  it('R10 — la commande de chaque ligne sort en 0 sans texte quand cadence est absent du PATH, sauf SessionStart qui le dit une fois (L1286)', () => {
    for (const [event, command] of Object.entries(file.hooks).flatMap(([e, entries]) => entries.map((h) => [e, h.hooks[0]!.command] as const))) {
      const out = execFileSync('/bin/sh', ['-c', command], { env: { PATH: '/nonexistent' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      if (event === 'SessionStart') expect(out).toMatch(/cadence absent du PATH/);
      else expect(out).toBe('');
    }
  });
  it('R10 — hooks/hooks.json n’est pas confondu avec plugins/cadence-hud/hooks/hooks.json, qui reste inchangé', () => {
    const hud = JSON.parse(readFileSync(new URL('../plugins/cadence-hud/hooks/hooks.json', import.meta.url), 'utf8')) as Record<string, unknown>;
    expect(hud).toHaveProperty('modules');
    expect(hud).not.toHaveProperty('hooks');
    expect(file).not.toHaveProperty('modules');
  });
});

describe('L556 — le 137 lu dans le seul champ error (R5, revue L556)', () => {
  it('R5 — « raf show L556 » sortie 0, stdout contenant « Exit code 137 » dans un titre : aucun geste', async () => {
    expect(await retour(post('raf show L556', 'L556 [doing] hook — « Exit code 137 » de l’événement d’échec'))).toEqual(silent);
  });
  it('R5 — « cadence verify » sortie 0, stdout contenant « Exit code 137 » : aucun geste (seul le champ error porte le code)', async () => {
    expect(await retour(post('cadence verify', 'note : Exit code 137 vu hier'))).toEqual(silent);
  });
  it('R5 — tool_response en texte contenant « Exit code 137 » : aucun geste', async () => {
    expect(await retour(JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { command: CMD }, tool_response: 'Exit code 137' }))).toEqual(silent);
  });
});

describe('L556 — seules les commandes qui peuvent refuser sont lues (R16)', () => {
  const ALREADY = `L9 [todo] titre : « ${OPT} »`;
  it('R16 — raf show d’un lot dont le titre cite un refus : aucune sortie', async () => {
    expect(await retour(post('raf show L9', ALREADY))).toEqual(silent);
  });
  it('R16 — raf list, raf now, cadence lead tour, cadence orchestrate --status, --dry-run et cadence session start qui citent un refus : aucune sortie', async () => {
    for (const c of ['raf list', 'raf now', 'cadence lead tour', 'cadence orchestrate --status', 'cadence orchestrate a:L1 --dry-run', 'cadence session start']) {
      expect(await retour(post(c, `${ALREADY}\n${OPT}`))).toEqual(silent);
    }
  });
  it('R16 — cadence deliver, spec reseal|green, local start et raf add|start|done|review|ux|docs-ok sont lus', async () => {
    for (const c of ['cadence deliver', 'cadence spec reseal x', 'cadence spec green x', 'cadence local start L1', 'raf add "t"', 'raf start L1', 'raf done L1', 'raf review L1 ok', 'raf ux L1 ok', 'raf docs-ok L1']) {
      expect((await retour(post(c, OPT))).out, c).not.toBe('');
    }
  });
  it('R16 — cadence spec show (lecture) qui cite un refus : aucune sortie', async () => {
    expect(await retour(post('cadence spec show x', OPT))).toEqual(silent);
  });
  it('R16 — une commande de lecture tuée (Exit code 137 dans error) garde le geste du 137 (R5)', async () => {
    const r = await retour(failure('raf show L9', 'Exit code 137'));
    expect(gestes(r.out)[0]).toContain('tâche de fond');
  });
});
