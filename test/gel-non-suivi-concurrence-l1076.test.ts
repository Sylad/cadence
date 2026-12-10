// L1076, revue r2 : la mise de côté de la base de formatage sous une écriture concurrente et sous une panne du disque. Les appels système du module sont
// interceptés : une sauvegarde glissée juste après la prise de la base, un dossier git sur un autre volume (EXDEV), un disque plein au milieu d'une copie
// (fichier tronqué), un volume sans liens physiques, une base qui disparaît ou apparaît entre la lecture et le geste.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupTempDirs, tempDir } from './helpers.js';

type Fs = typeof import('node:fs');
const pannes = vi.hoisted(() => ({
  rename: null as null | ((de: string, vers: string, reel: (a: string, b: string) => void) => void),
  copie: null as null | ((de: string, vers: string, reel: (a: string, b: string) => void) => void),
  lien: null as null | ((de: string, vers: string, reel: (a: string, b: string) => void) => void),
}));
vi.mock('node:fs', async (orig) => {
  const fs = await orig<Fs>();
  return {
    ...fs,
    renameSync: (a: string, b: string) => (pannes.rename ? pannes.rename(a, b, fs.renameSync) : fs.renameSync(a, b)),
    copyFileSync: (a: string, b: string) => (pannes.copie ? pannes.copie(a, b, fs.copyFileSync) : fs.copyFileSync(a, b)),
    linkSync: (a: string, b: string) => (pannes.lien ? pannes.lien(a, b, fs.linkSync) : fs.linkSync(a, b)),
  };
});
const { abandonnerRebase, rendreGelsDeCote, retirerGelsNonSuivis } = await import('../scripts/gel-du-run.mjs');

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const BASE = '.cadence/analyse/format-ruff.json';
const LOCALE = '{"y|format":7}\n', NEUVE = '{"sauvee-pendant|format":1}\n';
const REMISE = `base de formatage non suivie remise en place (L1076) : ${BASE} — le rebase n'a pas abouti`;
const ecrire = (r: string, f: string, texte: string) => { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), texte); };
const erreur = (code: string) => Object.assign(new Error(`${code}: panne simulée`), { code });
afterEach(() => { pannes.rename = null; pannes.copie = null; pannes.lien = null; });
afterAll(() => cleanupTempDirs());

/** main et un worktree `lot` qui porte la base non suivie `LOCALE` ; main reçoit la sienne (`{}`) : le rebase la demande. */
function scene(): { repo: string; wt: string; ici: string; sha: string } {
  const repo = tempDir();
  git(repo, 'init', '-q', '-b', 'main');
  ecrire(repo, 'a.txt', 'a\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base');
  const wt = join(tempDir(), 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'lot', wt, 'main');
  ecrire(wt, 'b.txt', 'b\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-qm', 'feat(L9): b');
  ecrire(wt, BASE, LOCALE);
  ecrire(repo, BASE, '{}\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'chore: le lead');
  return { repo, wt, ici: join(wt, BASE), sha: git(repo, 'rev-parse', 'main') };
}
const deCote = (wt: string) => resolve(wt, git(wt, 'rev-parse', '--git-path', 'cadence-gels-l1076'));
const fichiers = (d: string) => (existsSync(d) ? readdirSync(d, { recursive: true }).map(String).filter((x) => statSync(join(d, x)).isFile()).sort() : []);
const rebase = (wt: string) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'rebase', '-q', 'main'], { cwd: wt, encoding: 'utf8' });
/** Le dossier git du worktree est « sur un autre volume » : tout rename qui y entre depuis le worktree échoue en EXDEV. */
const autreVolume = (wt: string) => (de: string, vers: string, reel: (a: string, b: string) => void) => {
  if (de.startsWith(wt) && vers.startsWith(deCote(wt))) throw erreur('EXDEV');
  reel(de, vers);
};
/** Disque plein : la copie écrit la moitié du fichier, puis échoue. */
const disquePlein = (de: string, vers: string) => { const t = readFileSync(de, 'utf8'); writeFileSync(vers, t.slice(0, t.length >> 1)); throw erreur('ENOSPC'); };

