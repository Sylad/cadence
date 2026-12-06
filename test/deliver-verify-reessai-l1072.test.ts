import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { deliver, parseDeliverConfig, realDeps, type DeliverConfig, type DeliverDeps } from '../src/deliver/deliver.js';
import { Plan } from '../src/plan/plan.js';
import { lastDelivery, sharedStateDir } from '../src/session/state.js';
import { realCheckDeps, verifyCommand } from '../src/verify/verify.js';
import { commit, gitRepo, tempDir } from './helpers.js';

/**
 * L1072 : une vérification de deliver.verify est rejouée, bornée (verifyTimeout, verifyInterval, verifyAttempts), tant qu'elle
 * échoue ; une commande qui imprime un désaccord mais sort 0 échoue quand son motif d'échec est déclaré (failsOn).
 * Vécu 04-12 (L1072/t1) : le script de vérification sortait 1 sur le désaccord ; 1er essai en échec, 2e réussi, et « livré et vérifié »
 * taisait l'essai en échec. failsOn sert au cas distinct d'un script qui imprime un désaccord et sort 0.
 */

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

function pushedRepo(): string {
  const origin = tempDir();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = gitRepo();
  const plan = Plan.create(join(dir, '.cadence/raf.yaml'), 'demo', 'L', '2026-12-04');
  plan.add('Image', '2026-12-04');
  plan.save();
  writeFileSync(join(dir, 'README.md'), 'demo\n');
  git(dir, 'add', '.');
  commit(dir, 'chore: plan');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  return dir;
}

function ctx(dir: string, config: DeliverConfig) {
  const out: string[] = [];
  const err: string[] = [];
  const c = {
    root: dir, state: sharedStateDir(dir), plan: Plan.load(join(dir, '.cadence/raf.yaml')), config, today: '2026-12-04' as const,
    dryRun: false, args: [] as string[], out: (l: string) => out.push(l), err: (l: string) => err.push(l),
  };
  return { c, out, err };
}

/** Dépendances réelles (sh, sortie relayée) avec une horloge et un sommeil simulés : les essais se suivent sans attendre. */
function fastRealDeps(dir: string) {
  let clock = 0;
  const sleeps: number[] = [];
  const deps: DeliverDeps = {
    ...realDeps(dir),
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  };
  return { deps, sleeps };
}

/** Commande de vérification qui imprime l'image servie : la mauvaise aux `bad` premiers essais, la bonne ensuite ; sort 0 toujours. */
function imageCheck(dir: string, bad: number): string {
  const script = join(dir, 'image.sh');
  writeFileSync(
    script,
    `n=$(cat "${dir}/.essais" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${dir}/.essais"\n` +
      `if [ $n -le ${bad} ]; then echo "finance-backend sur sha-284aa6e, attendu sha-4f2e6e2"; else echo "finance-backend sur sha-4f2e6e2"; fi\n` +
      'exit 0\n',
  );
  return `sh ${script}`;
}

const cfg = (yaml: string) => parseDeliverConfig(`deliver:\n${yaml}`, 'cadence.yaml');

describe('L1072 — cadence.yaml : verifyInterval, verifyAttempts, failsOn', () => {
  it('lit les trois clés ; sans elles, la configuration est celle d\'avant', () => {
    expect(cfg('  verify:\n    - command: "true"\n')).toEqual({ ci: 'none', ciTimeout: 1800, deploy: [], verify: [{ command: 'true' }], verifyTimeout: 300, deployTimeout: 1800 });
    const c = cfg('  verify:\n    - command: ./image.sh\n      failsOn: "attendu sha-"\n  verifyInterval: 5\n  verifyAttempts: 4\n');
    expect(c.verify).toEqual([{ command: './image.sh', failsOn: 'attendu sha-' }]);
    expect(c.verifyInterval).toBe(5);
    expect(c.verifyAttempts).toBe(4);
  });
  it.each([
    ['  verify:\n    - command: x\n  verifyAttempts: 0\n', /verifyAttempts : entier ≥ 1/],
    ['  verify:\n    - command: x\n  verifyAttempts: 2.5\n', /verifyAttempts : entier ≥ 1/],
    ['  verify:\n    - command: x\n  verifyInterval: 0\n', /verifyInterval : nombre de secondes positif/],
    ['  verify:\n    - command: x\n      failsOn: "("\n', /failsOn : expression régulière invalide/],
    ['  verify:\n    - command: x\n      failsOn: ""\n', /failsOn : expression régulière non vide/],
    ['  verify:\n    - url: https://a.example/\n      failsOn: x\n', /failsOn : réservé à une vérification command/],
  ])('refuse %j', (yaml, re) => {
    expect(() => cfg(yaml)).toThrow(re);
  });
});

