// L1345 (revue de L1331, DÉFAUT 1) : une suite nomme un rouge, puis est tuée à son délai ; le rouge repasse seul. `verify --gate` rendait « vert »,
// le reste de la suite jamais joué. Une commande coupée n'est plus rejouée ni excusée, comme dans la porte de `cadence run` (v2/src/run/rejeu.ts).
// Sources des données :
// - le scénario et sa preuve : revue cadence-L1331.md, cités dans .cadence/contrats/L1345.json (points 2 à 5) ;
// - la sortie des suites : celle d'un vrai `node --test` lancé par le test, vraiment tué par la porte (aucune sortie écrite à la main) ;
// - la porte en parties : warhammer40k, docs/specs/rejeu-porte-composee/fiche.yaml, cas C4.
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { delaiSousCharge } from '../scripts/workers-charge.mjs';
import { jouerRejeu } from '../scripts/rejeu-rouges.mjs';
import { jouerCommandes } from '../v2/src/run/rejeu.js';
import { gateCoupee } from '../src/porte/gate-parts.js';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { verdictFor } from '../src/porte/gate-verdict.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate, type GateCtx } from '../src/verify/verify-gate.js';
import { fakeRemote } from './fake-ssh.js';
import { git } from './session-harness.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const ROUGE = 'sensible à la charge';
const NODE = 'node --test --test-reporter=tap --test-concurrency=1';
/** Le délai des portes coupées : le temps que node nomme le premier rouge, allongé selon la charge. */
const DELAI = delaiSousCharge(4000);

/** Un dépôt dont la suite nomme un rouge (vert avec SEUL=1), puis joue b.test.mjs, qui dure `ms` ; chaque rejeu laisse une ligne dans `rejeux`. */
function projet(yaml: (suite: string, rejeu: string) => string, ms: number) {
  const repo = gitRepo(), rejeux = join(tempDir(), 'rejeux');
  mkdirSync(join(repo, 'front'));
  mkdirSync(join(repo, 'back'));
  writeFileSync(join(repo, 'back', '.keep'), '');
  const entete = "import test from 'node:test';\nimport assert from 'node:assert';\n";
  writeFileSync(join(repo, 'front', 'a.test.mjs'), `${entete}test('${ROUGE}', () => { assert.equal(process.env.SEUL, '1'); });\n`);
  writeFileSync(join(repo, 'front', 'b.test.mjs'), `${entete}test('le reste de la suite', async () => { await new Promise((r) => setTimeout(r, ${ms})); });\n`);
  writeFileSync(join(repo, 'cadence.yaml'), `${yaml(`${NODE} a.test.mjs b.test.mjs`, `echo {files} >> ${rejeux}; SEUL=1 ${NODE} {files}`)}verify:\n  inPlace: false\n`);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD'), rejeux: () => (existsSync(rejeux) ? readFileSync(rejeux, 'utf8').trim().split('\n') : []) };
}
const enPartie = (suite: string, rejeu: string) => `porte:\n  test:\n    - { dir: front, run: "${suite}", replay: "${rejeu}" }\n`;

async function porte(p: { repo: string; sha: string }, o: Partial<GateCtx> = {}) {
  const lignes: string[] = [];
  const cfg = join(p.repo, 'cadence.yaml');
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined, SEUL: undefined };
  const code = await verifyGate({ ...p, config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), out: (l) => lignes.push(l), env, cores: 32, load: 0, ...o });
  return { code, lignes, texte: lignes.join('\n') };
}
const COUPEE = 'une commande a dépassé son délai (code 124) : elle n\'est pas allée au bout, rien n\'est rejoué ni excusé';

