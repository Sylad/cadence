// L1201 (claude-code-codex L141, 17-12) : le site (Cloudflare Pages, `ci: none`) se construit à la tête poussée. `cadence deliver --sha <lot>`
// cherchait la version du sha du lot alors que le site servait la tête, un commit de plan seul au-dessus : échec après 600 s.
// Données : le titre du lot L1201 dans le plan réel du dépôt (`.cadence/raf.yaml`, lu par lotsDuPlanReel) et sa note du 30-12
// (« ci: none, commit de plan au-dessus, cadence deliver --sha → « vérification en échec » ») ; le site imite Pages, il sert un seul sha.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { deliver, parseDeliverConfig, TIMED_OUT, type DeliverDeps } from '../src/deliver/deliver.js';
import { constat } from '../src/deliver/deliver-constat.js';
import { headSha } from '../src/git.js';
import { lastDelivery, readFailedEntries, sharedStateDir as stateDir } from '../src/session/state.js';
import { cleanupTempDirs, commit } from './helpers.js';
import { ctx, fakeDeps, livre, planCommit, sourceCommit } from './deliver-ci-plan-seul-banc.js';
import { lotsDuPlanReel } from './plan-reel.js';

afterEach(cleanupTempDirs);

const START = Date.UTC(2026, 11, 17, 18, 0, 0);
/** La forme du vécu : Pages, aucune étape de déploiement, la version lue sur le site, 600 s de délai. */
const PAGES_YAML = 'deliver:\n  ci: none\n  verifyTimeout: 600\n  verify:\n    - url: https://site.example/version.json\n      contains: ${SHORT}\n';
const PAGES = parseDeliverConfig(PAGES_YAML, 'cadence.yaml');
const COMMAND = parseDeliverConfig('deliver:\n  ci: none\n  verifyTimeout: 600\n  verify:\n    - command: ./version.sh\n', 'cadence.yaml');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const s7 = (sha: string) => sha.slice(0, 7);

/** Un dépôt poussé, le commit du lot, puis `plans` commits de plan seul au-dessus, poussés. */
async function lotSousLePlan(plans = 1): Promise<{ dir: string; lot: string; head: string }> {
  const dir = await livre();
  sourceCommit(dir, 'feat(L141): écran');
  const lot = headSha(dir)!;
  for (let i = 1; i <= plans; i++) planCommit(dir, `L141 clos ${i}`);
  return { dir, lot, head: headSha(dir)! };
}

/** Le site : il sert le sha que rend `served`, à l'url comme à la commande de version ; chaque version cherchée par la commande est notée. */
function site(served: () => string, over: Partial<DeliverDeps> = {}) {
  const asked: string[] = [];
  const h = fakeDeps(START, {
    fetch: async () => ({ status: 200, text: `{"version":"${s7(served())}"}` }),
    exec: (_cmd, env) => {
      asked.push(env.CADENCE_SHORT);
      return env.CADENCE_SHA === served() && env.CADENCE_SHORT === s7(served()) ? 0 : 1;
    },
    ...over,
  });
  return { ...h, asked };
}

