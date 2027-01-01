import { spawnSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1280 + L1271 — le hook « pipe » corrige la commande (updatedInput) au lieu de la refuser. Les commandes corrigées sont jouées dans un vrai bash ; les
// portes y sont de faux programmes au code choisi. Commandes prises au dépôt : « npx vitest run --help | tail -1 » (docs/etudes/2026-11-25-code-mode-banc-court.md,
// ligne 109), « cadence verify --gate … | tail -1 » (.cadence/raf.yaml, lot du push de evatosorus, 29-10), « raf …, tsc, vitest, push | tail » (lot L1271).
// Les 3 commandes refusées le 29-12 (critère 4 de L1280) viennent des journaux de session de Claude Code : voir leur describe.
afterAll(cleanupTempDirs);

type Sortie = { systemMessage?: string; hookSpecificOutput: { updatedInput?: Record<string, unknown>; additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };
async function pipe(tool_input: Record<string, unknown>, tool_name = 'Bash'): Promise<Sortie | null> {
  const out: string[] = [];
  const stdin = () => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input });
  expect(await run(['claude-hook', 'pipe'], { cwd: process.cwd(), env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date(), stdin })).toBe(0);
  return out.length ? JSON.parse(out.join('\n')) as Sortie : null;
}
const corrigee = async (command: string): Promise<string> => (await pipe({ command }))!.hookSpecificOutput.updatedInput!.command as string;

/** Un dossier de faux programmes (npx, npm, git, tsc, cadence, raf) qui écrivent une ligne et sortent avec `$CODE`. */
const faux = tempDir();
for (const nom of ['npx', 'npm', 'git', 'tsc', 'cadence', 'raf', 'python3']) {
  writeFileSync(join(faux, nom), '#!/bin/sh\necho "ligne de $0"\nexit "${CODE:-0}"\n');
  chmodSync(join(faux, nom), 0o755);
}
// rg n'est pas installé partout (runner GitHub) : un vrai filtre, à son nom.
writeFileSync(join(faux, 'rg'), '#!/bin/sh\nexec grep "$@"\n', { mode: 0o755 });
const jouer = (command: string, code: number) => spawnSync('bash', ['-c', command], { encoding: 'utf8', env: { PATH: `${faux}:${process.env.PATH}`, CODE: String(code), TMPDIR: faux } });

describe('L1280 — la commande corrigée rend le code de sortie de la commande de tête', () => {
  it.each([
    'npx vitest run | tail -5',
    'tsc --noEmit | tail',
    'git push origin main | tail -3',
    'raf done L1 | tail -3',
    'cadence verify --gate 2>&1 | tail -1',
    '# la porte\nnpm test 2>&1 | tail -5',
    'cat > /dev/null <<\'FIN\'\ntexte\nFIN\nnpm test | grep ligne',
    'npm test |\n  head -50',
    '(npm test) | tail',
    'x=$(npm test | tail -3)',
    'npm test | tail; exit $?',
  ])('%s', async (command) => {
    const c = await corrigee(command);
    expect(jouer(command, 3).status, 'le défaut : le code du filtre').toBe(0);
    expect(jouer(c, 3).status).toBe(3);
    expect(jouer(c, 0).status).toBe(0);
    expect(jouer(c, 0).stdout).toBe(jouer(command, 0).stdout);
  });

  it('la commande corrigée, relue par le hook, n’est plus touchée', async () => {
    expect(await pipe({ command: await corrigee('npx vitest run | tail -5') })).toBeNull();
  });

  it('les autres champs de l’appel sont recopiés : updatedInput remplace toute l’entrée', async () => {
    const r = await pipe({ command: 'npm test | tail', timeout: 600000, description: 'Joue les tests', run_in_background: true });
    expect(r!.hookSpecificOutput.updatedInput).toEqual({ command: 'set -o pipefail; npm test | tail', timeout: 600000, description: 'Joue les tests', run_in_background: true });
  });

  it('une seule ligne « corrigé : pipefail ajouté », qui dit d’où viennent un 1 de grep et un 141 de head ; aucune décision de permission', async () => {
    const r = (await pipe({ command: 'npx vitest run | tail -5' }))!;
    expect(r.systemMessage).toMatch(/^corrigé : pipefail ajouté[^\n]*$/);
    expect(r.hookSpecificOutput.additionalContext).toBe(r.systemMessage);
    expect(r.hookSpecificOutput).not.toHaveProperty('permissionDecision');
    // les deux codes que la ligne attribue au filtre, mesurés
    expect(r.systemMessage).toContain('1 si grep ne trouve rien');
    expect(jouer(await corrigee('npm test | grep absent'), 0).status).toBe(1);
    expect(r.systemMessage).toContain('141 si head ferme avant la fin');
    writeFileSync(join(faux, 'pytest'), '#!/bin/bash\nwhile echo ligne; do :; done\n', { mode: 0o755 });
    expect(jouer(await corrigee('pytest -q | head -1'), 0).status).toBe(141);
  });
});

