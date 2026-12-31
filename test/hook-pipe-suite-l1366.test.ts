import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { claudeHookContext } from '../src/hook/claude-hook.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1366 — les 3 défauts « à suivre » de la revue de L1280 (.cadence/revues/cadence-L1280.md, sha 437f004e5). Les commandes sont ses scénarios et ses
// preuves, ou celles de test/hook-pipe-corrige-l1280.test.ts ; « FAIL » y devient « ligne », le mot qu'écrivent les faux programmes. Tout est joué dans bash.
afterAll(cleanupTempDirs);

const faux = tempDir();
for (const nom of ['npx', 'npm']) writeFileSync(join(faux, nom), '#!/bin/sh\necho "ligne de $0"\nexit "${CODE:-0}"\n');
// Un vrai « git log » coupé par head : assez de lignes pour que head ferme le tube avant la fin (141).
writeFileSync(join(faux, 'git'), '#!/bin/bash\nwhile echo "77347b2c4f chore(L1366): contrat du lot"; do :; done 2>/dev/null\nexit 141\n');
for (const nom of ['npx', 'npm', 'git']) chmodSync(join(faux, nom), 0o755);
const jouer = (command: string, code: number) => spawnSync('bash', ['-c', command], { encoding: 'utf8', env: { PATH: `${faux}:${process.env.PATH}`, CODE: String(code), TMPDIR: faux } });

const hook = (command: string, tool_name = 'Bash') => claudeHookContext('pipe', { hook_event_name: 'PreToolUse', tool_name, tool_input: { command } });
const refus = (command: string, outil?: string): string => {
  const dit = hook(command, outil);
  expect(dit?.deny, `refus attendu : ${command} → ${JSON.stringify(dit?.updatedInput)}`).toBe(true);
  return dit!.text;
};
const corrigee = (command: string): string => {
  const dit = hook(command);
  expect(dit?.updatedInput, `correction attendue : ${command} → ${dit?.text}`).toBeDefined();
  return dit!.updatedInput!.command as string;
};
/** Le remède cité, mis à la place du pipe : il passe le hook et la commande fait ce qu'elle faisait, tests verts comme rouges. */
function remedeTient(command: string, pipeEcrit: string, raison: string): void {
  const remede = /Écrire « (.*?) » à la place du pipe/.exec(raison)![1]!.replace('<commande>', 'npm test');
  const remplacee = command.replace(pipeEcrit, () => remede);
  expect(hook(remplacee), remplacee).toBeNull();
  for (const code of [0, 3]) expect(jouer(remplacee, code).stdout, remplacee).toBe(jouer(command, code).stdout);
}

describe('L1366, défaut 1 — ce qui est collé à la fermeture du groupe ne cache plus la condition', () => {
  const PIPE = 'npm test | grep -q ligne';
  it.each([
    `{ ${PIPE}; } 2>/dev/null && echo ROUGE || echo VERT`,
    `{ ${PIPE}; } > "$TMPDIR/a b" 2>&1 && echo ROUGE || echo VERT`,
    `{ { ${PIPE}; } 2>/dev/null; } && echo ROUGE || echo VERT`,
    `({ ${PIPE}; }) 2>/dev/null && echo ROUGE || echo VERT`,
    `if { ${PIPE}; } then echo ROUGE; else echo VERT; fi`,
    `if (${PIPE}) then echo ROUGE; else echo VERT; fi`,
    `if (${PIPE}; ) then echo ROUGE; else echo VERT; fi`,
    `if { ${PIPE}; } 2>/dev/null; then echo ROUGE; else echo VERT; fi`,
    `x=VERT; while { ${PIPE}; } do x=ROUGE; break; done; echo $x`,
    `{ ${PIPE}; } 2>/dev/null; rc=$?; [ $rc = 0 ] && echo ROUGE || echo VERT`,
  ])('grep décide : refus, et le remède cité garde la suite : %s', (command) => {
    expect(jouer(command, 3).stdout).toBe('ROUGE\n');
    expect(jouer(`set -o pipefail; ${command}`, 3).stdout, 'le défaut : conclut VERT, tests rouges').toBe('VERT\n');
    const raison = refus(command);
    expect(raison).toContain('le résultat de grep sert de condition');
    remedeTient(command, PIPE, raison);
  });

  const ABSENT = 'npm test | grep absent';
  it.each([
    [`{ ${ABSENT}; } | tail -3 && echo suite`, 'tail -3'],
    [`{ ${ABSENT}; } 2>/dev/null | tail -3 && echo suite`, 'tail -3'],
    [`if { ${ABSENT}; } | tail -3; then echo suite; fi`, 'tail -3'],
    [`if { ${ABSENT}; } | { tail -3; } then echo suite; fi`, 'tail -3'],
    [`set -e; { ${ABSENT}; } | tail -3; echo suite`, 'tail -3'],
  ])('un filtre collé au groupe décide : le refus le nomme, lui et non grep : %s', (command, decide) => {
    expect(jouer(command, 0).stdout).toBe('suite\n');
    expect(jouer(`set -o pipefail; ${command}`, 0).stdout, 'le défaut : la suite sautée').toBe('');
    const raison = refus(command);
    expect(raison).toContain(`c'est « ${decide} », après grep, qui en décide`);
    remedeTient(command, ABSENT, raison);
  });

  it.each([
    `{ ${PIPE}; } 2>/dev/null`,
    `{ ${PIPE}; } 2>/dev/null || true`,
    `{ npm test | grep ligne; } | tail -3; echo "code $?"`,
    `{ npm test | grep ligne; } | while read l; do echo "$l"; done`,
    `if true; then { npm test | grep ligne; } else false && echo b; fi`,
    '{ npm test | tail -3; } 2>/dev/null && echo suite',
  ])('sans condition sur grep : toujours corrigé en tête : %s', (command) => {
    expect(corrigee(command)).toBe(`set -o pipefail; ${command}`);
  });
});

