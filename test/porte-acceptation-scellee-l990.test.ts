// L990 : la porte refuse un test d'acceptation scellé par la session qui code (vécu 01-12, ol-companion L122 : test scellé et code dans le même
// commit, puis rescellé à la main après modification). Le geste du lead (`cadence spec reseal --reason`) et `cadence spec green` restent permis.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { acceptationsScelleesParLaSession } from '../src/acceptation/acceptation-scellee.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const ACC = 'docs/specs/ecran/acceptation-L7.json';
const TEST = 'test/acceptation/ecran.test.ts';

function ecrire(repo: string, files: Record<string, string>): void {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    writeFileSync(join(repo, f), text);
  }
}

function commit(repo: string, files: Record<string, string>, msg: string): string {
  ecrire(repo, files);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', msg);
  return git(repo, 'rev-parse', 'HEAD');
}

const blob = (repo: string, f: string) => git(repo, 'hash-object', '--', f);
const acc = (o: Record<string, unknown>) => `${JSON.stringify({ lot: 'L7', fiche: 'docs/specs/ecran/fiche.yaml', fichiers: [TEST], vert: false, ...o }, null, 2)}\n`;

/** Un dépôt à `main` (porte `true`, une fiche), le lot sur la branche `lot`. */
function depot(): string {
  const repo = gitRepo();
  commit(repo, { 'cadence.yaml': 'porte:\n  test: "true"\n', 'docs/specs/ecran/fiche.yaml': 'ecran: ecran\n', 'src/app.ts': 'export {};\n' }, 'init');
  git(repo, 'checkout', '-qb', 'lot');
  return repo;
}

/** Une acceptation verte et scellée sur `main` (déjà livrée), la branche `lot` repartie de là. */
function depotScelle(): string {
  const repo = depot();
  commit(repo, { [ACC]: acc({}), [TEST]: 'it("R1")\n' }, 'test(L7): acceptation rouge');
  commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: blob(repo, TEST) } }) }, 'chore(L7): spec green');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--ff-only', 'lot');
  git(repo, 'checkout', '-q', 'lot');
  return repo;
}

const ecarts = (repo: string) => acceptationsScelleesParLaSession(repo, git(repo, 'rev-parse', 'HEAD'), 'docs/specs');

async function porte(repo: string): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const f = join(repo, 'cadence.yaml');
  const code = await verifyGate({ repo, sha: git(repo, 'rev-parse', 'HEAD'), config: readPorteConfig(f), verify: readVerifyConfig(f), out: (l) => lines.push(l) });
  return { code, text: lines.join('\n') };
}

