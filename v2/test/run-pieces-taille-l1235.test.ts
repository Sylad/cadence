// L1235 (#92 du pro) : le texte à lire en entier (pièces et références) est borné au lancement, avant le worktree et avant --fond.
// Vécu : un index JSON de 2 Mo passé en --piece était accepté, le run restait 28 min en mode complet devant le hook de lecture obligatoire.
// 1) au-delà de BORNE_OCTETS : refusé au lancement (cmdRun, avec et sans --fond, et --relire), le message dit la taille, la borne et quoi passer ;
// 2) revue L1235 défaut 1 : pas de borne par fichier — un patch de 400 Kio (lu par morceaux, offset/limit, comme le hook l'accepte) passe ;
//    la borne exacte passe, un octet de plus est refusé, et les deux tailles ne s'affichent pas pareil ;
// 3) dans un dossier ou un motif, chaque fichier compte ; images et PDF ne comptent pas ;
// 4) des morceaux chacun petits ne contournent pas la borne ; un même fichier vu deux fois (lien, pièce répétée, lien dans un dossier :
//    second avis défaut 2) ne compte qu'une fois, ET la part de chaque pièce dite au refus s'additionne au total ;
// 5) references.run : le refus nomme le mot qui a ajouté le document et ne conseille --piece que s'il y a des pièces (second avis défaut 3) ;
// 6) la doc de cadence analyse ajoutée par commandesNommees compte avant le worktree (revue défaut 2, second avis défaut 1) ; un refus tardif
//    (cadence.yaml commité autre que celui de l'arbre) ne laisse ni worktree ni branche ;
// 7) donnée périmée : un fichier qui grossit après le contrôle du lanceur est refusé par executerRun (le run --fond le refait), sans worktree.
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BORNE_OCTETS, piecesALire, taille } from '../../scripts/pieces-run.mjs';
import { aiguiller } from '../src/run/aiguillage.js';
import { cmdRun } from '../src/run/cli.js';
import { executerRun } from '../src/run/run.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
const tels = (p: string) => p;
const KIO = 1024;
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
const worktrees = (repo: string) => git(repo, 'worktree', 'list').split('\n').length;
const branchesRun = (repo: string) => git(repo, 'branch', '--list', 'cadence/run-*');
const refus = (f: () => unknown) => { try { f(); } catch (e) { return (e as Error).message; } throw new Error('pas de refus'); };
const dossier = (nom: string) => { const d = join(dirname(depot()), nom); mkdirSync(d); return d; };
const charte = (repo: string, doc: string) => `porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [charte], docs: [${JSON.stringify(doc)}] }\n`;
const commiter = (repo: string, m: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };

