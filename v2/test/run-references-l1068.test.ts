// L1068, suite de la revue de L1067 : un document dossier de references.run est traité comme une --piece.
// 1) au-delà de BORNE_FICHIERS (pièces et références comptées ensemble), le lancement est refusé avec le message de --piece, rien de lancé ;
// 2) un dossier de références illisible (droits) est refusé « illisible » au lieu d'être compté comme absent ; absent ou vide, il reste absent ;
// 3) un dossier imbriqué (sous-dossiers) donne tous ses fichiers, pour --piece et pour references.run ;
// 4) un lien symbolique de fichier, dans un dossier ou nommé seul, est gardé (chemin du lien), pour --piece et pour references.run.
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BORNE_FICHIERS } from '../../scripts/pieces-run.mjs';
import { aiguiller } from '../src/run/aiguillage.js';
import { cmdRun } from '../src/run/cli.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
const aRendre: string[] = [];
afterEach(() => { for (const d of aRendre.splice(0)) chmodSync(d, 0o700); });

async function lancer(repo: string, args: string[]) {
  const sortie: string[] = [], appels: Appel[] = [];
  const io = { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) };
  const code = await cmdRun(args, io, fauxClaude([commite('fait.txt')], appels));
  return { code, sortie: sortie.join('\n'), appels };
}
/** Écrit et commite references.run (mot charte → `docs`, chemins absolus hors du dépôt) dans le cadence.yaml du dépôt de test (le worktree le lit au commit). */
function charte(repo: string, docs: string[]) {
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [charte], docs: [${docs.map((d) => JSON.stringify(d)).join(', ')}] }\n`);
  git(repo, 'add', 'cadence.yaml'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'charte');
}
/** Un dossier à côté du dépôt : a.md, sous/b.md, sous/bas/c.md. */
function imbrique(repo: string, nom: string) {
  const d = join(dirname(repo), nom);
  mkdirSync(join(d, 'sous', 'bas'), { recursive: true });
  const f = ['a.md', 'sous/b.md', 'sous/bas/c.md'].map((x) => join(d, x));
  for (const x of f) writeFileSync(x, 'x\n');
  return { d, f };
}
/** Un dossier à côté du dépôt avec un fichier et un lien symbolique vers un fichier hors du dossier. */
function avecLien(repo: string, nom: string) {
  const d = join(dirname(repo), nom), cible = join(dirname(repo), `${nom}-cible.md`);
  mkdirSync(d); writeFileSync(cible, 'cible\n'); writeFileSync(join(d, 'a.md'), 'a\n');
  symlinkSync(cible, join(d, 'lien.md'));
  return { d, a: join(d, 'a.md'), lien: join(d, 'lien.md') };
}
const pieces = (a: Appel[]) => JSON.parse(a[0].env.CADENCE_PIECES!) as string[];

describe('L1068 — references.run : même borne et même refus d\'un illisible que --piece', () => {
  it('1) un dossier de références au-delà de la borne : refusé avec le message de --piece, rien de lancé', async () => {
    const repo = depot(), d = join(dirname(repo), 'grosse');
    mkdirSync(d);
    for (let i = 0; i <= BORNE_FICHIERS; i++) writeFileSync(join(d, `f${String(i).padStart(3, '0')}.md`), 'x');
    charte(repo, [d]);
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'charte']);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : ${BORNE_FICHIERS + 1} fichiers à lire, plus que la borne de ${BORNE_FICHIERS} (${d} : ${BORNE_FICHIERS + 1}) ; `
      + 'nommer les fichiers utiles, un sous-dossier ou un motif plus étroit, rien n\'est lancé');
    expect(appels).toHaveLength(0);
    expect(etats(repo)).toHaveLength(0);
  });

  it('1) pièces et références comptent ensemble : sous la borne chacune, refusées ensemble au-delà', () => {
    const repo = depot(), d = join(dirname(repo), 'moitie');
    mkdirSync(d);
    for (let i = 0; i < BORNE_FICHIERS; i++) writeFileSync(join(d, `f${String(i).padStart(3, '0')}.md`), 'x');
    charte(repo, [d]);
    expect(aiguiller('la charte', repo, []).pieces).toHaveLength(BORNE_FICHIERS);
    expect(() => aiguiller('la charte', repo, ['/ailleurs/p.md']))
      .toThrow(`${BORNE_FICHIERS + 1} fichiers à lire, plus que la borne de ${BORNE_FICHIERS} (pièces données : 1, ${d} : ${BORNE_FICHIERS})`);
  });

  it('2) un dossier de références illisible : refusé « illisible », pas compté comme absent ; absent ou vide, il reste absent', async () => {
    const repo = depot(), ferme = join(dirname(repo), 'ferme');
    mkdirSync(ferme); writeFileSync(join(ferme, 'a.md'), 'a\n');
    chmodSync(ferme, 0); aRendre.push(ferme);
    charte(repo, [ferme]);
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'charte']);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : référence refusée : ${ferme} (references.run de cadence.yaml) : illisible (${ferme} : EACCES) ; `);
    expect(sortie).toContain('rien n\'est lancé');
    expect(appels).toHaveLength(0);
    expect(etats(repo)).toHaveLength(0);
    const vide = join(dirname(repo), 'vide'); mkdirSync(vide);
    charte(repo, [join(dirname(repo), 'absent'), vide]);
    expect(aiguiller('la charte', repo, []).raison).toBe('charte → aucun document présent');
  });

  it('2) des entrées inaccessibles (dossier listable sans droit x) : refusé « illisible » aussi', () => {
    const repo = depot(), d = join(dirname(repo), 'sansx');
    mkdirSync(d); writeFileSync(join(d, 'a.md'), 'a\n');
    chmodSync(d, 0o600); aRendre.push(d);
    charte(repo, [d]);
    expect(() => aiguiller('la charte', repo, [])).toThrow(`référence refusée : ${d} (references.run de cadence.yaml) : illisible (${d} : listable mais ses entrées sont inaccessibles`);
  });

  it('3) dossier imbriqué en --piece : les fichiers des sous-dossiers vont au hook et à la ligne de lancement', async () => {
    const repo = depot(), { d, f } = imbrique(repo, 'piece');
    const { code, sortie, appels } = await lancer(repo, ['travaille', '--piece', d]);
    expect(code).toBe(0);
    expect(pieces(appels)).toEqual(f);
    expect(sortie).toContain(`pièces données : ${f.join(', ')}`);
  });

  it('3) dossier imbriqué en references.run : les fichiers des sous-dossiers vont au hook et à la ligne de lancement', async () => {
    const repo = depot(), { d, f } = imbrique(repo, 'charte');
    charte(repo, [d]);
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'charte']);
    expect(code).toBe(0);
    expect(pieces(appels)).toEqual(f);
    expect(sortie).toContain(`charte → ${f.join(', ')}`);
  });

  it('4) lien symbolique de fichier en --piece : dans un dossier ou nommé seul, gardé sous le chemin du lien', async () => {
    const repo = depot(), { d, a, lien } = avecLien(repo, 'piece');
    const dossier = await lancer(repo, ['travaille', '--piece', d]);
    expect(dossier.code).toBe(0);
    expect(pieces(dossier.appels)).toEqual([a, lien]);
    const seul = await lancer(depot(), ['travaille', '--piece', lien]); // un dépôt neuf : fait.txt est déjà commité dans le premier
    expect(seul.code).toBe(0);
    expect(pieces(seul.appels)).toEqual([lien]);
  });

  it('4) lien symbolique de fichier en references.run : dans un dossier ou nommé seul, gardé sous le chemin du lien', async () => {
    const repo = depot(), { d, a, lien } = avecLien(repo, 'charte');
    charte(repo, [d]);
    const dossier = await lancer(repo, ['Applique', 'la', 'charte']);
    expect(dossier.code).toBe(0);
    expect(pieces(dossier.appels)).toEqual([a, lien]);
    expect(dossier.sortie).toContain(`charte → ${a}, ${lien}`);
    charte(repo, [lien]);
    expect(aiguiller('la charte', repo, []).pieces).toEqual([lien]);
  });
});