describe('L1072 — deliver ne dit jamais « livré et vérifié » sur un désaccord déclaré', () => {
  it('la commande imprime le désaccord et sort 0 à chaque essai → livraison rouge, jamais « vérifié »', async () => {
    const dir = pushedRepo();
    const config = cfg(`  verify:\n    - command: ${imageCheck(dir, 99)}\n      failsOn: "attendu sha-"\n  verifyTimeout: 60\n  verifyInterval: 5\n  verifyAttempts: 3\n`);
    const { c, out, err } = ctx(dir, config);
    const { deps, sleeps } = fastRealDeps(dir);
    expect(await deliver(c, deps)).toBe(1);
    expect(out.join('\n')).not.toContain('livré');
    expect(err.join('\n')).toContain('vérification en échec après 3 essais');
    expect(err.join('\n')).toContain('code 0, mais la sortie contient le motif d\'échec attendu sha- : « finance-backend sur sha-284aa6e, attendu sha-4f2e6e2 »');
    expect(sleeps).toEqual([5_000, 5_000]); // 3 essais : 2 attentes de verifyInterval
    expect(out.filter((l) => l.includes('essai') && l.includes('en échec'))).toHaveLength(2);
    expect(lastDelivery(sharedStateDir(dir))).toBeNull();
  });

  it('le désaccord passe (le nouveau pod sert la bonne image au 3e essai) → livré et vérifié, essais en échec annoncés', async () => {
    const dir = pushedRepo();
    const config = cfg(`  verify:\n    - command: ${imageCheck(dir, 2)}\n      failsOn: "attendu sha-"\n  verifyInterval: 2\n`);
    const { c, out } = ctx(dir, config);
    const { deps, sleeps } = fastRealDeps(dir);
    expect(await deliver(c, deps)).toBe(0);
    expect(sleeps).toEqual([2_000, 2_000]);
    const text = out.join('\n');
    expect(text).toMatch(/essai 1 en échec : code 0, mais la sortie contient .* — nouvel essai dans 2 s/);
    expect(text).toMatch(/essai 2 en échec/);
    expect(text).toContain('✓ livré et vérifié');
  });

  it('sans failsOn, le code de sortie fait foi : un désaccord imprimé avec code 0 passe (défaut du script, documenté)', async () => {
    const dir = pushedRepo();
    const { c, out } = ctx(dir, cfg(`  verify:\n    - command: ${imageCheck(dir, 99)}\n`));
    expect(await deliver(c, fastRealDeps(dir).deps)).toBe(0);
    expect(out.join('\n')).toContain('✓ livré et vérifié');
  });

  it('une commande qui sort non nul est réessayée jusqu\'à verifyAttempts, même avec du délai restant', async () => {
    const dir = pushedRepo();
    let runs = 0;
    const config = cfg('  verify:\n    - command: ./check\n  verifyAttempts: 4\n');
    const { c, err } = ctx(dir, config);
    let clock = 0;
    const deps: DeliverDeps = {
      exec: () => (++runs, 1), gh: () => [], ghReady: () => null, fetch: async () => ({ status: 200, text: '' }),
      sleep: async (ms) => { clock += ms; }, now: () => clock,
    };
    expect(await deliver(c, deps)).toBe(1);
    expect(runs).toBe(4);
    expect(err.join('\n')).toContain('vérification en échec après 4 essais : ./check — code 1');
  });

  it('sans verifyAttempts, le délai borne : message inchangé « après <verifyTimeout> s »', async () => {
    const dir = pushedRepo();
    const { c, err } = ctx(dir, cfg('  verify:\n    - url: https://app.example/\n  verifyTimeout: 25\n'));
    let clock = 0;
    let tries = 0;
    const deps: DeliverDeps = {
      exec: () => 0, gh: () => [], ghReady: () => null, fetch: async () => (++tries, { status: 502, text: '' }),
      sleep: async (ms) => { clock += ms; }, now: () => clock,
    };
    expect(await deliver(c, deps)).toBe(1);
    expect(tries).toBe(4); // 0, 10, 20, 25 s
    expect(err.join('\n')).toContain('vérification en échec après 25 s');
  });

  it('--dry-run annonce la règle de réessai', async () => {
    const dir = pushedRepo();
    const { c, out } = ctx(dir, cfg('  verify:\n    - command: "true"\n  verifyInterval: 5\n  verifyAttempts: 6\n'));
    expect(await deliver({ ...c, dryRun: true }, fastRealDeps(dir).deps)).toBe(0);
    expect(out.join('\n')).toContain('Vérifications (réessayées toutes les 5 s pendant 300 s, 6 essais au plus) :');
  });
});