describe('L1235 — texte à lire borné au lancement', () => {
  it('1) le vécu : index JSON de 2 Mo en --piece, refusé au lancement avec la taille, la borne et quoi passer ; rien de lancé', async () => {
    const repo = depot(), index = fichier(join(dirname(repo), 'index.json'), 2 * KIO * KIO);
    const { code, sortie, appels } = await lancer(repo, ['Corrige', 'l\'index', '--piece', index]);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : 2,0 Mio (2097152 octets) de texte à lire en entier, plus que la borne de 512 Kio (${index} : 2,0 Mio) ; `);
    expect(sortie).toContain('pour une pièce : passer un extrait (la partie utile dans un fichier à part), ou nommer le fichier dans la demande sans --piece');
    expect(sortie).not.toContain('references.run');
    expect(sortie).toContain('rien n\'est lancé');
    rienDeLance(repo, appels);
  });

  it('1) --fond : le refus est dit au lancement, pas dans le journal du veilleur ; --relire refuse de même', async () => {
    const repo = depot(), index = fichier(join(dirname(repo), 'index.json'), 2 * KIO * KIO);
    const fond = await lancer(repo, ['Corrige', '--piece', index, '--fond']);
    expect(fond.code).toBe(1);
    expect(fond.sortie).toContain(`plus que la borne de 512 Kio (${index} : 2,0 Mio)`);
    rienDeLance(repo, fond.appels);
    const relire = await lancer(repo, ['--relire', 'Corrige', '--piece', index]);
    expect(relire.code).toBe(1);
    expect(relire.sortie).toContain(`plus que la borne de 512 Kio (${index} : 2,0 Mio)`);
    expect(relire.appels).toHaveLength(0);
  });

  it('2) revue défaut 1 : le patch de 409 360 octets que joint le moteur (lu par morceaux) est accepté, au lancement aussi ; pas de borne par fichier', async () => {
    const repo = depot(), patch = fichier(join(dirname(repo), 'maritime-atlas-B26.6.patch'), 409360);
    expect(piecesALire([patch], tels)).toEqual([patch]);
    const revue = fichier(join(dirname(repo), 'revue.md'), 8 * KIO);
    const { code, sortie } = await lancer(repo, ['Corrige', '--piece', patch, '--piece', revue]);
    expect(sortie).not.toContain('de texte à lire en entier');
    expect(code).toBe(0);
  });

  it('2) la borne exacte passe ; un octet de plus est refusé, et les deux tailles se distinguent dans le message', () => {
    const d = dossier('b');
    const juste = fichier(join(d, 'juste.md'), BORNE_OCTETS), plus = fichier(join(d, 'plus.md'), BORNE_OCTETS + 1);
    expect(BORNE_OCTETS).toBe(512 * KIO);
    expect(piecesALire([juste], tels)).toEqual([juste]);
    expect(refus(() => piecesALire([plus], tels))).toContain(`512,0 Kio (${BORNE_OCTETS + 1} octets) de texte à lire en entier, plus que la borne de 512 Kio (${plus} : 512,0 Kio)`);
    expect(taille(BORNE_OCTETS)).not.toBe(taille(BORNE_OCTETS + 1));
  });

  it('3) dans un dossier ou par un motif : chaque fichier compte ; images et PDF lourds ne comptent pas', () => {
    const d = dossier('lot');
    writeFileSync(join(d, 'a.md'), 'a\n');
    fichier(join(d, 'ecran.png'), 3 * KIO * KIO); fichier(join(d, 'norme.pdf'), 3 * KIO * KIO);
    expect(piecesALire([d], tels)).toEqual(['a.md', 'ecran.png', 'norme.pdf'].map((x) => join(d, x)));
    fichier(join(d, 'index.json'), 600 * KIO);
    expect(refus(() => piecesALire([d], tels))).toContain(`600,0 Kio (${600 * KIO + 2} octets) de texte à lire en entier, plus que la borne de 512 Kio (${d} : 600,0 Kio)`);
    expect(refus(() => piecesALire([`${d}/*.json`], tels))).toContain(`(${d}/*.json : 600,0 Kio)`);
  });

  it('4) des morceaux sous la borne chacun sont refusés ensemble, avec la part de chaque pièce ; deux passent', () => {
    const d = dossier('morceaux');
    const n = 200 * KIO, [a, b, c] = ['a.md', 'b.md', 'c.md'].map((x) => fichier(join(d, x), n));
    expect(piecesALire([a, b], tels)).toEqual([a, b]);
    expect(refus(() => piecesALire([a, b, c], tels))).toContain(`cadence run : 600,0 Kio (${3 * n} octets) de texte à lire en entier, plus que la borne de 512 Kio `
      + `(${a} : 200,0 Kio, ${b} : 200,0 Kio, ${c} : 200,0 Kio) ; au-delà, la session compacte son contexte avant d'avoir fini les lectures obligatoires`);
    expect(refus(() => piecesALire([d], tels))).toContain(`600,0 Kio (${3 * n} octets) de texte à lire`); // le dossier découpé ne contourne pas la borne
  });

  it('4) un fichier vu deux fois (lui et un lien vers lui, ou la même pièce répétée) n\'est compté qu\'une fois, comme le hook le compte lu', () => {
    const d = dossier('liens');
    const a = fichier(join(d, 'a.md'), 200 * KIO), b = fichier(join(d, 'b.md'), 200 * KIO), lien = join(d, 'lien.md');
    symlinkSync(a, lien);
    expect(piecesALire([a, lien, b, a], tels)).toEqual([a, lien, b]); // 400 Kio, pas 800
  });

  it('4) second avis défaut 2 : trois versions et un lien latest.md — la part du dossier est le total (600 Kio), pas 800 ; les parts s\'additionnent au total', () => {
    const d = dossier('docs');
    [1, 2, 3].forEach((i) => fichier(join(d, `v${i}.md`), 200 * KIO));
    symlinkSync('v3.md', join(d, 'latest.md'));
    expect(refus(() => piecesALire([d], tels))).toContain(`600,0 Kio (${600 * KIO} octets) de texte à lire en entier, plus que la borne de 512 Kio (${d} : 600,0 Kio)`);
    // deux pièces qui se recouvrent : le fichier commun compte dans la première, la seconde ne garde que ce qu'elle ajoute
    const e = dossier('recouvre'), x = fichier(join(e, 'x.md'), 300 * KIO), y = fichier(join(e, 'y.md'), 300 * KIO);
    expect(refus(() => piecesALire([x, e], tels))).toContain(`600,0 Kio (${600 * KIO} octets) de texte à lire en entier, plus que la borne de 512 Kio (${x} : 300,0 Kio, ${e} : 300,0 Kio)`);
    expect(y).toBeTruthy();
  });

  it('5) references.run seul : le refus nomme le mot et ne conseille pas --piece ; avec des pièces, les deux conseils ; 300 Kio de référence passent', async () => {
    const repo = depot(), doc = fichier(join(dirname(repo), 'charte.json'), 600 * KIO);
    writeFileSync(join(repo, 'cadence.yaml'), charte(repo, doc)); commiter(repo, 'charte');
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'charte']);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : 600,0 Kio (${600 * KIO} octets) de texte à lire en entier, plus que la borne de 512 Kio (${doc} : 600,0 Kio (references.run, mot « charte »))`);
    expect(sortie).toContain('pour un document de references.run : le retirer de la clé (cadence.yaml) ou ne pas citer son mot (« charte ») dans la demande ; rien n\'est lancé');
    expect(sortie).not.toContain('--piece'); // second avis défaut 3 : sans pièce, le conseil des pièces serait faux
    rienDeLance(repo, appels);
    // nommer le fichier dans la demande ne l'ajoute pas : c'est le mot qui l'ajoute, le message le dit
    expect(refus(() => aiguiller(`la charte ${doc}`, repo, []))).toContain('ne pas citer son mot (« charte »)');
    fichier(doc, 300 * KIO);
    expect(aiguiller('la charte', repo, []).pieces).toEqual([doc]);
    const piece = fichier(join(dirname(repo), 'piece.md'), 300 * KIO);
    const m = refus(() => aiguiller('la charte', repo, [piece]));
    expect(m).toContain(`600,0 Kio (${600 * KIO} octets) de texte à lire en entier, plus que la borne de 512 Kio (pièces données : 300,0 Kio, ${doc} : 300,0 Kio (references.run, mot « charte »))`);
    expect(m).toContain('pour une pièce : passer un extrait');
    expect(m).toContain('pour un document de references.run');
  });

  it('5) un document dans deux règles : l\'ordre des règles est gardé, le refus dit le mot de la première qui l\'ajoute', () => {
    const repo = depot(), d = dirname(repo);
    const [a, doc, b] = ['a.md', 'commun.md', 'b.md'].map((x) => fichier(join(d, x), 100 * KIO));
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [charte], docs: [${JSON.stringify(a)}, ${JSON.stringify(doc)}] }\n`
      + `    - { mots: [norme], docs: [${JSON.stringify(doc)}, ${JSON.stringify(b)}] }\n`);
    expect(aiguiller('la norme et la charte', repo, []).pieces).toEqual([a, doc, b]);
    fichier(doc, 400 * KIO);
    expect(refus(() => aiguiller('la norme et la charte', repo, []))).toContain(`(${a} : 100,0 Kio (references.run, mot « charte »), ${doc} : 400,0 Kio (references.run, mot « charte »), `
      + `${b} : 100,0 Kio (references.run, mot « norme »))`);
    expect(aiguiller('la norme', repo, []).pieces).toEqual([doc, b]); // seule « norme » : doc et b (500 Kio) passent
  });

  it('6) revue défaut 2 / second avis défaut 1 : pièces sous la borne + doc de cadence analyse au-delà : refusé avant le worktree, aucune branche', () => {
    const repo = depot(), p = fichier(join(dirname(repo), 'pieces.md'), BORNE_OCTETS - 20000);
    expect(piecesALire([p], tels)).toEqual([p]); // seules, les pièces passent
    const appels: Appel[] = [];
    const m = refus(() => executerRun({ repo, demande: 'lance cadence analyse', pieces: [p], exec: fauxClaude([commite('fait.txt')], appels), out: () => {} }));
    expect(m).toContain('de texte à lire en entier, plus que la borne de 512 Kio (pièces données : ');
    expect(worktrees(repo)).toBe(1);
    expect(branchesRun(repo)).toBe('');
    rienDeLance(repo, appels);
    // sans « cadence analyse », la même pièce lance le run
    expect(executerRun({ repo, demande: 'travaille', pieces: [p], exec: fauxClaude([commite('fait.txt')]), out: () => {} }).etat).toBe('integre');
  });

  it('6) --fond : la doc de cadence analyse compte au lancement, le refus est dit avant de se détacher (code 1), rien de lancé', async () => {
    const repo = depot(), p = fichier(join(dirname(repo), 'pieces.md'), BORNE_OCTETS - 20000);
    const { code, sortie, appels } = await lancer(repo, ['Lance', 'cadence', 'analyse', '--piece', p, '--fond']);
    expect(code).toBe(1);
    expect(sortie).toContain('de texte à lire en entier, plus que la borne de 512 Kio (pièces données : ');
    rienDeLance(repo, appels);
  });

  it('6) refus tardif (cadence.yaml commité autre que celui de l\'arbre) : ni worktree ni branche ne restent', () => {
    const repo = depot(), doc = fichier(join(dirname(repo), 'charte.json'), 600 * KIO);
    writeFileSync(join(repo, 'cadence.yaml'), charte(repo, doc)); commiter(repo, 'charte');
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\n'); // l'arbre n'a plus la référence, le commit l'a
    const appels: Appel[] = [];
    const m = refus(() => executerRun({ repo, demande: 'applique la charte', exec: fauxClaude([commite('fait.txt')], appels), out: () => {} }));
    expect(m).toContain('(references.run, mot « charte »)');
    expect(worktrees(repo)).toBe(1);
    expect(branchesRun(repo)).toBe('');
    expect(appels).toHaveLength(0);
  });

  it('7) donnée périmée : la pièce grossit après le contrôle du lanceur — executerRun la refuse avant le worktree, sans session', () => {
    const repo = depot(), p = fichier(join(dirname(repo), 'grossit.md'), 1024);
    expect(piecesALire([p], tels)).toEqual([p]); // ce que le lanceur --fond a vu
    fichier(p, BORNE_OCTETS + 1);
    const appels: Appel[] = [];
    expect(refus(() => executerRun({ repo, demande: 'travaille', pieces: [p], exec: fauxClaude([commite('fait.txt')], appels), out: () => {} })))
      .toContain(`512,0 Kio (${BORNE_OCTETS + 1} octets) de texte à lire en entier`);
    expect(worktrees(repo)).toBe(1);
    rienDeLance(repo, appels);
  });
});