describe('L1201 — deliver --sha, le site sert la tête poussée', () => {
  it('le cas du plan réel : le lot décrit bien ce que ce fichier rejoue', () => {
    const lot = lotsDuPlanReel().find((l) => l.id === 'L1201')!;
    expect(lot.title).toContain('Accepter la version de la tête quand les commits entre le sha et elle ne touchent que le plan, et le dire');
  });

  it.each([['url', PAGES], ['command', COMMAND]])('le vécu (%s) : un commit de plan seul au-dessus, vert au premier essai, la tête acceptée est dite', async (_n, config) => {
    const { dir, lot, head } = await lotSousLePlan();
    const h = site(() => head);
    const { c, out, err } = ctx(dir, config, { sha: lot });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(err).toEqual([]);
    const text = out.join('\n');
    expect(text).toContain(`tête poussée ${s7(head)} (origin/main), 1 commit de plan seul au-dessus de ${s7(lot)} : sa version est acceptée aussi`);
    expect(text).toMatch(new RegExp(`✓ livré et vérifié : ${s7(lot)} en 0 s — vérification 1/1 passée à la tête poussée ${s7(head)} \\(origin/main\\), plan seul au-dessus de ${s7(lot)}$`));
    expect(h.clock()).toBe(START);
    expect(lastDelivery(stateDir(dir))).toBe(lot); // le journal garde le sha demandé
  });

  it('0 échec de contrôle de version sur une tête plan seul : 1, 2 et 5 commits de plan, registre des demandes compris', async () => {
    let failures = 0;
    for (const n of [1, 2, 5]) {
      const { dir, lot } = await lotSousLePlan(n);
      mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
      writeFileSync(join(dir, '.cadence/demandes/D-41.json'), '{}\n');
      git(dir, 'add', '.');
      commit(dir, 'registre: D-41');
      git(dir, 'push', '-q');
      const head = headSha(dir)!;
      failures += await deliver(ctx(dir, PAGES, { sha: lot }).c, site(() => head).deps);
    }
    expect(failures).toBe(0);
  });

  it('le site sert encore le sha du lot (tête pas construite) : vert, sans prétendre avoir vu la tête', async () => {
    const { dir, lot } = await lotSousLePlan();
    for (const config of [PAGES, COMMAND]) {
      const { c, out } = ctx(dir, config, { sha: lot });
      expect(await deliver(c, site(() => lot).deps)).toBe(0);
      expect(out.at(-1)).not.toContain('passée à la tête');
    }
  });

  it('un commit de code au-dessus, même sous un commit de plan : la tête n\'est pas acceptée, le message ne cherche que le sha', async () => {
    const { dir, lot } = await lotSousLePlan();
    sourceCommit(dir, 'chore(plan): sujet trompeur'); // les fichiers décident, pas le sujet
    planCommit(dir, 'encore du plan');
    const head = headSha(dir)!;
    const { c, out, err } = ctx(dir, PAGES, { sha: lot });
    expect(await deliver(c, site(() => head).deps)).toBe(1);
    expect(err).toEqual([`deliver : vérification en échec après 600 s : GET https://site.example/version.json → 200, contient « ${s7(lot)} » — « ${s7(lot)} » absent de la réponse`]);
    expect(out.join('\n')).not.toContain('tête poussée');
  });

  it('le site ne sert ni la tête ni le sha : rouge, les deux versions cherchées sont nommées', async () => {
    const { dir, lot, head } = await lotSousLePlan();
    const { c, err } = ctx(dir, PAGES, { sha: lot });
    expect(await deliver(c, site(() => 'f95b7910000').deps)).toBe(1);
    expect(err[0]).toContain(`— « ${s7(lot)} » absent de la réponse ; à la tête poussée ${s7(head)} (origin/main), plan seul au-dessus : « ${s7(head)} » absent de la réponse`);
    expect(readFailedEntries(stateDir(dir)).at(-1)?.sha).toBe(lot);
  });

  it('la même cause aux deux shas n\'est dite qu\'une fois', async () => {
    const { dir, lot, head } = await lotSousLePlan();
    const { c, err } = ctx(dir, PAGES, { sha: lot });
    expect(await deliver(c, site(() => head, { fetch: async () => ({ status: 503, text: '' }) }).deps)).toBe(1);
    expect(err[0]).toMatch(new RegExp(`— statut 503 \\(attendu 200\\), de même à la tête poussée ${s7(head)} \\(origin/main\\), plan seul au-dessus$`));
  });

  it('la tête change pendant l\'attente : un plan poussé entre deux essais est accepté, un commit de code retire l\'acceptation', async () => {
    for (const code of [false, true]) {
      const { dir, lot } = await lotSousLePlan();
      let pushed = false;
      const h = site(() => (pushed ? headSha(dir)! : 'f95b7910000'));
      const sleep = h.deps.sleep;
      h.deps.sleep = async (ms) => {
        if (!pushed) (code ? sourceCommit(dir, 'feat(L142): suite') : planCommit(dir, 'L142 ouvert'));
        pushed = true;
        await sleep(ms);
      };
      const { c, out, err } = ctx(dir, PAGES, { sha: lot });
      expect(await deliver(c, h.deps)).toBe(code ? 1 : 0);
      if (code) expect(err[0]).toMatch(/absent de la réponse$/);
      else expect(out.at(-1)).toContain(`passée à la tête poussée ${s7(headSha(dir)!)} (origin/main)`);
    }
  });

  it('livrer HEAD, un commit de plan poussé pendant l\'attente : la nouvelle tête est acceptée', async () => {
    const dir = await livre();
    sourceCommit(dir, 'feat(L141): écran');
    const lot = headSha(dir)!;
    let pushed = false;
    const h = site(() => (pushed ? headSha(dir)! : 'f95b7910000'));
    const sleep = h.deps.sleep;
    h.deps.sleep = async (ms) => {
      if (!pushed) planCommit(dir, 'L141 clos');
      pushed = true;
      await sleep(ms);
    };
    const { c, out } = ctx(dir, PAGES);
    expect(await deliver(c, h.deps)).toBe(0);
    expect(out.at(-1)).toContain(`✓ livré et vérifié au 2e essai de la vérification 1/1`);
    expect(out.at(-1)).toContain(`tête poussée ${s7(headSha(dir)!)} (origin/main), plan seul au-dessus de ${s7(lot)}`);
  });

  it.each([
    ['ci: github', 'ci: github'],
    ['ci: commande', 'ci: { command: "true" }'],
    ['deploy', 'ci: none\n  deploy: ["true"]'],
  ])('%s : le projet déploie le sha demandé, seul ce sha est cherché', async (_n, how) => {
    const { dir, lot, head } = await lotSousLePlan();
    const config = parseDeliverConfig(`deliver:\n  ${how}\n  verify:\n    - url: https://site.example/\n      contains: \${SHORT}\n`, 'cadence.yaml');
    const { c, out } = ctx(dir, config, { sha: lot });
    expect(await deliver(c, site(() => head, { exec: () => 0 }).deps)).toBe(1);
    expect(out.join('\n')).not.toContain('tête poussée');
  });

  it('script du projet, ou aucun plan chargé : seul le sha demandé est cherché', async () => {
    const { dir, lot, head } = await lotSousLePlan();
    const script = parseDeliverConfig('deliver:\n  script: ./livrer.sh\n  verify:\n    - url: https://site.example/\n      contains: ${SHORT}\n', 'cadence.yaml');
    expect(await deliver(ctx(dir, script, { sha: lot }).c, site(() => head, { exec: () => 0, gh: () => [] }).deps)).toBe(1);
    expect(await deliver(ctx(dir, PAGES, { sha: lot, plan: null }).c, site(() => head).deps)).toBe(1);
  });

  it('deux branches au même plan : la tête d\'une branche de travail poussée n\'est pas celle que le site construit', async () => {
    const { dir, lot } = await lotSousLePlan(0);
    git(dir, 'checkout', '-q', '-b', 'travail');
    git(dir, 'push', '-q', '-u', 'origin', 'travail');
    planCommit(dir, 'L141 clos sur la branche');
    const head = headSha(dir)!;
    expect(await deliver(ctx(dir, PAGES, { sha: lot }).c, site(() => head).deps)).toBe(1);
  });

  it('commit de plan non poussé : il ne compte pas, la tête poussée est le sha', async () => {
    const { dir, lot } = await lotSousLePlan(0);
    writeFileSync(join(dir, '.cadence/notes.md'), 'x\n');
    git(dir, 'add', '.');
    commit(dir, 'plan: note locale');
    const { c, out } = ctx(dir, PAGES, { sha: lot });
    expect(await deliver(c, site(() => headSha(dir)!).deps)).toBe(1);
    expect(out.join('\n')).not.toContain('tête poussée');
  });

  it('une url sans version est demandée une seule fois par essai, et rien n\'est dit de la tête', async () => {
    const { dir, lot, head } = await lotSousLePlan();
    const config = parseDeliverConfig('deliver:\n  ci: none\n  verify:\n    - url: https://site.example/health\n', 'cadence.yaml');
    let calls = 0;
    const { c, out } = ctx(dir, config, { sha: lot });
    expect(await deliver(c, site(() => head, { fetch: async () => (calls++, { status: 200, text: '' }) }).deps)).toBe(0);
    expect(calls).toBe(1);
    expect(out.join('\n')).not.toContain('tête poussée');
  });

  it('une commande qui attend elle-même sa version passe, que le site serve la tête ou reste au sha', async () => {
    const { dir, lot, head } = await lotSousLePlan();
    for (const served of [head, lot]) {
      let clock = START;
      const h = site(() => served, {
        now: () => clock,
        sleep: async (ms) => void (clock += ms),
        exec: (_cmd, env, timeoutMs) => {
          if (env.CADENCE_SHA === served) return 0;
          clock += timeoutMs;
          return TIMED_OUT;
        },
      });
      expect(await deliver(ctx(dir, COMMAND, { sha: lot }).c, h.deps)).toBe(0);
    }
  });

  it('--dry-run dit que la version de la tête sera acceptée, sans rien lancer', async () => {
    const { dir, lot, head } = await lotSousLePlan(2);
    const h = site(() => head);
    const { c, out } = ctx(dir, PAGES, { sha: lot, dryRun: true });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(out.join('\n')).toContain(`tête poussée ${s7(head)} (origin/main), 2 commits de plan seul au-dessus de ${s7(lot)} : sa version est acceptée aussi`);
    expect(h.execs).toEqual([]);
  });
});

