import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPlanConfig } from '../src/plan-config.js';
import { planCommitMessage } from '../src/plan-commit.js';

import { run as cadence } from '../src/cli.js';
import { gitRepo, tempDir } from './helpers.js';
import { git } from './orchestrate-harness.js';
import { ecritAcceptation } from './accept-helpers.js';
import { sceller } from './montage-sans-vague.js';

// L343 — le message des commits de plan est réglable (plan.commit) (issue #15).

const yaml = (commit: string) => `plan:\n  commit: ${JSON.stringify(commit)}\n`;
const config = (text: string) => {
  const f = join(tempDir(), 'cadence.yaml');
  writeFileSync(f, text);
  return () => readPlanConfig(f);
};

describe('R1 — plan.commit : le gabarit est lu et validé', () => {
  it('R1 — absent, aucun gabarit ; posé, il est lu tel quel', () => {
    expect(config('plan:\n  project: x\n')()?.commit).toBeUndefined();
    expect(config(yaml('chore({lot}): {action}'))()?.commit).toBe('chore({lot}): {action}');
  });
  it('R1 — un gabarit sans {lot}, vide, sur deux lignes ou avec un mot inconnu est refusé', () => {
    expect(config(yaml('chore: {action}'))).toThrow(/plan\.commit doit contenir \{lot\}/);
    expect(config(yaml(' '))).toThrow(/plan\.commit est vide/);
    expect(config(yaml('chore({lot}):\n{action}'))).toThrow(/une ligne/);
    expect(config(yaml('chore({lot}): {actoin}'))).toThrow(/\{actoin\} inconnu/);
    expect(config('plan:\n  commit: 3\n')).toThrow(/plan\.commit doit être un gabarit/);
  });
});

describe('R2 — le message : défaut inchangé, gabarit avec lot, action, vague', () => {
  it('R2 — sans gabarit, les messages d\'avant, en vague et hors vague', () => {
    expect(planCommitMessage(undefined, { lot: 'L17', action: 'démarré', wave: 'w1' })).toBe('plan: L17 démarré (orchestrate w1)');
    expect(planCommitMessage(undefined, { lot: 'L17', action: "test d'acceptation rescellé (t.ts)" })).toBe("plan: L17 test d'acceptation rescellé (t.ts)");
  });
  it('R2 — le gabarit remplace {lot}, {action} et {vague}', () => {
    expect(planCommitMessage('chore({lot}): {action} [{vague}]', { lot: 'L17', action: 'démarré', wave: 'w1' })).toBe('chore(L17): démarré [w1]');
  });
  it('R2 — hors vague, le groupe entre parenthèses qui porte {vague} disparaît au lieu de laisser « (orchestrate ) »', () => {
    expect(planCommitMessage('chore({lot}): {action} (orchestrate {vague})', { lot: 'L17', action: 'rescellé' })).toBe('chore(L17): rescellé');
  });
  it('R2 — un $& ou $1 dans une action reste littéral', () => {
    expect(planCommitMessage('chore({lot}): {action}', { lot: 'L1', action: 'cout $& $1' })).toBe('chore(L1): cout $& $1');
  });
});

describe('R3 — le gabarit s\'applique à tous les commits de plan écrits par cadence', () => {
  it('R3 — spec reseal : le commit de la note du lot porte le gabarit', () => {
    const repo = gitRepo();
    const a = ecritAcceptation(repo);
    const cli = (...argv: string[]) => cadence(argv, { cwd: repo, env: { RAF_TODAY: '2026-10-12' }, out: () => {}, err: () => {}, now: () => new Date('2026-10-12T10:00:00') });
    cli('init', '--project', 'demo');
    cli('add', 'Lot un');
    cli('start', 'L1');
    writeFileSync(join(repo, 'cadence.yaml'), yaml('chore({lot}): {action}'));
    git(repo, 'add', '--', 'cadence.yaml', a.test, a.json, '.cadence');
    git(repo, 'commit', '-q', '-m', 'test(L1): base');
    sceller(repo, a.json);
    git(repo, 'add', '--', a.json);
    git(repo, 'commit', '-q', '-m', 'test(L1): scellée');
    writeFileSync(join(repo, a.test), `${readFileSync(join(repo, a.test), 'utf8')}// corrigé\n`);
    expect(cli('spec', 'reseal', 'L1', a.test, '--reason', 'le test contredit la fiche')).toBe(0);
    expect(git(repo, 'log', '-1', '--format=%s')).toBe("chore(L1): test d'acceptation rescellé");
  });
});
