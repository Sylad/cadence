// L1235 (#92 du pro) : une pièce trop grosse pour Read est refusée au lancement, avant le worktree et avant --fond.
// Vécu : un index JSON de 2 Mo passé en --piece était accepté, le run restait 28 min en mode complet devant le hook de lecture obligatoire.
// 1) fichier texte au-delà de BORNE_OCTETS : refusé au lancement (cmdRun, avec et sans --fond, et --relire), le message dit la taille, la borne et quoi passer ;
// 2) la borne exacte passe, un octet de plus est refusé, et les deux tailles ne s'affichent pas pareil ;
// 3) dans un dossier ou un motif, le gros fichier est nommé ; images et PDF ne comptent pas ;
// 4) le total de texte est borné : des morceaux chacun sous la borne ne la contournent pas ; un même fichier par lien n'est compté qu'une fois ;
// 5) un document de references.run trop gros : refusé « référence refusée », le total compte pièces et références ensemble ;
// 6) donnée périmée : un fichier qui grossit après le contrôle du lanceur est refusé par executerRun (le run --fond le refait), sans worktree.
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BORNE_OCTETS, BORNE_OCTETS_TOTAL, piecesALire, taille } from '../../scripts/pieces-run.mjs';
import { aiguiller } from '../src/run/aiguillage.js';
import { cmdRun } from '../src/run/cli.js';
import { executerRun } from '../src/run/run.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
const tels = (p: string) => p;
/** Un fichier texte de `n` octets (des lignes de « x », sans octet nul : un dossier ne l'écarte pas comme binaire). */
const fichier = (f: string, n: number) => { writeFileSync(f, Buffer.alloc(n, 'xxxxxxxxxxxxxxx\n')); return f; };
async function lancer(repo: string, args: string[]) {
  const sortie: string[] = [], appels: Appel[] = [];
  const io = { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) };
  const code = await cmdRun(args, io, fauxClaude([commite('fait.txt')], appels));
  return { code, sortie: sortie.join('\n'), appels };
}
const rienDeLance = (repo: string, appels: Appel[]) => {
  expect(appels).toHaveLength(0);
  expect(etats(repo)).toHaveLength(0);
  expect(existsSync(join(dirname(repo), '.cadence-run'))).toBe(false);
};

