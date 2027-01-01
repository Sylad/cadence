import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cad, depot, L746, lot, plan } from './recurrent-commun-l1290.js';
import { tempDir } from './helpers.js';

// L1290, issues : l'id d'un lot récurrent et son `last:` disent qu'UN passage a été fait et publié, pas que c'est celui qui cite l'issue.

const DECEMBRE = '2026-12-30T12:00:00Z', JANVIER = '2027-01-29T12:00:00Z', SOMMEIL = '2027-01-10T12:00:00Z';
const PUBLIE = '# Changelog\n\n## [Unreleased]\n\n## [1.0.0] - 2026-12-30\n\n- Dépendances (L746).\n';

const PATH = process.env.PATH;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
  const bin = tempDir();
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho \'[{"number":93,"title":"Janvier"}]\'\n');
  chmodSync(join(bin, 'gh'), 0o755);
  process.env.PATH = `${bin}:${PATH}`;
});
afterEach(() => {
  process.env.PATH = PATH;
});

const projet = (lots = L746, changelog = PUBLIE): string => {
  const dir = depot(join(tempDir(), 'cadence'), plan(lots));
  writeFileSync(join(dir, 'CHANGELOG.md'), changelog);
  return dir;
};
/** Les lignes du tour sur l'issue #93, à l'instant `a`. */
const issue = async (dir: string, a: string): Promise<string[]> => (await cad(dir, a, 'lead', 'tour')).out.split('\n').filter((l) => /#93\b/.test(l));
/** Le passage de décembre clos ; `CHANGELOG.md` le publie déjà. */
async function decembreFait(lots?: string, changelog?: string): Promise<string> {
  const dir = projet(lots, changelog);
  expect((await cad(dir, DECEMBRE, 'done', 'L746')).code).toBe(0);
  return dir;
}
const noter = (dir: string, a: string) => cad(dir, a, 'note', 'L746', 'Corriger issue #93');

describe('L1290 — une issue citée par un lot récurrent n\'est jamais à fermer par le tour', () => {
  it('passage de janvier démarré, issue ajoutée : rien à fermer (scénario de la revue)', async () => {
    const dir = await decembreFait();
    await cad(dir, JANVIER, 'start', 'L746');
    await noter(dir, JANVIER);
    expect(await issue(dir, JANVIER)).toEqual([]);
  });

  it('passage de janvier échu et pas démarré : rien à fermer', async () => {
    const dir = await decembreFait();
    await noter(dir, JANVIER);
    expect(await issue(dir, JANVIER)).toEqual([]);
  });

  it('entre deux passages, issue notée après le raf done de décembre : rien à fermer', async () => {
    const dir = await decembreFait();
    await noter(dir, SOMMEIL);
    expect(await issue(dir, SOMMEIL)).toEqual([]);
  });

  it('passage de janvier clos, seul celui de décembre publié : rien à fermer', async () => {
    const dir = await decembreFait();
    await cad(dir, JANVIER, 'start', 'L746');
    await noter(dir, JANVIER);
    expect((await cad(dir, JANVIER, 'done', 'L746')).code).toBe(0);
    expect(await issue(dir, JANVIER)).toEqual([]);
  });

  it('aucune version publiée : le passage de janvier à faire n\'est pas dit « done, pas encore publié »', async () => {
    const dir = await decembreFait(L746, '# Changelog\n\n## [Unreleased]\n');
    await cad(dir, JANVIER, 'start', 'L746');
    await noter(dir, JANVIER);
    expect(await issue(dir, JANVIER)).toEqual([]);
  });

  it('citée aussi par un lot ordinaire clos et publié : le récurrent la tient', async () => {
    const dir = await decembreFait(L746 + lot('L747', 'Correctif (issue #93)'), PUBLIE.replace('(L746)', '(L746, L747)'));
    await cad(dir, DECEMBRE, 'done', 'L747');
    await noter(dir, SOMMEIL);
    expect(await issue(dir, SOMMEIL)).toEqual([]);
  });

  it('citée par le titre, passage clos et publié : tenue tant que la récurrence dure ; après raf drop, plus aucun lot ne la cite', async () => {
    const dir = await decembreFait(L746.replace('mensuelle', 'mensuelle (issue #93)'));
    expect(await issue(dir, SOMMEIL)).toEqual([]);
    expect((await cad(dir, SOMMEIL, 'drop', 'L746', '--reason', 'plus utile')).code).toBe(0);
    expect(await issue(dir, SOMMEIL)).toEqual(['cadence · issue #93 « Janvier » · ouverte, aucun lot du plan ne la cite']);
  });

  it('un lot ordinaire clos et publié reste à fermer, à côté d\'un récurrent qui ne la cite pas', async () => {
    const dir = await decembreFait(L746 + lot('L747', 'Correctif (issue #93)'), PUBLIE.replace('(L746)', '(L746, L747)'));
    await cad(dir, DECEMBRE, 'done', 'L747');
    expect(await issue(dir, SOMMEIL)).toEqual(['cadence · issue #93 « Janvier » · ouverte, mais L747 est publié — la fermer : gh issue close 93']);
  });
});