// Refus du 29-12 à 22 h 47 (lead), 22 h 56 (run de L1244) et 23 h 09 (lead). Chemin du projet remplacé par $PROJET, corps Python abrégé ; le reste à la lettre.
const REFUS_AIDE = [
  'cd $PROJET && raf add --help 2>&1 | head -12; for l in L1244 L1250 L1251 L1252 L1265 L1266 L1236; do raf show $l 2>/dev/null | head -1 | cut -c1-90; done',
  'cd $PROJET && raf add --help 2>&1 | head -8',
];
const REFUS_VITEST = `python3 - <<'EOF'
p='test/porte-rapide-l838.test.ts'
s=open(p,encoding='utf8').read()
a="fastGate: <true|{ command, dir, full }>"; assert s.count(a)==1; s=s.replace(a,"fastGate: <true|{ command, dir, full, citeMax }>")
open(p,'w',encoding='utf8').write(s)
EOF
git grep -n "command, dir, full" | cut -c1-200; npx vitest run test/porte-rapide-citations-l1244.test.ts test/porte-rapide-l838.test.ts 2>&1 | tail -60 | cut -c1-600`;

describe('L1280 — les 3 commandes refusées le 29-12 ne le sont plus', () => {
  it.each(REFUS_AIDE)('« raf add --help » lu avec head : une aide, pas une porte, pas touchée : %s', async (command) => {
    expect(await pipe({ command })).toBeNull();
  });

  it('les tests ciblés après un heredoc : corrigée, et son code redevient celui de vitest', async () => {
    const r = (await pipe({ command: REFUS_VITEST }))!;
    expect(r.hookSpecificOutput.updatedInput).toEqual({ command: `set -o pipefail; ${REFUS_VITEST}` });
    expect(r.systemMessage).toContain('« vitest run »');
    expect(jouer(REFUS_VITEST, 1).status, 'le défaut : le code de cut').toBe(0);
    expect(jouer(`set -o pipefail; ${REFUS_VITEST}`, 1).status).toBe(1);
  });
});

// Avec pipefail, le code du pipe est celui du dernier étage en échec : il ne vient pas forcément de la commande que la ligne nomme.
const VERT = 'npm() { echo "Tests  99 passed (99)"; }';
describe('L1280 — la ligne n’attribue pas à la commande de tête le code d’un autre étage', () => {
  it.each([
    // commande, faux programme de tête, « $? PIPESTATUS » mesuré sur la commande corrigée
    ['tsc --noEmit --pretty false | grep "error TS"', 'tsc() { :; }', '1 0 1'],
    ['npm test --silent | rg fail', VERT, '1 0 1'],
    ['npm test | egrep fail', VERT, '1 0 1'],
    ['npm test | grep ligne | tail -3', VERT, '1 0 1 0'],
    ['tsc --listFilesOnly -p tsconfig.json | tee /dev/null | head -1', 'tsc() { echo a; sleep 0.5; echo b; }', '141 0 141 0'],
    ['tsc --noEmit --skipLibCheck a.ts |& grep -c TS2322', 'tsc() { echo "error TS1005"; return 2; }', '1 2 1'],
    ['git -c core.hooksPath=/dev/null push --dry-run . HEAD |& grep -c rejected', 'git() { echo "Everything up-to-date"; }', '1 0 1'],
  ])('%s', async (command, tete, codes) => {
    const r = (await pipe({ command }))!;
    const joue = jouer(`${tete}; ${r.hookSpecificOutput.updatedInput!.command as string}\necho "$? \${PIPESTATUS[*]}"`, 0);
    expect(joue.stdout.trim().split('\n').pop()).toBe(codes);
    expect(r.systemMessage).not.toMatch(/code de sortie du pipe est celui de «|et non du filtre/);
    expect(r.systemMessage).toContain('celui du dernier étage en échec');
  });
});

