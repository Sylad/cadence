import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkLotsDone } from '../scripts/mise-en-service.mjs';
import { cad, commit, depot, git, L746, L746_MORT, lot, plan } from './recurrent-commun-l1290.js';
import { tempDir } from './helpers.js';

// L1290, revue du 30-12 (non conforme au sha fa57c2b96), défaut 2 : la mise en service n'acceptait que `status: done`, et un passage clos d'un lot
// récurrent remet le lot à `todo` : toute mise en service qui contenait ses commits était refusée, lots suivants compris.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const DONE = '2026-12-30T12:00:00Z', ECHU = '2027-01-29T10:00:00Z', REVUE = 'reviewSince: 2026-10-03\n';
const projet = (texte = L746, tete = ''): { dir: string; servi: string } => {
  const dir = depot(join(tempDir(), 'cadence'), plan(texte, tete));
  return { dir, servi: git(dir, 'rev-parse', 'HEAD') };
};
/** La mise en service du HEAD, plan commité, au-dessus du sha servi. */
function sert(dir: string, servi: string): () => void {
  if (git(dir, 'status', '--porcelain')) commit(dir, 'plan: à jour', '2027-03-01T00:00:00Z');
  return () => checkLotsDone(dir, git(dir, 'rev-parse', 'HEAD'), servi);
}

/** Le passage de décembre fait, relu et clos. */
async function clos(texte = L746, tete = REVUE): Promise<{ dir: string; servi: string }> {
  const { dir, servi } = projet(texte, tete);
  commit(dir, 'chore(L746): dépendances', '2026-12-30T10:00:00Z', 'a.txt');
  await cad(dir, '2026-12-30T11:00:00Z', 'review', 'L746', 'conforme');
  expect((await cad(dir, DONE, 'done', 'L746')).code).toBe(0);
  return { dir, servi };
}

describe('L1290 défaut 2 — la mise en service accepte le travail d\'un passage clos', () => {
  it('passage relu et clos : ses commits sont servis, les lots suivants aussi', async () => {
    const { dir, servi } = await clos(L746 + lot('L2', 'Suivant'));
    commit(dir, 'fix(L2): suivant', '2026-12-30T13:00:00Z', 'b.txt');
    await cad(dir, '2026-12-30T13:30:00Z', 'review', 'L2', 'conforme');
    expect((await cad(dir, '2026-12-30T14:00:00Z', 'done', 'L2')).code).toBe(0);
    expect(sert(dir, servi)).not.toThrow();
  });

  it('la suite commitée après raf done est servie, avant et après le raf start suivant', async () => {
    const { dir, servi } = await clos();
    commit(dir, 'fix(L746): décembre', '2026-12-30T16:00:00Z', 'b.txt');
    expect(sert(dir, servi)).not.toThrow();
    await cad(dir, '2026-12-30T17:00:00Z', 'start', 'L746');
    expect(sert(dir, servi)).not.toThrow();
  });

  it('le travail du passage à faire reste refusé : à l\'échéance lot todo, puis lot démarré, et un lot jamais fait', async () => {
    const { dir, servi } = await clos();
    commit(dir, 'chore(L746): janvier', ECHU, 'b.txt');
    expect(sert(dir, servi)).toThrow(/L746 \(todo\)/);
    await cad(dir, ECHU, 'start', 'L746');
    expect(sert(dir, servi)).toThrow(/L746 \(doing\)/);
    const neuf = projet();
    commit(neuf.dir, 'chore(L746): premier', '2026-12-30T10:00:00Z', 'a.txt');
    expect(sert(neuf.dir, neuf.servi)).toThrow(/L746 \(todo\)/);
  });

  it('un passage clos par --force sans revue est servi, comme un lot done', async () => {
    const { dir, servi } = projet(L746, REVUE);
    commit(dir, 'chore(L746): pas relu', '2026-12-30T10:00:00Z', 'a.txt');
    expect((await cad(dir, DONE, 'done', 'L746', '--force')).code).toBe(0);
    expect(sert(dir, servi)).not.toThrow();
  });

  it('récurrence arrêtée par raf drop : les passages clos restent servis, le passage abandonné doit être annulé', async () => {
    const { dir, servi } = await clos();
    commit(dir, 'fix(L746): décembre', '2026-12-30T16:00:00Z', 'b.txt');
    expect((await cad(dir, '2027-01-05T10:00:00Z', 'drop', 'L746', '--reason', 'plus utile')).code).toBe(0);
    expect(sert(dir, servi)).not.toThrow();
    const autre = await clos();
    await cad(autre.dir, '2027-01-10T10:00:00Z', 'start', 'L746');
    commit(autre.dir, 'chore(L746): entamé', '2027-01-10T11:00:00Z', 'b.txt');
    await cad(autre.dir, '2027-01-11T10:00:00Z', 'drop', 'L746', '--reason', 'plus utile');
    expect(sert(autre.dir, autre.servi)).toThrow(/L746 \(dropped\)/);
  });

  it('une récurrence close par une ancienne version (status: done) reste servie', () => {
    const { dir, servi } = projet(L746_MORT);
    commit(dir, 'fix(L746): novembre', '2026-11-18T10:00:00Z', 'a.txt');
    expect(sert(dir, servi)).not.toThrow();
  });
});