describe('L1201 — les chemins voisins qui rejouent deliver.verify à un sha choisi', () => {
  it('deliver --constat <lot> : inscrit, la ligne nomme la version vue ; un commit de code au-dessus le refuse', async () => {
    const { dir, lot, head } = await lotSousLePlan();
    const deps = (served: string) => ({ ...site(() => served).deps, deployed: () => '' });
    const ok = ctx(dir, PAGES, { sha: lot });
    expect(await constat(ok.c, deps(head))).toBe(0);
    expect(ok.out[0]).toBe(`✓ GET https://site.example/version.json → 200, contient « ${s7(head)} » (tête poussée ${s7(head)} (origin/main), plan seul au-dessus de ${s7(lot)})`);
    expect(lastDelivery(stateDir(dir))).toBe(lot);
    sourceCommit(dir, 'feat(L142): suite');
    const ko = ctx(dir, PAGES, { sha: head });
    expect(await constat(ko.c, deps(headSha(dir)!))).toBe(1);
  });

  it('cadence verify --sha <lot>, par la ligne de commande et une vraie commande sh', async () => {
    const { dir, lot, head } = await lotSousLePlan();
    writeFileSync(join(dir, 'cadence.yaml'), `deliver:\n  ci: none\n  verify:\n    - command: test "$CADENCE_SHA" = ${head}\n`);
    const lines: string[] = [];
    const io = { cwd: dir, env: { RAF_TODAY: '2026-12-31' }, out: (l: string) => lines.push(l), err: (l: string) => lines.push(l), now: () => new Date('2026-12-31T12:00:00') };
    expect(await run(['verify', '--sha', lot], io)).toBe(0);
    expect(lines.join('\n')).toContain(`(tête poussée ${s7(head)} (origin/main), plan seul au-dessus de ${s7(lot)})`);
    writeFileSync(join(dir, '.cadence/raf.yaml'), 'lots: [\n'); // plan illisible : les vérifications sont rejouées, et la cause est dite
    lines.length = 0;
    expect(await run(['verify', '--sha', lot], io)).toBe(1);
    expect(lines.join('\n')).toContain('plan non lu, seule la version de');
  });
});