describe('L1072 — cadence verify lit le même motif d\'échec', () => {
  it('commande en groupe détaché, sortie lue : le désaccord la rend rouge, la bonne image verte', async () => {
    const dir = tempDir();
    const red = cfg(`  verify:\n    - command: ${imageCheck(dir, 99)}\n      failsOn: "attendu sha-"\n`);
    const lines: string[] = [];
    const deps = realCheckDeps(dir, { quiet: true });
    expect(await verifyCommand({ config: red, sha: 'a'.repeat(40), retry: 0, out: (l) => lines.push(l) }, deps)).toBe(1);
    expect(lines.join('\n')).toContain('motif d\'échec attendu sha-');
    const green = cfg(`  verify:\n    - command: ${imageCheck(tempDir(), 0)}\n      failsOn: "attendu sha-"\n`);
    expect(await verifyCommand({ config: green, sha: 'a'.repeat(40), retry: 0, out: () => {} }, deps)).toBe(0);
  });
});

/** Commande de vérification qui sort 1 (désaccord) aux `bad` premiers essais, 0 ensuite : un script correct, qui fait foi par son code. */
function exitingCheck(dir: string, bad: number): string {
  const script = join(dir, 'rollout.sh');
  writeFileSync(
    script,
    `n=$(cat "${dir}/.essais" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${dir}/.essais"\n` +
      `if [ $n -le ${bad} ]; then echo "image servie sha-old, attendu sha-new"; exit 1; fi\n` +
      'exit 0\n',
  );
  return `sh ${script}`;
}

