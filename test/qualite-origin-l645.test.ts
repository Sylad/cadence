import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { refDepartLot, retardSurBranche } from '../scripts/qualite.mjs';

import { cleanupTempDirs, gitRepo } from './helpers.js';

afterAll(cleanupTempDirs);

const QUALITE = join(process.cwd(), 'scripts/qualite.mjs');

/** Un dépôt dont main a `avance` commits de plus que origin/main (posé à la main : pas de remote réel). */
function depot(avance: number, { origin = true }: { origin?: boolean } = {}) {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (n: number) => { writeFileSync(join(dir, `f${n}.txt`), String(n)); git('add', '--', `f${n}.txt`); git('commit', '-qm', `c${n}`); };
  commit(0);
  if (origin) git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (let i = 1; i <= avance; i++) commit(i);
  return { dir, git };
}

describe('L645 — le cliquet contre origin/main refuse un origin/main en retard sur main, avant de mesurer', () => {
  it('R1 — origin/main en retard de 2 commits : le refus dit « origin/main est en retard de 2 commits sur main »', () => {
    const { dir } = depot(2);
    const r = retardSurBranche(dir, 'origin/main');
    expect(r?.code).toBe(1);
    expect(r?.texte).toContain('origin/main est en retard de 2 commits sur main');
  });

  it('R1 — un seul commit de retard : le singulier', () => {
    expect(retardSurBranche(depot(1).dir, 'origin/main')?.texte).toContain('en retard de 1 commit sur main');
  });

  it('R1 — origin/main à jour : pas de refus', () => {
    expect(retardSurBranche(depot(0).dir, 'origin/main')).toBeNull();
  });

  it('R1 — une référence qui n’est pas origin/<branche> n’est pas jugée (main, un sha)', () => {
    const { dir } = depot(2);
    expect(retardSurBranche(dir, 'main')).toBeNull();
    expect(retardSurBranche(dir, 'HEAD~1')).toBeNull();
  });

  it('R1 — sans branche locale du même nom (clone de la CI) ou sans origin/main : pas de refus, lireRef dira le reste', () => {
    const { dir, git } = depot(2);
    git('branch', '-m', 'main', 'autre');
    expect(retardSurBranche(dir, 'origin/main')).toBeNull();
    expect(retardSurBranche(depot(0, { origin: false }).dir, 'origin/main')).toBeNull();
  });

  it('R1 — la ligne de commande refuse (code 1) avec ce texte, sans passer par la mesure', () => {
    const { dir } = depot(3);
    const r = spawnSync('node', [QUALITE, '--contre', 'origin/main'], { cwd: dir, encoding: 'utf8' });
    expect(r.status).toBe(1);
    // « Sans passer par la mesure » : la sortie est exactement le texte du refus, rien de la mesure (qui écrit son verdict sur stdout ou stderr) — L686 : pas de chronomètre.
    expect(r.stderr.trim()).toBe(retardSurBranche(dir, 'origin/main')!.texte);
    expect(r.stdout).toBe('');
  });
});

describe('L645 — le test compare à la ligne de base du départ du lot', () => {
  it('R2 — origin/main à jour : la référence est origin/main (comme tests.yml)', () => {
    expect(refDepartLot(depot(0).dir)).toBe('origin/main');
  });

  it('R2 — origin/main en retard sur main : la référence est main, le départ du lot (comme la porte)', () => {
    expect(refDepartLot(depot(2).dir)).toBe('main');
  });

  it('R2 (L975) — sans origin/main (clone d\'un paquet git dont le remote porte un autre nom) : la référence est main, le départ du lot', () => {
    const { dir } = depot(2, { origin: false });
    expect(refDepartLot(dir)).toBe('main');
    expect(spawnSync('node', [QUALITE, '--contre', refDepartLot(dir)], { cwd: dir, encoding: 'utf8' }).stderr).not.toMatch(/introuvable/);
  });
});