describe('L1076, revue r2 — sauvegarde concurrente (majeur) : ce qu\'un autre écrit pendant le retrait n\'est pas effacé', () => {
  it('une sauvegarde arrive juste après la prise de la base : elle reste au worktree ; le rebase la trouve, l\'abandon la garde (plus récente) et oublie la copie', () => {
    const { wt, ici, sha } = scene();
    const sauvegarde = (de: string, vers: string, reel: (a: string, b: string) => void) => { reel(de, vers); if (de === ici) writeFileSync(ici, NEUVE); };
    pannes.rename = sauvegarde; pannes.copie = sauvegarde; // quel que soit le geste qui prend la base : la copie d'avant la revue r2 l'effaçait ensuite
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([expect.stringMatching(/retirée avant le rebase \(L1076\) : .* versionnée, différente de celle du worktree : celle de la cible fait foi$/)]);
    expect(readFileSync(ici, 'utf8')).toBe(NEUVE);
    expect(readFileSync(join(deCote(wt), sha, BASE), 'utf8')).toBe(LOCALE); // ce qui est dit « différente » est bien ce qui a été mis de côté
    const r = rebase(wt);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('format-ruff.json'); // git la nomme : rien n'est perdu sans bruit
    expect(abandonnerRebase(wt)).toEqual([]);
    expect(readFileSync(ici, 'utf8')).toBe(NEUVE);
    expect(fichiers(deCote(wt))).toEqual([]);
  });

  it('sans sauvegarde concurrente, la base est déplacée d\'un seul geste : aucune copie n\'est écrite (rien entre « copiée » et « effacée »)', () => {
    const { wt, ici, sha } = scene();
    const gestes: string[] = [];
    pannes.rename = (de, vers, reel) => { gestes.push(`rename ${de === ici ? 'base' : de}`); reel(de, vers); };
    pannes.copie = (de, vers, reel) => { gestes.push('copie'); reel(de, vers); };
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    expect(gestes).toEqual(['rename base']);
    expect([existsSync(ici), readFileSync(join(deCote(wt), sha, BASE), 'utf8')]).toEqual([false, LOCALE]);
  });

  it('dossier git sur un autre volume (EXDEV) : la base est prise par un rename à côté d\'elle, copiée en entier, sans reste ; une sauvegarde arrivée après la prise reste au worktree', () => {
    const a = scene();
    pannes.rename = autreVolume(a.wt);
    expect(retirerGelsNonSuivis(a.wt, 'main')).toEqual([expect.stringMatching(/retirée avant le rebase \(L1076\)/)]);
    expect(fichiers(join(a.wt, '.cadence'))).toEqual([]);
    expect(fichiers(deCote(a.wt))).toEqual([`${a.sha}/${BASE}`]);
    expect(readFileSync(join(deCote(a.wt), a.sha, BASE), 'utf8')).toBe(LOCALE);
    expect(rebase(a.wt).status).toBe(0);

    const b = scene(), volume = autreVolume(b.wt);
    pannes.rename = (de, vers, reel) => { volume(de, vers, reel); if (de === b.ici) writeFileSync(b.ici, NEUVE); };
    expect(retirerGelsNonSuivis(b.wt, 'main')).toHaveLength(1);
    expect(readFileSync(b.ici, 'utf8')).toBe(NEUVE);
    expect(fichiers(join(b.wt, '.cadence'))).toEqual(['analyse/format-ruff.json']);
    expect(readFileSync(join(deCote(b.wt), b.sha, BASE), 'utf8')).toBe(LOCALE);
  });

  it('autre volume ET disque plein pendant la copie : la base revient à sa place, entière, la ligne dit « gardée » et dit vrai ; ni copie tronquée, ni reste', () => {
    const { wt, ici } = scene();
    pannes.rename = autreVolume(wt); pannes.copie = disquePlein;
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([expect.stringMatching(
      /^base de formatage non suivie gardée \(L1076\) : \.cadence\/analyse\/format-ruff\.json — mise de côté impossible \(ENOSPC: panne simulée\) : le rebase sur [0-9a-f]{7} la trouvera$/)]);
    expect(readFileSync(ici, 'utf8')).toBe(LOCALE);
    expect(fichiers(join(wt, '.cadence'))).toEqual(['analyse/format-ruff.json']);
    expect(fichiers(deCote(wt))).toEqual([]);
    expect(rebase(wt).stderr).toContain('format-ruff.json'); // « le rebase la trouvera »
  });

  it('autre volume, disque plein, et une sauvegarde arrivée entre-temps à la place de la base : la sauvegarde est gardée (plus récente), la ligne dit encore vrai', () => {
    const { wt, ici } = scene();
    pannes.rename = autreVolume(wt);
    pannes.copie = (de, vers) => { writeFileSync(ici, NEUVE); disquePlein(de, vers); };
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([expect.stringMatching(/gardée \(L1076\) : .* le rebase sur [0-9a-f]{7} la trouvera$/)]);
    expect(readFileSync(ici, 'utf8')).toBe(NEUVE);
    expect(fichiers(join(wt, '.cadence'))).toEqual(['analyse/format-ruff.json']);
  });

  it('autre volume, disque plein, et la base ne peut pas être rendue non plus (aucun lien, aucune copie) : la ligne dit où elle est restée, et elle y est', () => {
    const { wt, ici } = scene();
    pannes.rename = autreVolume(wt); pannes.copie = disquePlein; pannes.lien = () => { throw erreur('EPERM'); };
    const lignes = retirerGelsNonSuivis(wt, 'main');
    expect(lignes).toEqual([expect.stringMatching(/^base de formatage non suivie déplacée \(L1076\) : \.cadence\/analyse\/format-ruff\.json — mise de côté impossible \(ENOSPC: panne simulée\) ; elle reste dans \S+$/)]);
    const reste = lignes[0].split(' ; elle reste dans ')[1];
    expect(readFileSync(reste, 'utf8')).toBe(LOCALE);
    expect(existsSync(ici)).toBe(false); // ni « gardée » ni « le rebase la trouvera » : ce serait faux
  });

  it('la base disparaît entre la liste et le geste (un autre l\'a retirée) : rien n\'est dit, rien ne lève, le rebase passe', () => {
    const { wt, ici } = scene();
    pannes.rename = (de, vers, reel) => { if (de === ici) rmSync(ici); reel(de, vers); };
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([]);
    expect(fichiers(deCote(wt))).toEqual([]);
    expect(rebase(wt).status).toBe(0);
  });
});