const stepLines = (dir: string) =>
  readFileSync(join(sharedStateDir(dir), 'deliveries-steps.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

describe('L1072/t1 — une vérification passée au réessai : la ligne verte et le journal le disent, la livraison reste verte', () => {
  it('vécu 04-12 : 1er essai sorti 1, 10 s d\'attente, 2e essai réussi → « livré et vérifié au 2e essai de la vérification 1/2 : code 1 »', async () => {
    const dir = pushedRepo();
    const config = cfg(`  verify:\n    - command: ${exitingCheck(dir, 1)}\n    - command: "true"\n`);
    const { c, out } = ctx(dir, config);
    const { deps, sleeps } = fastRealDeps(dir);
    expect(await deliver(c, deps)).toBe(0); // le dernier essai fait foi
    expect(sleeps).toEqual([10_000]);
    const green = out.find((l) => l.includes('✓ livré'));
    expect(green).toMatch(/✓ livré et vérifié au 2e essai de la vérification 1\/2 : code 1 — [0-9a-f]{7} en \d+ s$/);
    expect(lastDelivery(sharedStateDir(dir))).not.toBeNull();
    expect(stepLines(dir).map((l) => [l.etape, l.resultat, l.essais])).toEqual([
      ['verification 1/2', 'ok', 2],
      ['verification 2/2', 'ok', 1],
    ]);
  });

  it('plusieurs vérifications réessayées : chacune nommée avec son essai et la cause de son 1er échec', async () => {
    const dir = pushedRepo();
    const config = cfg(`  verify:\n    - command: ${exitingCheck(dir, 2)}\n    - url: https://app.example/\n  verifyInterval: 2\n`);
    const { c, out } = ctx(dir, config);
    let fetches = 0;
    const { deps } = fastRealDeps(dir);
    deps.fetch = async () => (++fetches === 1 ? { status: 502, text: '' } : { status: 200, text: '' });
    expect(await deliver(c, deps)).toBe(0);
    expect(out.find((l) => l.includes('✓ livré'))).toContain(
      '✓ livré et vérifié au 3e essai de la vérification 1/2 : code 1 ; au 2e essai de la vérification 2/2 : statut 502 (attendu 200) — ',
    );
    expect(stepLines(dir).map((l) => l.essais)).toEqual([3, 2]);
  });

  it('une vérification en échec garde aussi son nombre d\'essais au journal', async () => {
    const dir = pushedRepo();
    const { c } = ctx(dir, cfg(`  verify:\n    - command: ${exitingCheck(dir, 99)}\n  verifyAttempts: 3\n`));
    expect(await deliver(c, fastRealDeps(dir).deps)).toBe(1);
    expect(stepLines(dir)).toMatchObject([{ etape: 'verification 1/1', resultat: 'echec', essais: 3 }]);
  });

  it('réussie au 1er essai : la ligne verte est celle d\'avant', async () => {
    const dir = pushedRepo();
    const { c, out } = ctx(dir, cfg('  verify:\n    - command: "true"\n'));
    expect(await deliver(c, fastRealDeps(dir).deps)).toBe(0);
    expect(out.find((l) => l.includes('✓ livré'))).toMatch(/✓ livré et vérifié : [0-9a-f]{7} en \d+ s$/);
  });
});

/** Tête du dépôt après un commit poussé, celui qu'un script de livraison ferait pendant la livraison (horodatage des Nouveautés). */
function advance(dir: string, subject: string): string {
  commit(dir, subject);
  git(dir, 'push', '-q');
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

describe('L1072/t2 — sha déclaré par le script, tête déplacée : la ligne verte dit aussi la vérification passée au réessai', () => {
  /** Livraison par script : `onScript` joue le script (déclare un sha ou déplace la tête) ; la vérification url répond 502 aux `bad` premiers essais. */
  async function scriptDelivery(bad: number, onScript: (dir: string, env: Record<string, string>) => void) {
    const dir = pushedRepo();
    const config = cfg('  script: ./livrer.sh\n  verify:\n    - url: https://app.example/\n  verifyInterval: 2\n');
    const { c, out } = ctx(dir, config);
    const { deps, sleeps } = fastRealDeps(dir);
    let fetches = 0;
    deps.exec = (_cmd, env) => (onScript(dir, env), 0);
    deps.fetch = async () => (++fetches <= bad ? { status: 502, text: '' } : { status: 200, text: '' });
    expect(await deliver(c, deps)).toBe(0);
    return { dir, green: out.find((l) => l.includes('✓ livré')), sleeps };
  }
  const declares = (dir: string, env: Record<string, string>) => {
    writeFileSync(env.CADENCE_DEPLOYED_FILE, `${advance(dir, 'nouveautés : horodatées')}\n`);
    advance(dir, 'chore: autre commit');
  };
  const moves = (dir: string) => void advance(dir, 'nouveautés : horodatées');

  it('sha déclaré, vérification passée au 2e essai → « (sha déclaré par le script) en N s — vérifié au 2e essai de la vérification 1/1 : statut 502 »', async () => {
    const { dir, green, sleeps } = await scriptDelivery(1, declares);
    expect(sleeps).toEqual([2_000]);
    const declared = lastDelivery(sharedStateDir(dir))!;
    expect(green).toMatch(new RegExp(`✓ livré : ${declared.slice(0, 7)} \\(sha déclaré par le script\\) en \\d+ s — vérifié au 2e essai de la vérification 1/1 : statut 502 \\(attendu 200\\)$`));
  });

  it('sha déclaré, vérification passée au 1er essai → pas de mention', async () => {
    const { green } = await scriptDelivery(0, declares);
    expect(green).toMatch(/✓ livré : [0-9a-f]{7} \(sha déclaré par le script\) en \d+ s$/);
    expect(green).not.toContain('vérifié');
  });

  it('tête déplacée, vérification passée au 3e essai → « (tête déplacée par le script depuis …) en N s — vérifié au 3e essai de la vérification 1/1 : statut 502 »', async () => {
    const { dir, green, sleeps } = await scriptDelivery(2, moves);
    expect(sleeps).toEqual([2_000, 2_000]);
    const head = lastDelivery(sharedStateDir(dir))!;
    expect(green).toMatch(
      new RegExp(`✓ livré : ${head.slice(0, 7)} \\(tête déplacée par le script depuis [0-9a-f]{7}\\) en \\d+ s — vérifié au 3e essai de la vérification 1/1 : statut 502 \\(attendu 200\\)$`),
    );
  });

  it('tête déplacée, vérification passée au 1er essai → pas de mention', async () => {
    const { green } = await scriptDelivery(0, moves);
    expect(green).toMatch(/✓ livré : [0-9a-f]{7} \(tête déplacée par le script depuis [0-9a-f]{7}\) en \d+ s$/);
    expect(green).not.toContain('vérifié');
  });
});