describe('L990 : verify --gate refuse une acceptation scellée par la session qui code', () => {
  it('acceptation, test et code dans le même commit : rouge (code 1) sans jouer les étapes, le commit, les fichiers de code et quoi faire nommés', async () => {
    const repo = depot();
    const sha = commit(repo, { [ACC]: acc({}), [TEST]: 'it("R1")\n', 'src/app.ts': 'export const x = 1;\n' }, 'feat(L7): écran et ses tests');
    const r = await porte(repo);
    expect(r.code).toBe(1);
    expect(r.text).toContain('✗ acceptation scellée par la session qui code (L990)');
    expect(r.text).toContain(`${sha.slice(0, 7)} « feat(L7): écran et ses tests » : ${ACC} (lot L7) crée l'acceptation et le code du lot dans le même commit (src/app.ts)`);
    expect(r.text).toContain('par une autre session que celle qui code');
    expect(r.text).toContain(`verify --gate ${sha.slice(0, 7)} : rouge (acceptation scellée par la session qui code)`);
    expect(r.text).not.toContain('✓ tests');
  });

  it('empreinte posée à la création de l\'acceptation (sceau écrit par la session) : refusé', () => {
    const repo = depot();
    ecrire(repo, { [TEST]: 'it("R1")\n' });
    commit(repo, { [ACC]: acc({ empreintes: { [TEST]: blob(repo, TEST) } }) }, 'test(L7): acceptation');
    expect(ecarts(repo).map((e) => e.quoi)).toEqual([`${TEST} scellé à la main (empreinte posée à la création du fichier)`]);
  });

  it('test modifié et empreinte refaite à la main, sans resceaux (ff31bd0 de L122) : refusé, avec le chemin du lead', async () => {
    const repo = depotScelle();
    ecrire(repo, { [TEST]: 'it("R1 changé")\n' });
    const sha = commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: blob(repo, TEST) } }) }, 'fix(L7): test ajusté');
    const r = await porte(repo);
    expect(r.code).toBe(1);
    expect(r.text).toContain(`${sha.slice(0, 7)} « fix(L7): test ajusté » : ${ACC} (lot L7) ${TEST} rescellé à la main (empreinte changée sans entrée de resceaux ni raison)`);
    expect(r.text).toContain('cadence spec reseal L7 <test> --reason "…"');
  });

  it('rescellé à la main dans un commit qui touche aussi le code : les deux écarts', () => {
    const repo = depotScelle();
    ecrire(repo, { [TEST]: 'it("R1 changé")\n' });
    commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: blob(repo, TEST) } }), 'src/app.ts': 'export const y = 2;\n' }, 'feat(L7): suite');
    expect(ecarts(repo).map((e) => e.quoi)).toEqual(["modifie l'acceptation et le code du lot dans le même commit (src/app.ts)", `${TEST} rescellé à la main (empreinte changée sans entrée de resceaux ni raison)`]);
  });

  it('chemin légitime : acceptation rouge seule, puis le code, puis spec green (vert + empreintes, fichier seul) : la porte joue, verte', async () => {
    const repo = depot();
    commit(repo, { [ACC]: acc({}), [TEST]: 'it("R1")\n', 'test/acceptation/aide.ts': 'export {};\n', 'vitest.acceptation.config.ts': 'export default {};\n' }, 'test(L7): acceptation rouge');
    commit(repo, { 'src/app.ts': 'export const x = 1;\n' }, 'feat(L7): écran');
    commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: blob(repo, TEST) } }) }, 'chore(L7): spec green');
    expect(ecarts(repo)).toEqual([]);
    const r = await porte(repo);
    expect(r.code).toBe(0);
    expect(r.text).toContain('✓ tests');
  });

  it('spec reseal du lead (test + acceptation, entrée de resceaux avec raison) et spec green qui journalise : permis', () => {
    const repo = depotScelle();
    const avant = blob(repo, TEST);
    ecrire(repo, { [TEST]: 'it("R1 corrigé")\n' });
    const apres = blob(repo, TEST);
    commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: apres }, resceaux: [{ test: TEST, raison: 'le test contredisait R1', date: '2026-12-02', avant, apres }] }) }, 'test(L7): acceptation rescellée');
    expect(ecarts(repo)).toEqual([]);
  });

  it('une raison vide ne vaut pas le geste du lead', () => {
    const repo = depotScelle();
    const avant = blob(repo, TEST);
    ecrire(repo, { [TEST]: 'it("R1 corrigé")\n' });
    const apres = blob(repo, TEST);
    commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: apres }, resceaux: [{ test: TEST, raison: ' ', date: '2026-12-02', avant, apres }] }) }, 'test(L7): rescellé');
    expect(ecarts(repo)).toHaveLength(1);
  });

  it('commits déjà poussés (sous une référence distante) : hors du contrôle', () => {
    const repo = depot();
    commit(repo, { [ACC]: acc({}), [TEST]: 'it("R1")\n', 'src/app.ts': 'export const x = 1;\n' }, 'feat(L7): ancien');
    const distant = join(tempDir(), 'distant.git');
    git(repo, 'init', '-q', '--bare', distant);
    git(repo, 'remote', 'add', 'origin', distant);
    git(repo, 'push', '-q', 'origin', 'lot');
    expect(ecarts(repo)).toEqual([]);
    commit(repo, { [ACC]: acc({ fichiers: [TEST, 'test/acceptation/b.test.ts'] }), 'test/acceptation/b.test.ts': 'it("R2")\n', 'src/b.ts': 'export {};\n' }, 'feat(L7): nouveau');
    expect(ecarts(repo).map((e) => e.quoi)).toEqual(["modifie l'acceptation et le code du lot dans le même commit (src/b.ts)"]);
  });

  it('L990/t1 : la config du lanceur de tests (vitest.config.*, playwright.config.*), à toute profondeur, va avec le commit rouge (b840e81a d\'ol-companion)', () => {
    const repo = depot();
    commit(
      repo,
      {
        [ACC]: acc({}),
        [TEST]: 'it("R1")\n',
        'frontend/vitest.config.ts': 'export default {};\n',
        'playwright.config.ts': 'export default {};\n',
        'e2e/playwright.ci.config.mjs': 'export default {};\n',
        'vitest.e2e.config.mts': 'export default {};\n',
      },
      'test(L7): acceptation rouge',
    );
    expect(ecarts(repo)).toEqual([]);
  });

  it('L990/t1 : un fichier de code qui ressemble à une config de lanceur reste du code', () => {
    const repo = depot();
    commit(repo, { [ACC]: acc({}), [TEST]: 'it("R1")\n', 'src/vitest.config.helpers.ts': 'export {};\n', 'src/app.config.ts': 'export {};\n' }, 'test(L7): acceptation');
    expect(ecarts(repo).map((e) => e.quoi)).toEqual(["crée l'acceptation et le code du lot dans le même commit (src/app.config.ts, src/vitest.config.helpers.ts)"]);
  });

  it('L990/t2 : le remède dit de réécrire le commit fautif, et la porte repasse au vert une fois ce commit réécrit', async () => {
    const repo = depotScelle();
    const scelle = blob(repo, TEST);
    ecrire(repo, { [TEST]: 'it("R1 changé")\n' });
    const fautif = commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: blob(repo, TEST) } }) }, 'fix(L7): test ajusté');
    // Un commit de plus qui remet l'empreinte (c11a5c2) : refusé à son tour, et le fautif reste dans le push.
    ecrire(repo, { [TEST]: 'it("R1")\n' });
    const remis = commit(repo, { [ACC]: acc({ vert: true, empreintes: { [TEST]: scelle } }) }, 'fix(L7): empreinte remise');
    const r = await porte(repo);
    expect(r.code).toBe(1);
    expect(r.text).toContain(`${fautif.slice(0, 7)} « fix(L7): test ajusté »`);
    expect(r.text).toContain(`${remis.slice(0, 7)} « fix(L7): empreinte remise »`);
    expect(r.text).toContain(`réécrire le commit ${fautif.slice(0, 7)}, non poussé (\`git rebase -i ${fautif.slice(0, 7)}^\``);
    expect(r.text).toContain('un commit de plus qui remet l\'empreinte ne suffit pas');
    // Le remède suivi : les deux commits réécrits (le fautif ne touche plus l'acceptation, la remise n'a plus lieu d'être).
    git(repo, 'reset', '-q', '--hard', 'main');
    commit(repo, { 'src/app.ts': 'export const x = 1;\n' }, 'fix(L7): code');
    expect(ecarts(repo)).toEqual([]);
    expect((await porte(repo)).code).toBe(0);
  });
});
