// L1235 (#92 du pro) : le texte à lire en entier (pièces et références) est borné au lancement, avant le worktree et avant --fond.
// Vécu : un index JSON de 2 Mo passé en --piece était accepté, le run restait 28 min en mode complet devant le hook de lecture obligatoire.
// 1) au-delà de BORNE_OCTETS : refusé au lancement (cmdRun, avec et sans --fond, et --relire), le message dit la taille, la borne et quoi passer ;
// 2) revue r1 défaut 1 : pas de borne par fichier — un patch de 400 Kio (lu par morceaux, offset/limit, comme le hook l'accepte) passe ;
//    revue r2 défaut 1 : la borne est de 1 Mio — les patchs de 746,6 et 610,3 Kio que le moteur a joints (corrections conformes le 11-12) passent ;
//    la borne exacte passe, un octet de plus est refusé, et les deux tailles ne s'affichent pas pareil ;
// 3) dans un dossier ou un motif, chaque fichier compte ; images et PDF ne comptent pas ;
// 4) des morceaux chacun petits ne contournent pas la borne ; un même fichier vu deux fois (lien, pièce répétée, lien dans un dossier :
//    second avis défaut 2) ne compte qu'une fois, ET la part de chaque pièce dite au refus s'additionne au total ;
// 5) references.run : le refus nomme le mot qui a ajouté le document et ne conseille --piece que s'il y a des pièces (second avis défaut 3) ;
// 6) la doc de cadence analyse ajoutée par commandesNommees compte avant le worktree (revue défaut 2, second avis défaut 1) ; un refus tardif
//    (cadence.yaml commité autre que celui de l'arbre) ne laisse ni worktree ni branche ;
// 8) revue r2, second avis 1 : une référence du dépôt donnée aussi en --piece compte deux fois au lancement comme dans le worktree (deux chemins
//    à lire : la pièce de l'arbre principal, la copie du worktree) — plus de refus tardif après --fond ; hors du dépôt, c'est un seul fichier ;
// 9) revue r2, second avis 2 : la doc de cadence analyse est dite à part (« jointe d'office »), jamais « pièces données » ni --piece sans pièce ;
// 10) revue r2, second avis 3 : le conseil d'un refus de --relire ne promet pas Grep ni jq au relecteur, qui n'a que Read sur ses pièces ;
// 7) donnée périmée : un fichier qui grossit après le contrôle du lanceur est refusé par executerRun (le run --fond le refait), sans worktree.
import { cpSync, existsSync, linkSync, mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOC_ANALYSE } from '../../scripts/commandes-du-brief.mjs';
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
const VECU = 'vécu au-delà : un index de 2 Mo, run resté 28 min sur ses lectures obligatoires';
const DOC = `${DOC_ANALYSE} : ${(statSync(DOC_ANALYSE).size / KIO).toFixed(1).replace('.', ',')} Kio (documentation de cadence analyse, jointe d'office)`;
const commiter = (repo: string, m: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };

describe('L1235 — texte à lire borné au lancement', () => {
  it('1) le vécu : index JSON de 2 Mo en --piece, refusé au lancement avec la taille, la borne et quoi passer ; rien de lancé', async () => {
    const repo = depot(), index = fichier(join(dirname(repo), 'index.json'), 2 * KIO * KIO);
    const { code, sortie, appels } = await lancer(repo, ['Corrige', 'l\'index', '--piece', index]);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : 2,0 Mio (2097152 octets) de texte à lire en entier, plus que la borne de 1 Mio (${index} : 2,0 Mio) ; ${VECU} ; `);
    expect(sortie).toContain('pour une pièce : passer un extrait (la partie utile dans un fichier à part), ou, s\'il est commité dans le dépôt, le nommer dans la demande sans --piece '
      + '(la session l\'a dans son worktree et y cherchera ce qu\'il lui faut, Grep, jq) ; rien n\'est lancé');
    expect(sortie).not.toContain('references.run');
    expect(sortie).not.toContain('relecteur');
    rienDeLance(repo, appels);
  });

  it('1) --fond : le refus est dit au lancement, pas dans le journal du veilleur ; --relire refuse de même', async () => {
    const repo = depot(), index = fichier(join(dirname(repo), 'index.json'), 2 * KIO * KIO);
    const fond = await lancer(repo, ['Corrige', '--piece', index, '--fond']);
    expect(fond.code).toBe(1);
    expect(fond.sortie).toContain(`plus que la borne de 1 Mio (${index} : 2,0 Mio)`);
    rienDeLance(repo, fond.appels);
    const relire = await lancer(repo, ['--relire', 'Corrige', '--piece', index]);
    expect(relire.code).toBe(1);
    expect(relire.sortie).toContain(`plus que la borne de 1 Mio (${index} : 2,0 Mio)`);
    expect(relire.appels).toHaveLength(0);
  });

  it('10) revue r2, second avis 3 : après un refus de --relire, le conseil ne promet ni Grep ni jq — le relecteur ne lit que ses pièces', async () => {
    const repo = depot(), index = fichier(join(dirname(repo), 'index.json'), 2 * KIO * KIO);
    const { sortie } = await lancer(repo, ['--relire', 'Corrige', '--piece', index]);
    expect(sortie).toContain('pour une pièce : passer un extrait (la partie utile dans un fichier à part) ; le relecteur ne lit que ses pièces : '
      + 'un fichier nommé dans la demande sans --piece ne lui est pas lisible ; rien n\'est lancé');
    expect(sortie).not.toContain('Grep');
    expect(sortie).not.toContain('worktree');
    // sous la borne, --relire lance bien le relecteur avec la pièce
    fichier(index, 600 * KIO);
    expect((await lancer(repo, ['--relire', 'Corrige', '--piece', index])).sortie).not.toContain('de texte à lire en entier');
  });

  it('2) revue r1 défaut 1 : le patch de 409 360 octets que joint le moteur (lu par morceaux) est accepté, au lancement aussi ; pas de borne par fichier', async () => {
    const repo = depot(), patch = fichier(join(dirname(repo), 'maritime-atlas-B26.6.patch'), 409360);
    expect(piecesALire([patch], tels)).toEqual([patch]);
    const revue = fichier(join(dirname(repo), 'revue.md'), 8 * KIO);
    const { code, sortie } = await lancer(repo, ['Corrige', '--piece', patch, '--piece', revue]);
    expect(sortie).not.toContain('de texte à lire en entier');
    expect(code).toBe(0);
  });

  it('2) revue r2 défaut 1 : les patchs de 764 512 et 624 950 octets (746,6 et 610,3 Kio, corrections conformes le 11-12) sont acceptés, avec la revue', async () => {
    const repo = depot(), revue = fichier(join(dirname(repo), 'revue.md'), 8 * KIO);
    for (const [nom, n] of [['gros.patch', 764512], ['moyen.patch', 624950]] as const) {
      const patch = fichier(join(dirname(repo), nom), n);
      expect(piecesALire([patch], tels)).toEqual([patch]);
      expect(piecesALire([patch, revue], tels)).toEqual([patch, revue]);
    }
    const { code, sortie } = await lancer(repo, ['Corrige', '--piece', join(dirname(repo), 'gros.patch'), '--piece', revue]);
    expect(sortie).not.toContain('de texte à lire en entier');
    expect(code).toBe(0);
  });

  it('2) la borne exacte passe ; un octet de plus est refusé, et les deux tailles se distinguent dans le message', () => {
    const d = dossier('b');
    const juste = fichier(join(d, 'juste.md'), BORNE_OCTETS), plus = fichier(join(d, 'plus.md'), BORNE_OCTETS + 1);
    expect(BORNE_OCTETS).toBe(1024 * KIO);
    expect(piecesALire([juste], tels)).toEqual([juste]);
    expect(refus(() => piecesALire([plus], tels))).toContain(`1,0 Mio (${BORNE_OCTETS + 1} octets) de texte à lire en entier, plus que la borne de 1 Mio (${plus} : 1,0 Mio)`);
    expect(taille(BORNE_OCTETS)).not.toBe(taille(BORNE_OCTETS + 1));
  });

  it('3) dans un dossier ou par un motif : chaque fichier compte ; images et PDF lourds ne comptent pas', () => {
    const d = dossier('lot');
    writeFileSync(join(d, 'a.md'), 'a\n');
    fichier(join(d, 'ecran.png'), 3 * KIO * KIO); fichier(join(d, 'norme.pdf'), 3 * KIO * KIO);
    expect(piecesALire([d], tels)).toEqual(['a.md', 'ecran.png', 'norme.pdf'].map((x) => join(d, x)));
    fichier(join(d, 'index.json'), 1200 * KIO);
    expect(refus(() => piecesALire([d], tels))).toContain(`1,2 Mio (${1200 * KIO + 2} octets) de texte à lire en entier, plus que la borne de 1 Mio (${d} : 1,2 Mio)`);
    expect(refus(() => piecesALire([`${d}/*.json`], tels))).toContain(`(${d}/*.json : 1,2 Mio)`);
  });

  it('4) des morceaux sous la borne chacun sont refusés ensemble, avec la part de chaque pièce ; deux passent', () => {
    const d = dossier('morceaux');
    const n = 400 * KIO, [a, b, c] = ['a.md', 'b.md', 'c.md'].map((x) => fichier(join(d, x), n));
    expect(piecesALire([a, b], tels)).toEqual([a, b]);
    expect(refus(() => piecesALire([a, b, c], tels))).toContain(`cadence run : 1,2 Mio (${3 * n} octets) de texte à lire en entier, plus que la borne de 1 Mio `
      + `(${a} : 400,0 Kio, ${b} : 400,0 Kio, ${c} : 400,0 Kio) ; ${VECU} ; pour une pièce`);
    expect(refus(() => piecesALire([d], tels))).toContain(`1,2 Mio (${3 * n} octets) de texte à lire`); // le dossier découpé ne contourne pas la borne
  });

  it('4) un fichier vu deux fois (lui et un lien vers lui, ou la même pièce répétée) n\'est compté qu\'une fois, comme le hook le compte lu', () => {
    const d = dossier('liens');
    const a = fichier(join(d, 'a.md'), 400 * KIO), b = fichier(join(d, 'b.md'), 400 * KIO), lien = join(d, 'lien.md');
    symlinkSync(a, lien);
    expect(piecesALire([a, lien, b, a], tels)).toEqual([a, lien, b]); // 800 Kio, pas 1600
    // un lien dur est un autre fichier pour le hook (deux chemins réels à lire) : il compte
    const dur = join(d, 'dur.md'); linkSync(a, dur);
    expect(refus(() => piecesALire([a, b, dur], tels))).toContain(`(${a} : 400,0 Kio, ${b} : 400,0 Kio, ${dur} : 400,0 Kio)`);
  });

  it('4) second avis r1 : trois versions et un lien latest.md — la part du dossier est le total (1,2 Mio), pas 1,6 ; les parts s\'additionnent au total', () => {
    const d = dossier('docs');
    [1, 2, 3].forEach((i) => fichier(join(d, `v${i}.md`), 400 * KIO));
    symlinkSync('v3.md', join(d, 'latest.md'));
    expect(refus(() => piecesALire([d], tels))).toContain(`1,2 Mio (${1200 * KIO} octets) de texte à lire en entier, plus que la borne de 1 Mio (${d} : 1,2 Mio)`);
    // deux pièces qui se recouvrent : le fichier commun compte dans la première, la seconde ne garde que ce qu'elle ajoute
    const e = dossier('recouvre'), x = fichier(join(e, 'x.md'), 600 * KIO), y = fichier(join(e, 'y.md'), 600 * KIO);
    expect(refus(() => piecesALire([x, e], tels))).toContain(`1,2 Mio (${1200 * KIO} octets) de texte à lire en entier, plus que la borne de 1 Mio (${x} : 600,0 Kio, ${e} : 600,0 Kio)`);
    expect(y).toBeTruthy();
  });

  it('5) references.run seul : le refus nomme le mot et ne conseille pas --piece ; avec des pièces, les deux conseils ; 600 Kio de référence passent', async () => {
    const repo = depot(), doc = fichier(join(dirname(repo), 'charte.json'), 1200 * KIO);
    writeFileSync(join(repo, 'cadence.yaml'), charte(repo, doc)); commiter(repo, 'charte');
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'charte']);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : 1,2 Mio (${1200 * KIO} octets) de texte à lire en entier, plus que la borne de 1 Mio (${doc} : 1,2 Mio (references.run, mot « charte »))`);
    expect(sortie).toContain('pour un document de references.run : le retirer de la clé (cadence.yaml) ou ne pas citer son mot (« charte ») dans la demande ; rien n\'est lancé');
    expect(sortie).not.toContain('--piece'); // second avis r1 : sans pièce, le conseil des pièces serait faux
    rienDeLance(repo, appels);
    // nommer le fichier dans la demande ne l'ajoute pas : c'est le mot qui l'ajoute, le message le dit
    expect(refus(() => aiguiller(`la charte ${doc}`, repo, []))).toContain('ne pas citer son mot (« charte »)');
    fichier(doc, 600 * KIO);
    expect(aiguiller('la charte', repo, []).pieces).toEqual([doc]);
    const piece = fichier(join(dirname(repo), 'piece.md'), 600 * KIO);
    const m = refus(() => aiguiller('la charte', repo, [piece]));
    expect(m).toContain(`1,2 Mio (${1200 * KIO} octets) de texte à lire en entier, plus que la borne de 1 Mio (pièces données : 600,0 Kio, ${doc} : 600,0 Kio (references.run, mot « charte »))`);
    expect(m).toContain('pour une pièce : passer un extrait');
    expect(m).toContain('pour un document de references.run');
  });

  it('5) un document dans deux règles : l\'ordre des règles est gardé, le refus dit le mot de la première qui l\'ajoute', () => {
    const repo = depot(), d = dirname(repo);
    const [a, doc, b] = ['a.md', 'commun.md', 'b.md'].map((x) => fichier(join(d, x), 200 * KIO));
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [charte], docs: [${JSON.stringify(a)}, ${JSON.stringify(doc)}] }\n`
      + `    - { mots: [norme], docs: [${JSON.stringify(doc)}, ${JSON.stringify(b)}] }\n`);
    expect(aiguiller('la norme et la charte', repo, []).pieces).toEqual([a, doc, b]);
    fichier(doc, 800 * KIO);
    expect(refus(() => aiguiller('la norme et la charte', repo, []))).toContain(`(${a} : 200,0 Kio (references.run, mot « charte »), ${doc} : 800,0 Kio (references.run, mot « charte »), `
      + `${b} : 200,0 Kio (references.run, mot « norme »))`);
    expect(aiguiller('la norme', repo, []).pieces).toEqual([doc, b]); // seule « norme » : doc et b (1000 Kio) passent
  });

  it('6) revue r1 : pièces sous la borne + doc de cadence analyse au-delà : refusé avant le worktree, aucune branche ; la doc est dite à part des pièces', () => {
    const repo = depot(), p = fichier(join(dirname(repo), 'pieces.md'), BORNE_OCTETS - 20000);
    expect(piecesALire([p], tels)).toEqual([p]); // seules, les pièces passent
    const appels: Appel[] = [];
    const m = refus(() => executerRun({ repo, demande: 'lance cadence analyse', pieces: [p], exec: fauxClaude([commite('fait.txt')], appels), out: () => {} }));
    expect(m).toContain(`de texte à lire en entier, plus que la borne de 1 Mio (pièces données : ${taille(BORNE_OCTETS - 20000).replace(/ \(.*/, '')}, ${DOC}) ; `);
    expect(m).toContain('pour une pièce : passer un extrait');
    expect(m).toContain('pour la documentation de cadence analyse (jointe parce que la demande ou le lot cite la commande) : alléger le reste, ou ne pas citer « cadence analyse »');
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
    expect(sortie).toContain(`de texte à lire en entier, plus que la borne de 1 Mio (pièces données : 1004,5 Kio, ${DOC}) ; `);
    rienDeLance(repo, appels);
  });

  it('9) revue r2, second avis 2 : cadence analyse sans pièce + référence volumineuse — la doc est « jointe d\'office », pas « pièces données », et aucun conseil --piece', async () => {
    const repo = depot(), doc = fichier(join(dirname(repo), 'charte.json'), BORNE_OCTETS - 20000);
    writeFileSync(join(repo, 'cadence.yaml'), charte(repo, doc)); commiter(repo, 'charte');
    expect(aiguiller('applique la charte', repo, [], false, {}).pieces).toEqual([doc]); // sans la commande citée, la référence seule passe
    const { code, sortie, appels } = await lancer(repo, ['Lance', 'cadence', 'analyse', 'sur', 'la', 'charte']);
    expect(code).toBe(1);
    expect(sortie).toContain(`plus que la borne de 1 Mio (${DOC}, ${doc} : ${taille(BORNE_OCTETS - 20000).replace(/ \(.*/, '')} (references.run, mot « charte »)) ; ${VECU} ; `
      + 'pour la documentation de cadence analyse (jointe parce que la demande ou le lot cite la commande) : alléger le reste, ou ne pas citer « cadence analyse », ou en donner la commande exacte (par exemple `cadence analyse --init`), qui ne la joint pas ; '
      + 'pour un document de references.run : le retirer de la clé (cadence.yaml) ou ne pas citer son mot (« charte ») dans la demande ; rien n\'est lancé');
    expect(sortie).not.toContain('pièces données');
    expect(sortie).not.toContain('--piece');
    rienDeLance(repo, appels);
    // les parts s'additionnent au total
    expect(sortie).toContain(`cadence run : ${taille(BORNE_OCTETS - 20000 + statSync(DOC_ANALYSE).size)} de texte`);
  });

  it('9) la doc de cadence analyse : jointe après les pièces par un run (lancement comme worktree), pas hors d\'un run ; donnée en --piece, elle reste une pièce donnée', () => {
    const repo = depot(), p = fichier(join(dirname(repo), 'p.md'), 100);
    const run = aiguiller('lance cadence analyse', repo, [p], false, {});
    expect(run.pieces).toEqual([p, DOC_ANALYSE]);
    expect(run.raison).toBe(`pièces données : ${p} ; documentation de cadence analyse jointe : ${DOC_ANALYSE}`); // la raison non plus ne la dit pas « donnée »
    expect(aiguiller('lance cadence analyse', repo, [], false, {})).toMatchObject({ mode: 'complet', pieces: [DOC_ANALYSE], raison: `documentation de cadence analyse jointe : ${DOC_ANALYSE}` });
    expect(aiguiller('lance cadence analyse', repo, [p]).pieces).toEqual([p]);
    expect(aiguiller('travaille', repo, [p], false, {}).pieces).toEqual([p]);
    expect(aiguiller('lance cadence analyse', repo, [DOC_ANALYSE, p], false, {}).pieces).toEqual([DOC_ANALYSE, p]); // pas deux fois
    const gros = fichier(join(dirname(repo), 'gros.md'), BORNE_OCTETS);
    const m = refus(() => aiguiller('lance cadence analyse', repo, [DOC_ANALYSE, gros], false, {}));
    expect(m).toContain(`(pièces données : ${taille(BORNE_OCTETS + statSync(DOC_ANALYSE).size).replace(/ \(.*/, '')}) ; `);
    expect(m).not.toContain('jointe');
    // la borne du nombre de fichiers dit aussi la doc à part
    const d = dossier('cinquante'), l = Array.from({ length: 50 }, (_, i) => fichier(join(d, `f${i}.md`), 10));
    expect(aiguiller('travaille', repo, l, false, {}).pieces).toHaveLength(50);
    expect(refus(() => aiguiller('lance cadence analyse', repo, l, false, {}))).toContain(`pièces données : 50, ${DOC_ANALYSE} : 1 (documentation de cadence analyse, jointe d'office)`);
  });

  it('8) revue r2, second avis 1 (scénario de la revue) : une référence du dépôt donnée aussi en --piece — même compte dans l\'arbre principal et dans le worktree', () => {
    const d = dossier('parite'), source = join(d, 'source'), worktree = join(d, 'worktree');
    mkdirSync(source);
    writeFileSync(join(source, 'cadence.yaml'), 'porte:\n  test: "true"\nreferences:\n  run:\n    - { mots: [charte], docs: [charte.md] }\n');
    const piece = fichier(join(source, 'charte.md'), 600 * KIO);
    cpSync(source, worktree, { recursive: true });
    const total = `cadence run : 1,2 Mio (${1200 * KIO} octets) de texte à lire en entier, plus que la borne de 1 Mio (pièces données : 600,0 Kio, charte.md : 600,0 Kio (references.run, mot « charte »`;
    const lancement = refus(() => aiguiller('charte', source, [piece], false, {})), tardif = refus(() => aiguiller('charte', worktree, [piece], false, {}));
    expect(lancement).toContain(`${total} ; la session le lit dans son worktree, en plus de la pièce donnée))`); // le refus dit pourquoi le même fichier compte deux fois
    expect(tardif).toContain(`${total}))`);
    // sous la borne à deux : accepté aux deux endroits, et la session lit bien les deux chemins
    fichier(piece, 500 * KIO); fichier(join(worktree, 'charte.md'), 500 * KIO);
    expect(aiguiller('charte', source, [piece], false, {}).pieces).toEqual([piece, 'charte.md']);
    expect(aiguiller('charte', worktree, [piece], false, {}).pieces).toEqual([piece, 'charte.md']);
    // la référence seule (sans la pièce) ne compte qu'une fois
    fichier(piece, 600 * KIO);
    expect(aiguiller('charte', source, [], false, {}).pieces).toEqual(['charte.md']);
  });

  it('8) revue r2, second avis 1 : --piece docs/norme.md + mot de references.run sur le même fichier — refusé au lancement (code 1 avec --fond), ni worktree ni branche', async () => {
    const repo = depot();
    mkdirSync(join(repo, 'docs'));
    const norme = fichier(join(repo, 'docs', 'norme.md'), 600 * KIO);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [norme], docs: [docs/norme.md] }\n'); commiter(repo, 'norme');
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'norme', '--piece', 'docs/norme.md', '--fond']);
    expect(code).toBe(1);
    expect(sortie).toContain(`cadence run : 1,2 Mio (${1200 * KIO} octets) de texte à lire en entier`);
    expect(sortie).toContain('docs/norme.md : 600,0 Kio (references.run, mot « norme » ; la session le lit dans son worktree, en plus de la pièce donnée)');
    rienDeLance(repo, appels);
    const vus: Appel[] = [];
    expect(refus(() => executerRun({ repo, demande: 'applique la norme', pieces: [norme], exec: fauxClaude([commite('fait.txt')], vus), out: () => {} }))).toContain(`1,2 Mio (${1200 * KIO} octets)`);
    expect(worktrees(repo)).toBe(1);
    expect(branchesRun(repo)).toBe('');
    expect(vus).toHaveLength(0);
    // la pièce seule, ou la référence seule, lance le run
    expect(executerRun({ repo, demande: 'travaille', pieces: [norme], exec: fauxClaude([commite('fait.txt')]), out: () => {} }).etat).toBe('integre');
  });

  it('8) une référence hors du dépôt (base de connaissance) donnée aussi en --piece est le même fichier, lu une fois : comptée une fois', () => {
    const repo = depot(), doc = fichier(join(dirname(repo), 'charte.md'), 600 * KIO);
    writeFileSync(join(repo, 'cadence.yaml'), charte(repo, doc));
    expect(aiguiller('la charte', repo, [doc], false, {}).pieces).toEqual([doc]);
    const lien = join(dirname(repo), 'lien.md'); symlinkSync(doc, lien);
    expect(aiguiller('la charte', repo, [lien], false, {}).pieces).toEqual([lien, doc]); // deux chemins, un seul fichier réel : 600 Kio
  });

  it('6) refus tardif (cadence.yaml commité autre que celui de l\'arbre) : ni worktree ni branche ne restent', () => {
    const repo = depot(), doc = fichier(join(dirname(repo), 'charte.json'), 1200 * KIO);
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
      .toContain(`1,0 Mio (${BORNE_OCTETS + 1} octets) de texte à lire en entier`);
    expect(worktrees(repo)).toBe(1);
    rienDeLance(repo, appels);
  });
});