describe('L1235 — pièce trop grosse pour Read refusée au lancement', () => {
  it('1) le vécu : index JSON de 2 Mo en --piece, refusé au lancement avec la taille, la borne et quoi passer ; rien de lancé', async () => {
    const repo = depot(), index = fichier(join(dirname(repo), 'index.json'), 2 * 1024 * 1024);
    const { code, sortie, appels } = await lancer(repo, ['Corrige', 'l\'index', '--piece', index]);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : pièce refusée : ${index} : 2,0 Mio (2097152 octets), plus que la borne de 256 Kio qu'un Read lit en entier ; `);
    expect(sortie).toContain('passer à la place un extrait (la partie utile dans un fichier à part), ou nommer le fichier dans la demande sans --piece');
    expect(sortie).toContain('rien n\'est lancé');
    rienDeLance(repo, appels);
  });

  it('1) --fond : le refus est dit au lancement, pas dans le journal du veilleur ; --relire refuse de même', async () => {
    const repo = depot(), index = fichier(join(dirname(repo), 'index.json'), 2 * 1024 * 1024);
    const fond = await lancer(repo, ['Corrige', '--piece', index, '--fond']);
    expect(fond.code).toBe(1);
    expect(fond.sortie).toContain(`pièce refusée : ${index} : 2,0 Mio`);
    rienDeLance(repo, fond.appels);
    const relire = await lancer(repo, ['--relire', 'Corrige', '--piece', index]);
    expect(relire.code).toBe(1);
    expect(relire.sortie).toContain(`pièce refusée : ${index} : 2,0 Mio`);
    expect(relire.appels).toHaveLength(0);
  });

  it('1) pièce relative au dépôt : nommée telle que donnée et résolue', async () => {
    const repo = depot();
    mkdirSync(join(repo, 'docs')); fichier(join(repo, 'docs', 'gros.md'), BORNE_OCTETS + 1);
    const { code, sortie, appels } = await lancer(repo, ['Travaille', '--piece', 'docs/gros.md']);
    expect(code).toBe(1);
    expect(sortie).toContain(`pièce refusée : docs/gros.md (${join(repo, 'docs', 'gros.md')}) : 256,0 Kio (${BORNE_OCTETS + 1} octets), plus que la borne de 256 Kio`);
    rienDeLance(repo, appels);
  });

  it('2) la borne exacte passe ; un octet de plus est refusé, et les deux tailles se distinguent dans le message', () => {
    const d = join(dirname(depot()), 'b');
    mkdirSync(d);
    const juste = fichier(join(d, 'juste.md'), BORNE_OCTETS), plus = fichier(join(d, 'plus.md'), BORNE_OCTETS + 1);
    expect(piecesALire([juste], tels)).toEqual([juste]);
    expect(() => piecesALire([plus], tels)).toThrow(`${plus} : 256,0 Kio (${BORNE_OCTETS + 1} octets), plus que la borne`);
    expect(taille(BORNE_OCTETS)).not.toBe(taille(BORNE_OCTETS + 1));
  });

  it('3) dans un dossier ou par un motif : le gros fichier est nommé sous sa pièce ; images et PDF lourds ne comptent pas', () => {
    const d = join(dirname(depot()), 'lot');
    mkdirSync(d);
    writeFileSync(join(d, 'a.md'), 'a\n');
    fichier(join(d, 'ecran.png'), 3 * 1024 * 1024); fichier(join(d, 'norme.pdf'), 3 * 1024 * 1024);
    expect(piecesALire([d], tels)).toEqual(['a.md', 'ecran.png', 'norme.pdf'].map((x) => join(d, x)));
    const gros = fichier(join(d, 'index.json'), 600 * 1024);
    expect(() => piecesALire([d], tels)).toThrow(`pièce refusée : ${d} : ${gros} : 600,0 Kio (${600 * 1024} octets), plus que la borne`);
    expect(() => piecesALire([`${d}/*.json`], tels)).toThrow(`pièce refusée : ${d}/*.json : ${gros} : 600,0 Kio`);
  });

  it('4) le total de texte est borné : trois morceaux sous la borne chacun sont refusés ensemble, avec la part de chaque pièce ; deux passent', () => {
    const d = join(dirname(depot()), 'morceaux');
    mkdirSync(d);
    const n = 200 * 1024, [a, b, c] = ['a.md', 'b.md', 'c.md'].map((x) => fichier(join(d, x), n));
    expect(piecesALire([a, b], tels)).toEqual([a, b]);
    expect(() => piecesALire([a, b, c], tels)).toThrow(`cadence run : 600,0 Kio (${3 * n} octets) de texte à lire, plus que la borne de ${BORNE_OCTETS_TOTAL / 1024} Kio `
      + `(${a} : 200,0 Kio, ${b} : 200,0 Kio, ${c} : 200,0 Kio) ; au-delà, la session compacte son contexte avant d'avoir fini les lectures obligatoires`);
    expect(() => piecesALire([d], tels)).toThrow(`600,0 Kio (${3 * n} octets) de texte à lire`); // le dossier découpé ne contourne pas la borne
  });

  it('4) un fichier vu deux fois (lui et un lien vers lui, ou la même pièce répétée) n\'est compté qu\'une fois, comme le hook le compte lu', () => {
    const d = join(dirname(depot()), 'liens');
    mkdirSync(d);
    const a = fichier(join(d, 'a.md'), 200 * 1024), b = fichier(join(d, 'b.md'), 200 * 1024), lien = join(d, 'lien.md');
    symlinkSync(a, lien);
    expect(piecesALire([a, lien, b, a], tels)).toEqual([a, lien, b]);
  });

  it('5) un document de references.run trop gros : « référence refusée », rien de lancé ; pièces et références comptent ensemble au total', async () => {
    const repo = depot(), doc = fichier(join(dirname(repo), 'charte.json'), 300 * 1024);
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [charte], docs: [${JSON.stringify(doc)}] }\n`);
    git(repo, 'add', 'cadence.yaml'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'charte');
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'charte']);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : référence refusée : ${doc} (references.run de cadence.yaml) : 300,0 Kio (${300 * 1024} octets), plus que la borne de 256 Kio`);
    expect(sortie).toContain('ou nommer le fichier dans la demande hors de references.run');
    rienDeLance(repo, appels);
    fichier(doc, 200 * 1024);
    expect(aiguiller('la charte', repo, []).pieces).toEqual([doc]);
    const piece = fichier(join(dirname(repo), 'piece.md'), 200 * 1024), autre = fichier(join(dirname(repo), 'autre.md'), 200 * 1024);
    expect(() => aiguiller('la charte', repo, [piece, autre])).toThrow(`600,0 Kio (${600 * 1024} octets) de texte à lire, plus que la borne de 512 Kio (pièces données : 400,0 Kio, ${doc} : 200,0 Kio)`);
  });

  it('6) donnée périmée : la pièce grossit après le contrôle du lanceur — executerRun la refuse avant le worktree, sans session', () => {
    const repo = depot(), p = fichier(join(dirname(repo), 'grossit.md'), 1024);
    expect(piecesALire([p], tels)).toEqual([p]); // ce que le lanceur --fond a vu
    fichier(p, BORNE_OCTETS + 1);
    const appels: Appel[] = [];
    expect(() => executerRun({ repo, demande: 'travaille', pieces: [p], exec: fauxClaude([commite('fait.txt')], appels), out: () => {} }))
      .toThrow(`pièce refusée : ${p} : 256,0 Kio (${BORNE_OCTETS + 1} octets)`);
    rienDeLance(repo, appels);
  });
});
