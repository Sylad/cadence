// L1346, relecture (défaut 1) : les lots d'un commit d'une fournée sont ceux que son SUJET désigne, par la règle de `raf commits` (critère 4) ; un id cité
// en passant (corps, description d'un `plan:`, commit `registre:`) n'est pas un commit du lot, et l'audit `lot-dans-le-commit` lit de même. Les sujets sont
// ceux que la relecture a relevés sur main ; chaque message est ici un vrai commit dans un dépôt jetable.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { noterLotsSansCommit, phraseLots } from '../scripts/fournee-run.mjs';
import { CONSIGNES, lireSession } from '../scripts/respect-consignes.mjs';
import { tempDir } from './helpers.js';

/** Les lots sans commit d'une fournée dont le run a fait ces commits (chaque commit : son sujet, puis ses paragraphes de corps). */
function sansCommit(lots: string[], ...commits: string[][]): string[] | null | undefined {
  const d = tempDir(), g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d });
  g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'base'); g('checkout', '-q', '-b', 'run');
  commits.forEach((paragraphes, i) => {
    writeFileSync(join(d, `f${i}`), 'x'); g('add', `f${i}`); g('commit', '-q', ...paragraphes.flatMap((p) => ['-m', p]));
  });
  const e: { lot: string; lots: string[]; worktree: string; etat: string; lots_sans_commit?: string[] | null } = { lot: lots[0]!, lots, worktree: d, etat: 'integre' };
  return noterLotsSansCommit(e, 'main').lots_sans_commit;
}

/** Le verdict de l'audit `lot-dans-le-commit` pour une session de ces lots qui a fait ce commit. */
function audit(lots: string[], ...paragraphes: string[]): boolean | undefined {
  const brief = `# La demande\n\n${phraseLots({ lot: lots[0], lots }, 'feat')}`;
  const command = `git commit ${paragraphes.map((p) => `-m "${p}"`).join(' ')}`;
  const l = [{ type: 'user', cwd: '/c', message: { role: 'user', content: brief } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] } }];
  return CONSIGNES.find((c) => c.id === 'lot-dans-le-commit')!.mesure(lireSession(l.map((x) => JSON.stringify(x)).join('\n'), 'f.jsonl'))?.ok;
}

describe('L1346, défaut 1 : « sans commit » lit le sujet, comme raf commits', () => {
  it('un lot cité dans le corps d\'un commit n\'a pas pour autant un commit', () => {
    expect(sansCommit(['L1', 'L2'], ['feat(L1): le compteur', 'L2 n\'est pas fait : il demande un choix du lead.'])).toEqual(['L2']);
  });

  it('cité en passant dans le sujet (portée d\'un autre lot, plan:, registre:) non plus', () => {
    expect(sansCommit(['L1138', 'L1188', 'L1242'], ['feat(L1138): a'],
      ['docs(L1188): le fragment cite d\'abord le lot qui porte le travail (L1242 n\'a pas de commit à son nom)'])).toEqual(['L1242']);
    expect(sansCommit(['L902', 'L900'], ['plan: L902 non conforme (conflit avec L900), à refaire depuis main'])).toEqual(['L900']);
    expect(sansCommit(['L936', 'L937', 'L938'], ['registre: D-45 (3 pistes du bilan d usage) → L936, L937, L938'])).toEqual(['L936', 'L937', 'L938']);
  });

  it('les formes que raf commits compte restent comptées ; la tâche sœur d\'une sous-tâche listée ne la fait pas', () => {
    expect(sansCommit(['L1', 'L2', 'L3', 'L4'], ['feat(L1, L2): a'], ['L3: b'], ['corrige le compteur (L4)'])).toEqual([]);
    expect(sansCommit(['L1', 'L2'], ['plan: L1, L2 clos'])).toEqual([]);
    expect(sansCommit(['L1', 'AB-1'], ['fix(L1/t2): a'], ['AB-1 : b'])).toEqual([]);
    expect(sansCommit(['L4/t18', 'L5'], ['fix(L4/t19): la tâche sœur'], ['feat(L5): b'])).toEqual(['L4/t18']);
  });

  it('l\'audit d\'une fournée refuse tout sujet qui désigne un lot hors d\'elle, ou aucun des siens', () => {
    expect(audit(['L1309', 'L1307'], 'plan: L1307, L1308 (D-136)')).toBe(false);
    expect(audit(['L4/t18', 'L5'], 'fix(L4/t18, L4/t19): a')).toBe(false);
    expect(audit(['L3/t10', 'L5'], 'fix(L3/t10, L3/t13): a')).toBe(false);
    expect(audit(['L1', 'AB-1'], 'feat(AB-1, AB-2): correction')).toBe(false);
    expect(audit(['L1', 'AB-1'], 'feat(AB-1, AB-3): correction')).toBe(false);
    expect(audit(['L1', 'L2'], 'chore: rien', 'L1 reste à faire')).toBe(false);
  });

  it('il accepte un sujet de la fournée, ce qu\'il cite en passant compris ; la consigne dit que le sujet cite l\'id', () => {
    expect(audit(['L1', 'L2'], 'feat(L1): a', 'Refs L9.')).toBe(true);
    expect(audit(['L1', 'L2'], 'feat(L1, L2): a (voir L9)')).toBe(true);
    expect(audit(['L4', 'L5'], 'feat(L4/t19): a')).toBe(true);
    expect(phraseLots({ lot: 'L1', lots: ['L1', 'L2'] }, 'feat')).toContain('dont le sujet cite l\'id de ce lot');
  });
});