describe('L1271 — refus seulement quand la réécriture est impossible', () => {
  it('la commande désarme pipefail avant la porte : refus, et le remède cité passe', async () => {
    const o = (await pipe({ command: 'set +o pipefail; npm test | tail' }))!.hookSpecificOutput;
    expect(o.permissionDecision).toBe('deny');
    expect(o.permissionDecisionReason).toContain('la commande désarme pipefail elle-même');
    expect(o.permissionDecisionReason).toContain('Retirer « set +o pipefail »');
    expect(o).not.toHaveProperty('updatedInput');
    // les trois écritures conseillées, jouées et relues par le hook
    for (const remede of ['set -o pipefail; npm test | tail', 'npm test | tail; exit ${PIPESTATUS[0]}', 'npm test > "$(mktemp)" 2>&1']) {
      expect(await pipe({ command: remede }), remede).toBeNull();
      expect(jouer(remede, 3).status, remede).toBe(3);
    }
  });

  // Relecture du lot : tests rouges dont la sortie contient le mot cherché. Avec pipefail, la condition devient fausse et « VERT » s'affiche.
  it.each([
    'npx vitest run 2>&1 | grep -q ligne && echo ROUGE || echo VERT',
    'if npx vitest run 2>&1 | grep -q ligne; then echo ROUGE; else echo VERT; fi',
    'if npx vitest run 2>&1 | grep -q ligne\nthen echo ROUGE; else echo VERT; fi',
    'tsc --noEmit | grep ligne || echo VERT',
    '{ npm test | grep -q ligne; } && echo ROUGE || echo VERT',
    '(npm test | rg -q ligne) && echo ROUGE || echo VERT',
    'npm test | grep -q ligne; if [ $? -eq 0 ]; then echo ROUGE; else echo VERT; fi',
    'npm test | tail -3; npm test | grep -q ligne && echo ROUGE || echo VERT',
    'if ! npm test | grep -q ligne; then echo VERT; else echo ROUGE; fi',
    '! npm test | grep -q ligne; [ $? -eq 1 ] && echo ROUGE || echo VERT',
  ])('le résultat de grep sert de condition : refus, car pipefail l’inverserait : %s', async (command) => {
    if (!command.includes('rg ')) expect(jouer(`set -o pipefail; ${command}`, 3).stdout, 'le défaut : la condition inversée').toContain('VERT');
    const o = (await pipe({ command }))!.hookSpecificOutput;
    expect(o).not.toHaveProperty('updatedInput');
    expect(o.permissionDecision).toBe('deny');
    expect(o.permissionDecisionReason).toContain('sert de condition');
    expect(o.permissionDecisionReason, 'pipefail n’est pas un remède ici').not.toContain('set -o pipefail; <commande>');
  });

  it('grep en condition : le remède cité, joué tel quel, rend le code et le bon résultat ; Monitor reçoit le même', async () => {
    const command = 'npm test | grep -q ligne && echo ROUGE || echo VERT';
    for (const outil of ['Bash', 'Monitor']) {
      const raison = (await pipe({ command }, outil))!.hookSpecificOutput.permissionDecisionReason!;
      const remede = /Écrire « (.*?) »/.exec(raison)![1]!.replace('<commande>', 'npm test').replace('<motif>', 'ligne') + ' && echo ROUGE || echo VERT';
      expect(await pipe({ command: remede })).toBeNull();
      expect(jouer(remede, 3)).toMatchObject({ stdout: 'ROUGE\n', stderr: 'code 3\n' });
    }
  });

  /** Le remède cité par le refus, `<commande>` remplacée par la porte : ce qu'un lecteur écrit à la place du pipe. */
  const remedeDe = (raison: string, porte: string): string => /Écrire « (.*?) » à la place du pipe/.exec(raison)![1]!.replace('<commande>', porte);
  /** Le remède mis à la place du pipe passe le hook, et la commande fait ce qu'elle faisait, tests verts comme rouges. */
  async function remedeTient(command: string, pipeEcrit: string, porte: string): Promise<void> {
    const raison = (await pipe({ command }))!.hookSpecificOutput.permissionDecisionReason!;
    const remplacee = command.replace(pipeEcrit, () => remedeDe(raison, porte));
    expect(await pipe({ command: remplacee }), remplacee).toBeNull();
    for (const code of [0, 3]) {
      const joue = jouer(remplacee, code);
      expect(joue.stdout, `${remplacee} (code ${code})`).toBe(jouer(command, code).stdout);
      // La ligne « code N » va sur stderr, pour ne rien ajouter à un $(…) ; la commande qui jette son stderr la jette avec.
      expect([...new Set(joue.stderr.split('\n'))]).toEqual(command.includes(') 2>/dev/null') ? [''] : [`code ${code}`, '']);
    }
  }

  // Relecture de 8194d3afe : grep suivi d'un autre filtre. C'est ce filtre qui décide, le refus disait grep, et son remède (grep seul) sautait la suite.
  // [commande, pipe remplacé par le remède, porte, étage qui décide]
  const TSC = 'tsc --noEmit --skipLibCheck src/hook/geste.ts';
  it.each([
    [`${TSC} | grep TS2322 | tail -3 && echo suite`, `${TSC} | grep TS2322 | tail -3`, TSC, 'tail -3'],
    ['npm test | grep absent | head -3 || echo VERT', 'npm test | grep absent | head -3', 'npm test', 'head -3'],
    ['if npm test | grep absent | tail -1; then echo suite; fi', 'npm test | grep absent | tail -1', 'npm test', 'tail -1'],
    ['! npm test | grep absent | tail -1 || echo suite', 'npm test | grep absent | tail -1', 'npm test', 'tail -1'],
    ['npm test | grep absent | tail -3; rc=$?; [ "$rc" = 0 ] && echo suite', 'npm test | grep absent | tail -3', 'npm test', 'tail -3'],
    ['set -e; npm test | grep absent | tail -3; echo suite', 'npm test | grep absent | tail -3', 'npm test', 'tail -3'],
    ['set -e\nnpm test | grep absent | tail -3 # fin\necho suite', 'npm test | grep absent | tail -3', 'npm test', 'tail -3'],
    ['set +o pipefail; npm test | grep absent | tail -3 && echo suite', 'npm test | grep absent | tail -3', 'npm test', 'tail -3'],
    ['x=$(npm test | grep absent | wc -l) && echo "n=$x"', 'npm test | grep absent | wc -l', 'npm test', 'wc -l'],
    ['npm test |& egrep absent | sort | tail -n 2 && echo suite', 'npm test |& egrep absent | sort | tail -n 2', 'npm test', 'tail -n 2'],
    ["npm test 2>&1 | grep -E '(absent|nulle)' | tail -3 && echo suite", "npm test 2>&1 | grep -E '(absent|nulle)' | tail -3", 'npm test 2>&1', 'tail -3'],
    ['{ npm test | grep absent | tail -3; } && echo suite', 'npm test | grep absent | tail -3', 'npm test', 'tail -3'],
    ['(npm test | grep absent | tail -3) 2>/dev/null && echo suite', 'npm test | grep absent | tail -3', 'npm test', 'tail -3'],
    ['(npm test | grep absent) | tail -3 && echo suite', '(npm test | grep absent) | tail -3', 'npm test', 'tail -3'],
    ['{ npm test; } | grep absent | tail -3 && echo suite', '{ npm test; } | grep absent | tail -3', '{ npm test; }', 'tail -3'],
    // la condition est sur un autre pipe que celui de la porte
    ['npm test | tail -3; echo a | grep absent | head -1 && echo suite', 'npm test | tail -3', 'npm test', 'head -1'],
  ])('grep suivi d’un filtre : le refus nomme ce qui décide, et son remède garde la suite : %s', async (command, pipeEcrit, porte, decide) => {
    expect(jouer(`set -o pipefail; ${command.replace('set +o pipefail; ', '')}`, 0).stdout, 'le refus est fondé').not.toBe(jouer(command, 0).stdout);
    for (const outil of ['Bash', 'Monitor']) {
      const raison = (await pipe({ command }, outil))!.hookSpecificOutput.permissionDecisionReason!;
      expect(raison).not.toContain('le résultat de grep sert de condition');
      expect(raison).toContain(`c'est « ${decide} », après grep, qui en décide`);
    }
    await remedeTient(command, pipeEcrit, porte);
  });

  // Les mêmes formes quand grep décide : le remède rejoue les filtres tels qu'écrits, et tient à la place du pipe.
  it.each([
    ['npm test | grep -qi LIGNE && echo ROUGE || echo VERT', 'npm test | grep -qi LIGNE'],
    ['npm test | grep -v ligne | grep -q . && echo ROUGE || echo VERT', 'npm test | grep -v ligne | grep -q .'],
    ['npm test | head -0 | grep -q ligne && echo ROUGE || echo VERT', 'npm test | head -0 | grep -q ligne'],
    ['! npm test | grep -q ligne && echo VERT || echo ROUGE', 'npm test | grep -q ligne'],
    ['set -e; npm test | grep -q ligne && echo ROUGE || echo VERT', 'npm test | grep -q ligne'],
    ['{ npm test | grep -q ligne; } && echo ROUGE || echo VERT', 'npm test | grep -q ligne'],
    ['until npm test | grep -q ligne; do break; done; echo suite', 'npm test | grep -q ligne'],
  ])('grep décide : le remède cité garde la suite : %s', async (command, pipeEcrit) => {
    expect((await pipe({ command }))!.hookSpecificOutput.permissionDecisionReason).toContain('le résultat de grep sert de condition');
    await remedeTient(command, pipeEcrit, 'npm test');
  });

  it('le remède ne prend pas les variables de la commande : la boucle sur $f joue toujours la porte sur $f', async () => {
    await remedeTient('for f in a b; do npm test $f | grep absent | tail -1 && echo suite-$f; done', 'npm test $f | grep absent | tail -1', 'npm test $f');
    await remedeTient('code=7; npm test $code | grep absent | tail -1 && echo "reste $code"', 'npm test $code | grep absent | tail -1', 'npm test $code');
  });

  // Le hook rattache à la porte tout filtre du même groupe { … } (comme sur main) : le pipe de la porte n'a alors aucun filtre à rejouer.
  it('un groupe où la porte n’est pas dans le pipe filtré : le remède cité reste du bash', async () => {
    const raison = (await pipe({ command: '{ npm test > /dev/null; echo a | grep a | tail -1; } && echo suite' }))!.hookSpecificOutput.permissionDecisionReason!;
    expect(spawnSync('bash', ['-n', '-c', remedeDe(raison, 'npm test')]).status, raison).toBe(0);
    expect(raison).toContain('(cat "$sortie" | grep a | tail -1)');
  });

  it('deux portes filtrées : le remède vise le pipe qui sert de condition, puis l’autre, et la commande passe', async () => {
    const command = 'npm test | tail -3; npm test | grep absent | head -1 && echo suite';
    const raison = async (c: string) => (await pipe({ command: c }))!.hookSpecificOutput.permissionDecisionReason!;
    const premier = await raison(command);
    expect(premier).toContain('grep absent | head -1');
    const moitie = command.replace('npm test | grep absent | head -1', () => remedeDe(premier, 'npm test'));
    const second = await raison(moitie);
    const fini = moitie.replace('npm test | tail -3', () => remedeDe(second, 'npm test'));
    expect(await pipe({ command: fini }), fini).toBeNull();
    for (const code of [0, 3]) expect(jouer(fini, code).stdout).toBe(jouer(command, code).stdout);
  });

  // Relecture : le même résultat lu plus tard par $?, ou remonté à travers head, tail ou wc. Tests rouges, mot trouvé : « ROUGE » attendu.
  it.each([
    'npm test | grep -q ligne; rc=$?; [ $rc -eq 0 ] && echo ROUGE || echo VERT',
    'npm test | grep -q ligne\n# lu plus bas\nrc=$?\n[ "$rc" = 0 ] && echo ROUGE || echo VERT',
    'npm test | grep -q ligne; case $? in 0) echo ROUGE;; *) echo VERT;; esac',
    'npm test | grep -q ligne; [[ ${?} -eq 0 ]] && echo ROUGE || echo VERT',
    'npm test | grep -q ligne; echo "$([ $? -eq 0 ] && echo ROUGE || echo VERT)"',
    'npm test | grep ligne | head -5 && echo ROUGE || echo VERT',
    'npm test | grep ligne | wc -l && echo ROUGE || echo VERT',
    'if npm test | grep ligne | tail -1; then echo ROUGE; else echo VERT; fi',
  ])('le résultat de grep est lu : refus, la commande corrigée conclurait à l’envers : %s', async (command) => {
    expect(jouer(command, 3).stdout).toContain('ROUGE');
    expect(jouer(`set -o pipefail; ${command}`, 3).stdout).toContain('VERT');
    const o = (await pipe({ command }))!.hookSpecificOutput;
    expect(o.permissionDecision).toBe('deny');
    expect(o.permissionDecisionReason).toContain('sert de condition');
  });

  it.each([
    'npm test | grep absent | tail -3 && echo suite',
    'set -e; npm test | grep absent | tail -3; echo suite',
    'set -o errexit\nnpm test | grep absent | head -3\necho suite',
  ])('tests verts, rien trouvé : refus, la commande corrigée sauterait la suite : %s', async (command) => {
    expect(jouer(command, 0).stdout).toContain('suite');
    expect(jouer(`set -o pipefail; ${command}`, 0).stdout).not.toContain('suite');
    expect((await pipe({ command }))!.hookSpecificOutput.permissionDecision).toBe('deny');
  });

  it.each([
    'npm test | grep ligne', 'npm test | grep ligne; echo "code $?"', 'npm test | grep ligne; printf \'%s\\n\' "$?"', 'npm test | grep ligne | tail -3; echo "code $?"',
    'npm test | tail -3 && echo suite', 'npm test | grep ligne || true', 'set -e; npm test | grep ligne; echo suite', 'set -e; npm test | tail -3; echo suite',
    'set -e; set +e; npm test | grep ligne | tail -3; echo suite',
  ])('pas une condition que pipefail changerait : corrigé : %s', async (command) => {
    expect(await corrigee(command)).toBe(`set -o pipefail; ${command}`);
  });

  it('outil Monitor : Claude Code ignore la réécriture d’un hook Bash (hooks.md, « Match Monitor commands ») : refus', async () => {
    const o = (await pipe({ command: 'npx vitest run | grep FAIL' }, 'Monitor'))!.hookSpecificOutput;
    expect(o.permissionDecision).toBe('deny');
    expect(o.permissionDecisionReason).toContain('Monitor');
  });
});

describe('L1271 — une demande d’aide n’est pas une porte', () => {
  it.each(['npx vitest run --help | tail -1', 'npx vitest --help 2>&1 | grep reporter', 'cadence verify --help | head -20', 'raf done -h | tail', 'git push -h | head', '(tsc --help) | head'])('pas touchée : %s', async (command) => {
    expect(await pipe({ command })).toBeNull();
  });
  it.each(['raf add "dire --help dans l’aide" | tail', "raf done L1 --note 'voir -h' | tail", 'npm test -- --help | tail', 'npx vitest --help; npm test | tail', 'npm test --helper | tail'])('reste une porte : %s', async (command) => {
    expect(await corrigee(command)).toBe(`set -o pipefail; ${command}`);
  });
});
