import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// L608 (E17 de docs/etudes/ensemble-2026-11.md) : src/config.ts lisait huit familles de clés de cadence.yaml ; chacune rejoint son module.
const root = join(__dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

/** Famille de clés → module qui la lit, et le texte par lequel il la lit. */
const FAMILLES: [string, string, string][] = [
  ['plan', 'src/plan/plan-config.ts', 'doc?.plan'],
  ['news', 'src/news/news-config.ts', "readYamlKey(file, 'news')"],
  ['hook', 'src/hook/hook-config.ts', "readYamlKey(file, 'hook')"],
  ['session', 'src/session/session-config.ts', "readYamlKey(file, 'session')"],
  ['porte', 'src/porte/porte-config.ts', "readYamlKey(file, 'porte')"],
  ['verify', 'src/verify/verify-config.ts', "readYamlKey(file, 'verify')"],
  ['docs', 'src/docsync/docs-config.ts', '?.docs'],
  ['references', 'src/docsync/references-config.ts', "readYamlKey(file, 'references')"],
  ['migrate', 'src/migrate/migrate-config.ts', "readYamlKey(file, 'migrate')"],
];

describe('L608 — config.ts découpé', () => {
  it('src/config.ts n’existe plus et aucun fichier n’importe config.js', () => {
    expect(existsSync(join(root, 'src/config.ts'))).toBe(false);
    const g = spawnSync('git', ['grep', '-lE', "from '(\\.\\./|\\./)+(src/)?config\\.js'", '--', 'src', 'test', 'v2', 'scripts', 'plugins'], { cwd: root, encoding: 'utf8' });
    expect(g.stdout).toBe('');
    expect(g.status).toBe(1); // git grep : 1 = aucune correspondance, 2 = erreur
  });

  it.each(FAMILLES)('la clé %s: est lue par %s', (_cle, module, lecture) => {
    expect(read(module)).toContain(lecture);
  });

  it('une famille n’est lue que par son module : aucun autre module de config ne lit sa clé', () => {
    for (const [cle, module] of FAMILLES) {
      for (const [, autre] of FAMILLES) if (autre !== module) expect(read(autre), `${autre} lit ${cle}:`).not.toContain(`readYamlKey(file, '${cle}')`);
    }
  });
});
