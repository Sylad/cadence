import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { tasserIndex } from '../src/session/memory-index.js';
import { projectLogDir } from '../src/session-claude/launch.js';
import { readSessionConfig } from '../src/session/session-config.js';
import { commit, gitRepo, tempDir } from './helpers.js';

// L922/t8 (S13) : le tassement automatique de l'index MEMORY.md, sans modèle.
function memoire(dir: string, lignes: string[]) {
  const home = tempDir();
  const memDir = join(projectLogDir(home, dir), 'memory');
  mkdirSync(memDir, { recursive: true });
  writeFileSync(join(memDir, 'MEMORY.md'), lignes.join('\n'));
  return { env: { CLAUDE_CONFIG_DIR: home }, index: join(memDir, 'MEMORY.md'), secondaire: join(memDir, 'index-secondaire.md') };
}
const remplie = (n: number, extra: string[] = []) => ['# Mémoire', '- [Profil](profil.md) — qui est l\'utilisateur', ...extra,
  ...Array.from({ length: n }, (_, i) => `- [${String(10 + (i % 18)).padStart(2, '0')}-11 : fait ${i}](f${i}.md) — ${'détail '.repeat(8)}`)];

describe('L922/t8 — tasserIndex', () => {
  it('déplace des entrées datées dans l\'ordre du fichier jusqu\'au seuil, sans rien supprimer, et pointe vers l\'index secondaire', () => {
    const dir = tempDir();
    const garde = ['- ⚠ 12-11 : ne jamais pousser sur main sans porte', '- 13-11 : règle — toujours lancer la porte complète', '- note sans date'];
    const m = memoire(dir, remplie(60, garde));
    const avant = readFileSync(m.index, 'utf8');
    const lignes = tasserIndex(m.env, dir, 2000, '2026-12-10');
    const apres = readFileSync(m.index, 'utf8');
    const sec = readFileSync(m.secondaire, 'utf8');
    expect(Buffer.byteLength(apres)).toBeLessThanOrEqual(2000);
    expect(lignes[0]).toMatch(/index tassé : \d+ entrée\(s\) datée\(s\) déplacée\(s\) vers index-secondaire\.md, MEMORY\.md \d+ → \d+ octets \(seuil 2000\)/);
    // aucune ligne perdue : chaque ligne d'avant est dans l'un des deux fichiers
    for (const l of avant.split('\n')) expect(apres.includes(l) || sec.includes(l), l).toBe(true);
    // jamais une ligne ⚠, une règle de comportement ou une ligne non datée
    for (const l of [...garde, '- [Profil](profil.md) — qui est l\'utilisateur']) {
      expect(apres).toContain(l);
      expect(sec).not.toContain(l);
    }
    // les plus anciennes (en tête) partent d'abord ; la dernière reste
    expect(sec).toContain('fait 0](f0.md)');
    expect(apres).toContain('fait 59](f59.md)');
    expect(apres.split('\n')[1]).toMatch(/^- \[Index secondaire\]\(index-secondaire\.md\)/);
    expect(sec).toMatch(/^# Index secondaire de la mémoire\n\n## Tassé le 2026-12-10\n/);
  });

  it('ne touche pas un index sous le seuil ; un second tassement ajoute sans réécrire et ne double pas le pointeur', () => {
    const dir = tempDir();
    const m = memoire(dir, remplie(5));
    expect(tasserIndex(m.env, dir, 100_000, '2026-12-10')).toEqual([]);
    expect(existsSync(m.secondaire)).toBe(false);
    const n = memoire(dir, remplie(40));
    tasserIndex(n.env, dir, 3000, '2026-12-09');
    writeFileSync(n.index, `${readFileSync(n.index, 'utf8')}\n${remplie(30).slice(2).map((l) => l.replace('fait', 'neuf')).join('\n')}`);
    tasserIndex(n.env, dir, 3000, '2026-12-10');
    const sec = readFileSync(n.secondaire, 'utf8');
    expect(sec).toMatch(/## Tassé le 2026-12-09[\s\S]*## Tassé le 2026-12-10/);
    expect(readFileSync(n.index, 'utf8').match(/\(index-secondaire\.md\)/g)).toHaveLength(1);
  });

  it('au-dessus du seuil sans entrée datée déplaçable : rien n\'est écrit, la ligne le dit', () => {
    const dir = tempDir();
    const m = memoire(dir, ['# M', ...Array.from({ length: 40 }, (_, i) => `- ⚠ 01-11 : alerte ${i} ${'x'.repeat(40)}`)]);
    const avant = readFileSync(m.index, 'utf8');
    expect(tasserIndex(m.env, dir, 500, '2026-12-10')[0]).toMatch(/aucune entrée datée à tasser/);
    expect(readFileSync(m.index, 'utf8')).toBe(avant);
    expect(existsSync(m.secondaire)).toBe(false);
  });
});

describe('L922/t8 — session close --tasser et session.memoire.tasser', () => {
  async function cad(cwd: string, env: Record<string, string>, ...argv: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(argv, { cwd, env: { RAF_TODAY: '2026-12-10', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-10T18:30:00') });
    return { code, out: out.join('\n'), err: err.join('\n') };
  }
  async function projet(yaml?: string) {
    const dir = gitRepo();
    await cad(dir, {}, 'init', '--project', 'demo', '--no-hook');
    if (yaml) writeFileSync(join(dir, 'cadence.yaml'), yaml);
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    commit(dir, 'chore: plan', '2026-12-01T09:00:00');
    return dir;
  }

  it('sans réglage, session close propose sans écrire ; --tasser tasse ; le réglage tasse à la clôture et à la reprise', async () => {
    const dir = await projet('memory:\n  indexMaxBytes: 2000\n');
    const m = memoire(dir, remplie(60));
    expect((await cad(dir, m.env, 'session', 'close')).out).toMatch(/à regrouper sous une ligne/);
    expect(existsSync(m.secondaire)).toBe(false);
    const r = await cad(dir, m.env, 'session', 'close', '--tasser');
    expect(r.out).toMatch(/index tassé/);
    expect(r.out).not.toMatch(/à regrouper sous une ligne/); // la mesure suit le tassement
    expect(Buffer.byteLength(readFileSync(m.index, 'utf8'))).toBeLessThanOrEqual(2000);

    const auto = await projet('memory:\n  indexMaxBytes: 2000\nsession:\n  memoire:\n    tasser: on\n');
    const a = memoire(auto, remplie(60));
    expect((await cad(auto, a.env, 'session', 'close')).out).toMatch(/index tassé/);
    const b = memoire(auto, remplie(60));
    expect((await cad(auto, b.env, 'session', 'start')).out).toMatch(/Mémoire : index tassé/);
  });

  it('--tasser ne va qu\'avec session close ; session.memoire refuse une clé ou une valeur inconnue', async () => {
    const dir = await projet();
    const r = await cad(dir, {}, 'session', 'start', '--tasser');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--tasser ne va qu'avec session close/);
    const f = join(tempDir(), 'cadence.yaml');
    writeFileSync(f, 'session:\n  memoire:\n    tasser: souvent\n');
    expect(() => readSessionConfig(f)).toThrow(/session\.memoire\.tasser doit être « on » ou « off »/);
    writeFileSync(f, 'session:\n  memoire:\n    seuil: 3\n');
    expect(() => readSessionConfig(f)).toThrow(/session\.memoire\.seuil inconnu/);
    writeFileSync(f, 'session:\n  memoire:\n    tasser: off\n');
    expect(readSessionConfig(f).memoire).toEqual({ tasser: false });
  });
});