describe('L1345 — une suite coupée à son délai n\'est jamais verte', () => {
  it('un rouge nommé, puis la suite vraiment tuée à son délai : rouge, rien de rejoué, le verdict noté est rouge', { timeout: 20 * DELAI }, async () => {
    const p = projet(enPartie, 600_000);
    const r = await porte(p, { timeoutMs: DELAI });
    expect(r.code, r.texte).toBe(1);
    expect(r.texte).toContain(`  - ${ROUGE}`); // le rouge a bien été nommé avant la coupure
    expect(p.rejeux()).toEqual([]);
    expect(r.lignes.find((l) => l.startsWith('✗ tests'))).toContain(`— code 124 — ${COUPEE}`);
    expect(r.texte).toContain('parties rouges : front (code 124)');
    expect(r.texte).not.toContain('instables sous charge');
    expect(r.lignes.at(-1)).toContain(': rouge (1 étape sur 1)');
    expect(verdictFor(p.repo, p.sha)?.code).toBe(1);
  });

  it('la même suite, allée au bout : le rouge est rejoué seul, vert, et la porte reste verte', { timeout: 120_000 }, async () => {
    const p = projet(enPartie, 0);
    const r = await porte(p);
    expect(r.code, r.texte).toBe(0);
    expect(p.rejeux()).toEqual([expect.stringMatching(/\/front\/a\.test\.mjs$/)]);
    expect(r.texte).toContain('1 test(s) rouge(s) sous charge, verts rejoués seuls');
    expect(r.texte).not.toContain(COUPEE);
  });

  it('forme chaîne (testReplay), coupée par le `timeout` de sa propre commande : rouge aussi, avant le délai de la porte', { timeout: 20 * DELAI }, async () => {
    const p = projet((suite, rejeu) => `porte:\n  test: "timeout ${Math.ceil(DELAI / 1000)} ${suite.replaceAll(/([ab])\.test/g, 'front/$1.test')}"\n  testReplay: "${rejeu}"\n`, 600_000);
    const r = await porte(p);
    expect(r.code, r.texte).toBe(1);
    expect(r.texte).toContain(ROUGE);
    expect(r.texte).toContain(COUPEE);
    expect(p.rejeux()).toEqual([]);
  });

  // --preserve-status : sans lui, le timeout d'uutils (Ubuntu 26.04, runner GitHub) rend 124 au lieu de 137.
  it('coupée par `timeout -s KILL` (code 137) : rouge aussi, la ligne dit le signal et non un délai (relecture du lot)', { timeout: 20 * DELAI }, async () => {
    const p = projet((suite, rejeu) => `porte:\n  test: "timeout --preserve-status -s KILL ${Math.ceil(DELAI / 1000)} ${suite.replaceAll(/([ab])\.test/g, 'front/$1.test')}"\n  testReplay: "${rejeu}"\n`, 600_000);
    const r = await porte(p);
    expect(r.code, r.texte).toBe(1);
    expect(r.texte).toContain(ROUGE);
    expect(r.texte).toContain('code 137 — une commande a été tuée par un signal (code 137, SIGKILL) : elle n\'est pas allée au bout, rien n\'est rejoué ni excusé');
    expect(p.rejeux()).toEqual([]);
  });

  it('deux parties : la coupée n\'est pas la première rouge (code 1 d\'abord) ; les rouges de l\'autre ne sont pas rejoués non plus', { timeout: 120_000 }, async () => {
    const p = projet((suite, rejeu) => `porte:\n  test:\n    - { dir: front, run: "${suite}", replay: "${rejeu}" }\n    - { dir: back, run: "echo 'not ok 1 - autre'; exit 124", replay: "${rejeu}" }\n`, 0);
    const r = await porte(p);
    expect(r.code, r.texte).toBe(1);
    expect(p.rejeux()).toEqual([]);
    expect(r.texte).toContain('parties rouges : front (code 1), back (code 124)');
    expect(r.texte).toContain(COUPEE);
  });

  it('sur l\'hôte (porte.gate.host), qui rend le même code 124 : rouge, rien de rejoué', { timeout: 120_000 }, async () => {
    const remote = fakeRemote();
    const p = projet((suite, rejeu) => `porte:\n  test:\n    - { dir: front, run: "${suite}; exit 124", replay: "${rejeu}" }\n  gate:\n    host: machine\n    install: mkdir -p node_modules\n`, 0);
    writeFileSync(join(p.repo, 'package-lock.json'), '{"v":1}\n');
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-q', '-m', 'verrou');
    const r = await porte({ repo: p.repo, sha: git(p.repo, 'rev-parse', 'HEAD') }, { env: { ...remote.env, NODE_TEST_CONTEXT: undefined, SEUL: undefined } });
    expect(r.texte).toContain("porte jouée sur l'hôte machine");
    expect(r.code, r.texte).toBe(1);
    expect(r.texte).toContain(COUPEE);
    expect(p.rejeux()).toEqual([]);
  });

  it('gateCoupee : le code 124 ou d\'un signal (128 + n), en chaîne ou dans n\'importe quelle partie', () => {
    const part = (code: number) => ({ part: { dir: 'd', run: 'x' }, code, output: '' });
    expect([0, 1, 123, 124, 125, 128, 137, 255].map((code) => gateCoupee({ code, output: '' }))).toEqual([null, null, null, 124, null, null, 137, null]);
    expect(gateCoupee({ code: 1, output: '', parts: [part(1), part(124)] })).toBe(124);
    expect(gateCoupee({ code: 1, output: 'délai dépassé (30 min)', parts: [part(1), part(0)] })).toBeNull(); // le code, jamais le texte
  });

  it('le chemin automatique (porte de cadence run) garde la même règle : coupée à son délai, rouge sans rejeu ; allée au bout, verte au rejeu', { timeout: 20 * DELAI }, () => {
    const avant = process.env.NODE_TEST_CONTEXT;
    delete process.env.NODE_TEST_CONTEXT;
    try {
      const jouer = (ms: number, delai: number) => {
        const p = projet((suite, rejeu) => `porte:\n  test: "${suite.replaceAll(/([ab])\.test/g, 'front/$1.test')}"\n  testReplay: "${rejeu}"\n`, ms);
        const r = jouerCommandes([`${NODE} front/a.test.mjs front/b.test.mjs`], { worktree: p.repo }, () => {}, delai, { workers: { workers: 1, part: 1, raison: 'test' } });
        return { ok: r.p.ok, sortie: r.p.sortie, rejeux: p.rejeux() };
      };
      const coupee = jouer(600_000, DELAI);
      expect(coupee).toMatchObject({ ok: false, rejeux: [] });
      expect(coupee.sortie).toContain(`not ok 1 - ${ROUGE}`);
      expect(coupee.sortie).toContain('la commande n\'est pas allée au bout : rouge, rien n\'est rejoué seul');
      expect(coupee.sortie).toContain('ETIMEDOUT');
      // jamais lancée (dossier disparu) : aucun délai accusé (relecture du lot)
      const absente = jouerCommandes(['true'], { worktree: join(tempDir(), 'absent') }, () => {}, 5000, { workers: { workers: 1, part: 1, raison: 'test' } }).p;
      expect([absente.ok, absente.sortie.includes('ENOENT'), /délai|trop longue/.test(absente.sortie)]).toEqual([false, true, false]);
      // un shell qui attrape le signal du délai et sort en 0 : la commande n'est pas allée au bout, elle n'est pas verte
      const attrape = `trap 'kill $!; exit 0' TERM; sleep 600 & wait`;
      expect(jouerCommandes([attrape], { worktree: tempDir() }, () => {}, 500, { workers: { workers: 1, part: 1, raison: 'test' } }).p.ok).toBe(false);
      // le `timeout` de la commande elle-même (code 124) : comme dans verify --gate
      const sort124 = `${NODE} front/a.test.mjs; exit 124`;
      const p = projet((_, rejeu) => `porte:\n  test: "${sort124}"\n  testReplay: "${rejeu}"\n`, 0);
      expect(jouerCommandes([sort124], { worktree: p.repo }, () => {}, 60_000, { workers: { workers: 1, part: 1, raison: 'test' } }).p.ok).toBe(false);
      expect(p.rejeux()).toEqual([]);
      expect(jouer(0, 60_000)).toMatchObject({ ok: true, rejeux: [expect.stringMatching(/\/front\/a\.test\.mjs$/)] });
    } finally {
      if (avant !== undefined) process.env.NODE_TEST_CONTEXT = avant;
    }
  });

  it('un rejeu seul interrompu par la porte, dont le shell sort en 0, n\'est jamais vert', () => {
    // le délai d'un rejeu est de 5 min : le même arrêt (SIGTERM de spawnSync, `error` posé) est provoqué par une sortie de plus de 64 Mio
    expect(jouerRejeu('trap "exit 0" TERM; yes & wait', tempDir()).code).toBe(1);
    expect(jouerRejeu('trap "exit 0" TERM; true', tempDir()).code).toBe(0);
  });
});
