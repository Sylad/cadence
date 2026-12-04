// L747 : `deliver --sha` refusait à tort un lot d'un plan en lecture seule sans champ de revue. Vécu 16-11 sur maritime E-A2 : dans un plan tenu
// par un autre outil (cadence.yaml plan.fields), un lot n'est « terminé » qu'à la livraison, jamais « prêt », et aucune revue ne s'y lit ; la garde
// le disait « ni terminé ni prêt », il a fallu livrer par le script du projet puis `deliver --constat`. La garde des plans natifs ne change pas.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deliveryLots } from '../src/plan/audit.js';
import { deliver, parseDeliverConfig, type DeliverDeps } from '../src/deliver/deliver.js';
import { headSha } from '../src/git.js';
import { Plan, type PlanFormat } from '../src/plan/plan.js';
import { appendDelivery, sharedStateDir } from '../src/session/state.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const FORMAT: PlanFormat = { lots: 'taches', fields: { title: ['titre'], status: ['etat'] }, statuses: { prevu: 'todo', en_cours: 'doing', livre: 'done' }, estimates: {} };
const CONFIG = parseDeliverConfig('deliver:\n  script: ./livrer.sh\n', 'cadence.yaml');

function deps(): { deps: DeliverDeps; execs: string[] } {
  const execs: string[] = [];
  return {
    execs,
    deps: {
      exec: (cmd) => {
        execs.push(cmd);
        return 0;
      },
      gh: () => [],
      ghReady: () => null,
      fetch: async () => ({ status: 200, text: 'ok' }),
      sleep: async () => {},
      now: () => 0,
    },
  };
}

/** Origine nue + dépôt poussé, base livrée ; `plan` écrit le plan initial, le reste suit dans le test. */
function pushed(plan: (dir: string) => void): { dir: string; base: string } {
  const origin = tempDir();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = gitRepo();
  plan(dir);
  git(dir, 'add', '.');
  commit(dir, 'chore: plan');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  const base = headSha(dir)!;
  appendDelivery(sharedStateDir(dir), '2026-11-15', base);
  return { dir, base };
}

function work(dir: string, file: string, message: string): string {
  writeFileSync(join(dir, file), `${message}\n`);
  git(dir, 'add', file);
  commit(dir, message);
  return headSha(dir)!;
}

const run = async (dir: string, plan: Plan, sha: string, dryRun = false) => {
  const out: string[] = [];
  const err: string[] = [];
  const d = deps();
  const code = await deliver(
    { root: dir, state: sharedStateDir(dir), plan, config: CONFIG, today: '2026-11-16', dryRun, sha, args: [], out: (l) => out.push(l), err: (l) => err.push(l) },
    d.deps,
  );
  return { code, out, err, execs: d.execs };
};

describe('L747 — deliver --sha sur un plan en lecture seule sans champ de revue', () => {
  const foreign = () => {
    const { dir, base } = pushed((d) => writeFileSync(join(d, 'taches.yaml'), 'taches:\n- { id: E-A2, titre: Alertes, etat: en_cours }\n- { id: E-A3, titre: Suite, etat: prevu }\n'));
    const sha = work(dir, 'a.txt', 'feat(E-A2): alertes');
    work(dir, 'b.txt', 'feat(E-A3): suite, au-dessus du sha');
    git(dir, 'push', '-q');
    return { dir, base, sha, plan: () => Plan.load(join(dir, 'taches.yaml'), { format: FORMAT }) };
  };

  it('R1 — le lot en cours dont les commits sont sous le sha se livre (E-A2, maritime 16-11), et la sortie le dit', async () => {
    const { dir, sha, plan } = foreign();
    const r = await run(dir, plan(), sha);
    expect(r.err.join('\n')).not.toContain('ni terminés ni prêts');
    expect(r.code).toBe(0);
    expect(r.execs).toEqual(['./livrer.sh']);
    expect(r.out.join('\n')).toContain(`Plan en lecture seule, sans champ de revue : E-A2 livré(s) avec leurs commits sous ${sha.slice(0, 7)}, relecture non vérifiée par cadence`);
  });

  it('R2 — seuls les lots dont les commits sont sous le sha sont nommés : E-A3, au-dessus, n\'en est pas', () => {
    const { dir, base, sha, plan } = foreign();
    expect(deliveryLots(plan(), dir, sha, base).map((l) => [l.id, l.blocking, l.unchecked])).toEqual([['E-A2', false, true]]);
  });

  it('R3 — la simulation nomme l\'état du lot et réussit', async () => {
    const { dir, sha, plan } = foreign();
    const r = await run(dir, plan(), sha, true);
    expect(r.code).toBe(0);
    expect(r.out).toContain('  E-A2 « Alertes » — en cours, plan en lecture seule sans revue : livré avec ses commits');
    expect(r.execs).toEqual([]);
  });

  it('R4 — plan natif : la garde reste entière, un lot en cours non relu bloque', async () => {
    const { dir } = pushed((d) => {
      // Adopté au jour des commits du test (helpers.commit les date du 2026-09-28) : un commit d'avant l'adoption ne compte pas.
      const p = Plan.create(join(d, '.cadence/raf.yaml'), 'demo', 'L', '2026-09-28');
      p.add('Alertes', '2026-09-28');
      p.save();
    });
    const sha = work(dir, 'a.txt', 'feat(L1): alertes');
    git(dir, 'push', '-q');
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'doing', '2026-09-28');
    const r = await run(dir, plan, sha);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toContain('contient des commits de lots ni terminés ni prêts : L1 (en cours, non relu)');
    expect(r.execs).toEqual([]);
  });
});
