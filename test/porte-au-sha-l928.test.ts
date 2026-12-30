// L928 : `cadence verify --gate --sha X` lit la porte du cadence.yaml AU SHA vérifié, pas celui de l'arbre courant. Vécu 27-11 (canopy-map) : la
// porte de HEAD appelait scripts/ci-skipped_test.sh, absent à 3db3f71 ; verify --gate --sha 3db3f71 rendait un faux rouge « not found ».
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';
import { sousTempDir } from './sondes-tmp-l778.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function commit(repo: string, fichiers: Record<string, string>, message: string): string {
  for (const [f, c] of Object.entries(fichiers)) {
    mkdirSync(join(repo, f, '..'), { recursive: true });
    writeFileSync(join(repo, f), c);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

/**
 * Les arguments de node pour un voisin qui crée un dossier `prefixe<n>` toutes les 5 ms ; le pid de son lanceur se passe en dernier. Ce lanceur mort
 * (il n'est plus son parent), le voisin s'arrête de lui-même : un worker de vitest tué net ne joue aucun `finally` (L1318).
 */
function voisinDe(prefixe: string): string[] {
  const code = 'let n = 0; const un = () => require("node:fs").mkdirSync(process.argv[1] + n++); un(); console.log("pret"); setInterval(() => process.ppid === Number(process.argv[2]) ? un() : process.exit(), 5);';
  return ['-e', code, prefixe];
}

/** Le processus est fini : disparu, ou zombie que son nouveau parent n'a pas encore relevé. */
const arrete = (pid: number) => { try { const s = readFileSync(`/proc/${pid}/stat`, 'utf8'); return s.slice(s.lastIndexOf(')') + 2)[0] === 'Z'; } catch { return true; } };

/** Ce voisin lancé par ce processus ; rendu une fois le premier dossier créé, tout est retiré par `arreter`. */
async function creerSansArret(prefixe: string): Promise<{ arreter(): Promise<void> }> {
  const fils = spawn(process.execPath, [...voisinDe(prefixe), String(process.pid)], { stdio: ['ignore', 'pipe', 'inherit'] });
  const fini = once(fils, 'exit');
  await Promise.race([once(fils.stdout, 'data'), fini]);
  return {
    async arreter() {
      fils.kill('SIGKILL');
      await fini;
      for (const n of readdirSync(dirname(prefixe))) if (n.startsWith(basename(prefixe))) rmSync(join(dirname(prefixe), n), { recursive: true, force: true });
    },
  };
}

async function verify(cwd: string, ...args: string[]) {
  const lines: string[] = [];
  const io = { cwd, env: {}, out: (l: string) => lines.push(l), err: (l: string) => lines.push(l), now: () => new Date('2026-12-08T12:00:00') };
  const code = await run(['verify', '--gate', ...args], io);
  return { code, text: lines.join('\n') };
}

// verify.inPlace: false : la porte joue dans une copie jetable du sha (l'arbre principal est à HEAD, pas au sha)
const porte = (test: string) => `porte:\n  test: ${JSON.stringify(test)}\nverify:\n  inPlace: false\n`;

describe('L928 — verify --gate --sha lit la porte du cadence.yaml au sha', () => {
  it('le cas vécu : la porte de HEAD appelle un script absent au sha, celle du sha est jouée (vert, pas « not found »)', async () => {
    const repo = gitRepo();
    const ancien = commit(repo, { 'cadence.yaml': porte('test -f valeur.txt'), 'valeur.txt': 'v1\n' }, 'init');
    commit(repo, { 'cadence.yaml': porte('sh scripts/ci-skipped_test.sh'), 'scripts/ci-skipped_test.sh': 'exit 0\n' }, 'porte par script');
    const { code, text } = await verify(repo, '--sha', ancien.slice(0, 7));
    expect(text).not.toMatch(/not found|No such file/);
    expect(code).toBe(0);
    expect(text).toContain(`verify --gate ${ancien.slice(0, 7)} : porte lue dans le cadence.yaml de ${ancien.slice(0, 7)}, qui diffère de celui de l'arbre courant`);
  });

  it('dans l\'autre sens : la porte du sha est rouge quand celle de HEAD est verte, le sha est rouge', async () => {
    const repo = gitRepo();
    const ancien = commit(repo, { 'cadence.yaml': porte('false'), 'valeur.txt': 'v1\n' }, 'init');
    commit(repo, { 'cadence.yaml': porte('true') }, 'porte verte');
    const { code, text } = await verify(repo, '--sha', ancien);
    expect(code).toBe(1);
    expect(text).toContain('rouge');
  });

  it('même cadence.yaml au sha et dans l\'arbre : aucune ligne sur la lecture, la porte est jouée', async () => {
    const repo = gitRepo();
    const ancien = commit(repo, { 'cadence.yaml': porte('test -f valeur.txt'), 'valeur.txt': 'v1\n' }, 'init');
    commit(repo, { 'autre.txt': 'x\n' }, 'autre');
    const { code, text } = await verify(repo, '--sha', ancien);
    expect(code).toBe(0);
    expect(text).not.toContain('porte lue dans le cadence.yaml');
  });

  it('un cadence.yaml modifié sans commit ne change pas la porte du sha (HEAD compris)', async () => {
    const repo = gitRepo();
    commit(repo, { 'cadence.yaml': porte('true'), 'valeur.txt': 'v1\n' }, 'init');
    writeFileSync(join(repo, 'cadence.yaml'), porte('false'));
    const { code, text } = await verify(repo, '--sha', 'HEAD');
    expect(code).toBe(0);
    expect(text).toContain('qui diffère de celui de l\'arbre courant');
  });

  it('cadence.yaml absent au sha : la porte de l\'arbre courant, et la sortie le dit', async () => {
    const repo = gitRepo();
    const ancien = commit(repo, { 'valeur.txt': 'v1\n' }, 'avant cadence');
    commit(repo, { 'cadence.yaml': porte('test -f valeur.txt') }, 'cadence');
    const { code, text } = await verify(repo, '--sha', ancien);
    expect(code).toBe(0);
    expect(text).toContain(`verify --gate ${ancien.slice(0, 7)} : cadence.yaml absent de ${ancien.slice(0, 7)} — porte lue dans l'arbre courant (${join(repo, 'cadence.yaml')})`);
  });

  it('--config nommé : ce fichier-là, pas celui du sha', async () => {
    const repo = gitRepo();
    const sha = commit(repo, { 'cadence.yaml': porte('true'), 'valeur.txt': 'v1\n' }, 'init');
    const autre = join(tempDir(), 'porte.yaml');
    writeFileSync(autre, porte('false'));
    const { code, text } = await verify(repo, '--sha', sha, '--config', autre);
    expect(code).toBe(1);
    expect(text).not.toContain('porte lue dans le cadence.yaml');
  });

  // L1301 (CI Node 22 du 30-12) : tous les fichiers de la suite partagent le même dossier temporaire ; un autre test qui y crée le même préfixe pendant
  // la commande faisait rougir celui-ci. Il ne regarde plus que le dossier donné à sa commande ; le second cas joue ce voisin, un vrai processus.
  it.each([['seul', false], ['pendant qu\'un autre processus crée le même préfixe dans le dossier temporaire de la suite', true]])('un cadence.yaml mal formé au sha : le refus nomme le sha, pas un fichier temporaire, et rien ne reste dans le dossier temporaire (%s)', async (_, avecVoisin) => {
    const repo = gitRepo();
    const restes = (d: string) => readdirSync(d).filter((n) => n.startsWith('cadence-porte-au-sha-'));
    const ancien = commit(repo, { 'cadence.yaml': 'porte:\n  test: [\n', 'valeur.txt': 'v1\n' }, 'init');
    commit(repo, { 'cadence.yaml': porte('true') }, 'réparé');
    const voisin = avecVoisin ? await creerSansArret(join(tmpdir(), 'cadence-porte-au-sha-voisin-')) : undefined;
    try {
      const avant = new Set(restes(tmpdir()));
      const { rendu: { code, text }, dossier } = await sousTempDir(() => verify(repo, '--sha', ancien));
      expect(code).toBe(2);
      expect(text).toContain(`cadence.yaml de ${ancien.slice(0, 7)} illisible`);
      expect(text).not.toContain(tmpdir());
      if (voisin) await vi.waitUntil(() => restes(tmpdir()).some((n) => !avant.has(n)), { timeout: 20_000 });
      expect(restes(dossier)).toEqual([]);
    } finally {
      await voisin?.arreter();
    }
  });

  // L1318 (second avis de la revue de L1301) : le worker de vitest tué net ne passe pas par le `finally` ci-dessus ; son voisin écrivait sans fin.
  it('le voisin crée tant que son lanceur vit, et s\'arrête seul quand ce lanceur est tué net', async () => {
    const dossier = tempDir(), crees = () => readdirSync(dossier).length;
    const relais = 'const f = require("node:child_process").spawn(process.execPath, [...process.argv.slice(1), String(process.pid)], { stdio: ["ignore", "pipe", "inherit"] }); f.stdout.once("data", () => console.log(f.pid));';
    const lanceur = spawn(process.execPath, ['-e', relais, '--', ...voisinDe(join(dossier, 'voisin-'))], { stdio: ['ignore', 'pipe', 'inherit'] });
    const fini = once(lanceur, 'exit');
    const voisin = Number(String((await once(lanceur.stdout, 'data'))[0]));
    try {
      const avant = crees();
      await vi.waitUntil(() => crees() > avant + 5, { timeout: 20_000 }); // lanceur vivant : il continue
      expect(arrete(voisin)).toBe(false);
      lanceur.kill('SIGKILL');
      await fini;
      await vi.waitUntil(() => arrete(voisin), { timeout: 5000 });
    } finally {
      lanceur.kill('SIGKILL');
      try { process.kill(voisin, 'SIGKILL'); } catch { /* déjà fini, ce qui est attendu */ }
    }
  });

  it('verify.inPlace est lu au sha aussi : true au sha refuse l\'arbre principal qui n\'y est pas', async () => {
    const repo = gitRepo();
    const ancien = commit(repo, { 'cadence.yaml': 'porte:\n  test: "true"\nverify:\n  inPlace: true\n', 'valeur.txt': 'v1\n' }, 'init');
    commit(repo, { 'cadence.yaml': porte('true') }, 'copie jetable');
    const { code } = await verify(repo, '--sha', ancien);
    expect(code).toBe(2); // inPlace: true du sha, arbre principal à HEAD : refus ; avec la clé de HEAD (inPlace: false), la copie jetable rendrait 0
  });
});