describe('L1076, revue r2 — remise en place (mineur) : ni fichier tronqué, ni base plus récente écrasée', () => {
  /** La base mise de côté, puis un rebase jamais joué (coupure) : la remise est due. */
  const aRendre = () => { const s = scene(); expect(retirerGelsNonSuivis(s.wt, 'main')).toHaveLength(1); return s; };

  it('la remise pose la base par un lien : aucune copie écrite à sa place (rien à tronquer)', () => {
    const { wt, ici } = aRendre();
    const gestes: string[] = [];
    pannes.copie = (de, vers, reel) => { gestes.push('copie'); reel(de, vers); };
    pannes.lien = (de, vers, reel) => { gestes.push(`lien vers ${vers === ici ? 'base' : vers}`); reel(de, vers); };
    expect(rendreGelsDeCote(wt)).toEqual([REMISE]);
    expect(gestes).toEqual(['lien vers base']);
    expect([readFileSync(ici, 'utf8'), statSync(ici).nlink, fichiers(deCote(wt))]).toEqual([LOCALE, 1, []]);
  });

  it('autre volume et disque plein pendant la copie (scénario de la revue) : rien de tronqué à la place de la base, la copie reste et son chemin est dit ; le passage suivant la rend entière', () => {
    const { wt, ici, sha } = aRendre();
    const copie = join(deCote(wt), sha, BASE);
    pannes.lien = (de, vers, reel) => { if (de === copie) throw erreur('EXDEV'); reel(de, vers); };
    pannes.copie = disquePlein;
    expect(rendreGelsDeCote(wt)).toEqual([`base de formatage non suivie NON remise en place (L1076) : ${BASE} — ENOSPC: panne simulée ; sa copie reste dans ${copie}`]);
    expect(existsSync(ici)).toBe(false); // avant : un fichier tronqué ici, pris au passage suivant pour « plus récent », et la bonne copie effacée
    expect(fichiers(join(wt, '.cadence'))).toEqual([]);
    expect(readFileSync(copie, 'utf8')).toBe(LOCALE);
    pannes.lien = null; pannes.copie = null;
    expect(rendreGelsDeCote(wt)).toEqual([REMISE]);
    expect(readFileSync(ici, 'utf8')).toBe(LOCALE);
  });

  it('autre volume, disque sain : la base est copiée en entier à côté, posée par un lien, sans reste', () => {
    const { wt, ici, sha } = aRendre();
    const copie = join(deCote(wt), sha, BASE);
    pannes.lien = (de, vers, reel) => { if (de === copie) throw erreur('EXDEV'); reel(de, vers); };
    expect(rendreGelsDeCote(wt)).toEqual([REMISE]);
    expect([readFileSync(ici, 'utf8'), fichiers(join(wt, '.cadence')), fichiers(deCote(wt))]).toEqual([LOCALE, ['analyse/format-ruff.json'], []]);
  });

  it('un volume sans liens physiques : la copie complète prend la place d\'un seul geste ; si la place a été prise entre-temps, elle n\'est pas écrasée', () => {
    const a = aRendre();
    pannes.lien = () => { throw erreur('EPERM'); };
    expect(rendreGelsDeCote(a.wt)).toEqual([REMISE]);
    expect([readFileSync(a.ici, 'utf8'), fichiers(join(a.wt, '.cadence')), fichiers(deCote(a.wt))]).toEqual([LOCALE, ['analyse/format-ruff.json'], []]);

    const b = aRendre();
    pannes.lien = () => { throw erreur('EPERM'); };
    pannes.copie = (de, vers, reel) => { reel(de, vers); writeFileSync(b.ici, NEUVE); };
    expect(rendreGelsDeCote(b.wt)).toEqual([]);
    expect([readFileSync(b.ici, 'utf8'), fichiers(join(b.wt, '.cadence')), fichiers(deCote(b.wt))]).toEqual([NEUVE, ['analyse/format-ruff.json'], []]);
  });

  it('une base réécrite entre le constat « place libre » et la pose (la porte rejouée, un éditeur) : elle est gardée, rien n\'est dit remis, la copie est oubliée', () => {
    for (const autreVol of [false, true]) {
      const { wt, ici, sha } = aRendre();
      const copie = join(deCote(wt), sha, BASE);
      pannes.lien = (de, vers, reel) => {
        if (autreVol && de === copie) throw erreur('EXDEV');
        if (vers === ici) writeFileSync(ici, NEUVE);
        reel(de, vers);
      };
      expect(rendreGelsDeCote(wt), `autre volume : ${autreVol}`).toEqual([]);
      expect([readFileSync(ici, 'utf8'), fichiers(join(wt, '.cadence')), fichiers(deCote(wt))]).toEqual([NEUVE, ['analyse/format-ruff.json'], []]);
      pannes.lien = null;
    }
  });
});