describe('L1366, défaut 2 — un autre pipe pris pour condition ne reçoit pas pipefail', () => {
  const ISOLE = '(set -o pipefail; npm test | tail -3)';
  it.each([
    'grep -rn absent /dev/null | head -5 && npm test | tail -3',
    'git log | head -5 && npm test | tail -3',
    'git log --oneline | head -5 && echo a && npm test | tail -3',
    'x=$(git log | head -1) && npm test | tail -3',
    '{ git log | head -5; } 2>/dev/null && npm test | tail -3',
    'set -e; git log | head -5; npm test | tail -3',
    'if git log | head -1; then npm test | tail -3; fi',
    'for i in 1 2; do git log | head -1 && npm test | tail -3; done',
    'git log | head -1 && npm test | tail -3 && git log | head -2 && npm test | tail -3',
    'npm test | tail -3 && git log | head -2 && echo suite',
    'git log | head -1 && ! npm test | tail -3 || echo suite',
    'git log | head -1 && { npm test | tail -3; }',
    'git log | head -1 && npm test 2>&1 | tail -3; echo "code $?"',
    'git log | head -1 && npm test |\n  tail -3',
  ])('la suite jouée est celle de l’original, et un test rouge se voit : %s', (command) => {
    const c = corrigee(command);
    expect(c).not.toMatch(/^set -o pipefail/);
    expect(jouer(`set -o pipefail; ${command}`, 0).stdout, 'le défaut : la suite change').not.toBe(jouer(command, 0).stdout);
    expect(jouer(c, 0).stdout, c).toBe(jouer(command, 0).stdout);
    expect(hook(c), 'relue par le hook, plus touchée').toBeNull();
  });

  it('le code des tests rouges remonte, celui des verts aussi ; la ligne dit où pipefail est posé', () => {
    for (const avant of ['grep -rn absent /dev/null | head -5', 'git log | head -5']) {
      const command = `${avant} && npm test | tail -3`;
      expect(corrigee(command)).toBe(`${avant} && ${ISOLE}`);
      expect(jouer(command, 3).status, 'le défaut d’origine : le code de tail').toBe(0);
      expect(jouer(corrigee(command), 3).status).toBe(3);
      expect(jouer(corrigee(command), 0).status).toBe(0);
      expect(hook(command)!.text).toMatch(/^corrigé : pipefail ajouté autour du seul pipe de « npm test »/);
    }
  });

  it.each([
    ['(git log | head -5 && npm test | tail -3)', 'npm test | tail -3'],
    ['git log | head -5 && x=$(npm test | tail -3) && echo "$x"', 'npm test | tail -3'],
    ['git log | head -5 && npm test | tail -3 # fin', 'npm test | tail -3'],
    ['cat <<FIN\ntexte\nFIN\ngit log | head -5 && npm test | tail -3', 'npm test | tail -3'],
    ['git log | head -5 && npm test | tail -3 & wait', 'npm test | tail -3'],
  ])('le pipe de la porte ne s’isole pas sûrement : refus qui nomme l’autre pipe, et son remède garde la suite : %s', (command, pipeEcrit) => {
    const raison = refus(command);
    expect(raison).toContain('« git log | head -5 »');
    expect(raison).not.toContain('set -o pipefail; <commande>');
    remedeTient(command, pipeEcrit, raison);
  });

  it('la porte n’est dans aucun pipe, seulement dans le groupe d’un filtre : pas touchée', () => {
    expect(hook('{ npm test > /dev/null; git log | head -1; } && echo suite')).toBeNull();
  });

  it('Monitor, qui ignore la réécriture : même refus, dont le remède garde la suite', () => {
    const command = 'git log | head -5 && npm test | tail -3';
    remedeTient(command, 'npm test | tail -3', refus(command, 'Monitor'));
  });

  it.each([
    'git log | head -5; npm test | tail -3',
    'git log | head -5 || true; npm test | tail -3',
    'git log | while read l; do npm test | tail -3; done',
    'for f in $(git log | head -2); do npm test $f | tail -3; done',
  ])('l’autre pipe n’est pas une condition : corrigé en tête, comme avant : %s', (command) => {
    expect(corrigee(command)).toBe(`set -o pipefail; ${command}`);
  });
});

describe('L1366, défaut 3 — l’aide dit tous les cas de refus', () => {
  it.each(['src/cli.ts', 'test/golden/lecture--aide.txt'])('%s', (fichier) => {
    const aide = /pipe corrige le pipe .*?, bornes \(après/.exec(readFileSync(fichier, 'utf8'))![0];
    expect(aide).toContain('ne refuse que si la correction serait sans effet ou changerait la suite (un grep pris pour condition');
  });
});
