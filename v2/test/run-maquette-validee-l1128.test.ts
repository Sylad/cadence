// L1128, L1150 : la maquette validée d'un lot vaut pour ses runs suivants tant que les fichiers d'écran du lot n'ont pas changé. Avant, chaque passe de
// correction d'un lot `screen: page` finissait en attente, « maquette non soumise (L875) », alors que l'humain l'avait validée au premier run. Les états
// lus sont ceux que cadence run écrit lui-même : chaque cas joue un premier run entier (maquette, question, réponse, code), puis la passe suivante.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { noterCode } from '../../scripts/maquette-validee.mjs';
import { clore } from '../src/run/clore.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { depot, fauxClaude, git, io } from './run-outils.js';

type Action = (cwd: string) => void;
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const commit = (cwd: string, m: string) => { git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };
const ecrire = (cwd: string, fichiers: Record<string, string>) => {
  for (const [f, texte] of Object.entries(fichiers)) { mkdirSync(dirname(join(cwd, f)), { recursive: true }); writeFileSync(join(cwd, f), texte); }
};
const code = (fichiers: Record<string, string>): Action => (cwd) => { ecrire(cwd, fichiers); commit(cwd, 'feat(L1): écran'); };
const maquette: Action = (cwd) => {
  ecrire(`${cwd}.maquette`, { 'index.html': 'x', 'maquette-1440.png': 'x', 'maquette-390.png': 'x' });
  writeFileSync(`${cwd}.question.md`, 'Maquette prête, valides-tu ?');
};
const lotPage = (id: string, plus = '') => `  - id: ${id}\n    title: Écran ${id}\n    status: todo\n    visible: true\n    screen: page\n${plus}`;
const TACHE = '    tasks:\n      - id: t1\n        title: Autre page\n        status: todo\n        visible: true\n        screen: page\n      - id: t2\n        title: Données de l écran\n        status: todo\n';
function projet(porte?: string): string {
  const repo = depot(porte);
  ecrire(repo, { '.cadence/raf.yaml': `version: 1\nproject: x\nprefix: L\nlots:\n${lotPage('L1', TACHE)}${lotPage('L2')}`, 'commun.css': 'a{}\n', 'serveur.ts': '1\n' });
  commit(repo, 'plan');
  return repo;
}
function passe(repo: string, actions: Action[], o: { lot?: string; sansMaquette?: boolean; sansIntegration?: boolean } = {}) {
  const appels: Parameters<typeof fauxClaude>[1] = [], j = io(), exec = fauxClaude(actions, appels);
  const e = executerRun({ repo, demande: 'Corrige la revue', lot: 'L1', exec, out: j.out, attendre: null, ...o });
  return { e, j, brief: appels![0].args[appels![0].args.indexOf('-p') + 1], repondre: (t: string) => repondreRun(e.id, repo, t, { exec, out: j.out, attendre: null }) };
}
/** Le premier run du lot : maquette soumise, validée, écran codé. */
function valide(repo: string, fichiers: Record<string, string> = { 'fait.txt': 'ok', 'marees.css': 'b{}\n', 'marees.html': '<p>1</p>\n' }): Etat {
  const f = passe(repo, [maquette, code(fichiers)]).repondre('Validée');
  expect(relire(f).maquette?.etat).toBe('repondue');
  return f;
}
const REDEMANDE = "Maquette d'abord (obligatoire)", EXISTE = "l'écran existe : travaille à partir de l'écran en place";

describe('L1128, L1150 — la maquette validée du lot vaut pour ses passes suivantes', () => {
  it('passe de correction : pas de nouvelle maquette, la validée est nommée au brief ; le run s intègre, 0 attente « maquette non soumise », deux passes de suite', () => {
    const repo = projet(), un = valide(repo);
    expect(un.etat).toBe('integre');
    for (const n of [2, 3]) { // la 3e passe suit une correction du lot qui a changé la page : ses propres changements ne périment rien
      const p = passe(repo, [code({ 'marees.html': `<p>${n}</p>\n` })]);
      expect(p.brief).not.toContain(REDEMANDE);
      expect(p.brief).toContain(`Maquette déjà validée au run ${un.id} : \`${un.worktree}.maquette/index.html\``);
      expect(p.brief).toContain(EXISTE);
      expect(p.brief).toContain('Si la demande ci-dessus conteste cette maquette, la demande l\'emporte');
      expect(p.brief).toContain("N'écris pour ce lot ni fiche d'écran (`fiche.yaml`) ni tests d'acceptation scellés");
      expect(p.e.etat).toBe('integre');
      expect(p.j.l.join('\n')).toContain(`maquette du lot L1 déjà validée au run ${un.id}`);
      expect(relire(p.e).maquette).toMatchObject({ etat: 'repondue', validee_par: un.id });
    }
  });

  it.each([
    ['un style du lot changé par un autre', { 'marees.css': 'b{color:red}\n' }, 'marees.css'],
    ['un gabarit du lot changé par un autre', { 'marees.html': '<p>autre</p>\n' }, 'marees.html'],
  ])('%s depuis la validation : la maquette est redemandée, et le journal dit quel fichier', (_n, fichiers, nom) => {
    const repo = projet(), un = valide(repo);
    ecrire(repo, fichiers); commit(repo, 'feat(L2): autre lot');
    const p = passe(repo, [code({ 'suite.txt': '1' })]);
    expect(p.brief).toContain(REDEMANDE);
    expect(p.j.l.join('\n')).toContain(`la maquette validée au run ${un.id} ne vaut plus : fichiers d'écran du lot changés depuis (${nom})`);
    expect(p.e.etat).toBe('attente');
    expect(p.e.detail).toContain('maquette non soumise (L875)');
  });

  it('un gabarit du lot supprimé depuis : redemandée ; un fichier qui n est pas d écran, ou l écran d un autre lot : elle vaut', () => {
    const repo = projet(); valide(repo, { 'fait.txt': 'ok', 'marees.html': '<p>1</p>\n', 'serveur.ts': '2\n' });
    ecrire(repo, { 'serveur.ts': '3\n', 'commun.css': 'a{color:red}\n' }); commit(repo, 'feat(L2): autre lot');
    expect(passe(repo, [code({ 'suite.txt': '1' })]).e.etat).toBe('integre');
    rmSync(join(repo, 'marees.html')); commit(repo, 'feat(L2): retire la page');
    expect(passe(repo, [code({ 'suite.txt': '2' })]).brief).toContain(REDEMANDE);
  });

  it('la cible avance pendant le run (rebase) : les fichiers d écran des autres commits ne sont pas ceux du lot', () => {
    const repo = projet();
    const p = passe(repo, [maquette, (cwd) => {
      code({ 'fait.txt': 'ok', 'marees.css': 'b{}\n' })(cwd);
      ecrire(repo, { 'commun.css': 'a{color:blue}\n' }); commit(repo, 'feat(L2): pendant le run');
    }]);
    expect(p.repondre('Validée').etat).toBe('integre');
    ecrire(repo, { 'commun.css': 'a{color:green}\n' }); commit(repo, 'feat(L2): après le run');
    expect(passe(repo, [code({ 'suite.txt': '1' })]).e.etat).toBe('integre');
  });

  it('premier run rendu (porte rouge) après la validation, relancé : elle vaut ; travail rendu ou base du run, un autre contenu la périme', () => {
    const repo = projet('test -f vert.txt'), un = valide(repo, { 'commun.css': 'a{color:red}\n' });
    expect(un.etat).toBe('porte-rouge');
    expect(passe(repo, [code({ 'suite.txt': '1' })]).brief).not.toContain(REDEMANDE);
    ecrire(repo, { 'commun.css': 'a{color:red}\n' }); commit(repo, 'reprend le travail du run à la main');
    expect(passe(repo, [code({ 'suite.txt': '1' })]).brief).not.toContain(REDEMANDE);
    ecrire(repo, { 'commun.css': 'a{color:blue}\n' }); commit(repo, 'feat(L2): autre chose');
    expect(passe(repo, [code({ 'suite.txt': '1' })]).brief).toContain(REDEMANDE);
  });

  it('maquette jamais validée : soumise sans réponse, ou répondue sans aucun code après : redemandée', () => {
    const soumise = projet(); passe(soumise, [maquette]);
    expect(passe(soumise, [maquette]).brief).toContain(REDEMANDE);
    const sansCode = projet(); passe(sansCode, [maquette, () => {}]).repondre('Retire le graphique');
    expect(passe(sansCode, [maquette]).brief).toContain(REDEMANDE);
  });

  it('un autre lot, ou une sous-tâche qui ajoute sa propre page : sa maquette est demandée ; --sans-maquette ne change pas', () => {
    const repo = projet(); valide(repo);
    expect(passe(repo, [maquette], { lot: 'L2' }).brief).toContain(REDEMANDE);
    expect(passe(repo, [maquette], { lot: 'L1/t1' }).brief).toContain(REDEMANDE);
    const temoin = passe(repo, [code({ 'suite.txt': '1' })], { sansMaquette: true });
    expect(temoin.brief).not.toContain('Maquette');
    expect(relire(temoin.e).maquette).toBeUndefined();
  });

  it('les runs du lot ne périment pas sa maquette : une sous-tâche qui change la page, un run --sans-maquette ; l état d un run d avant L1128 (sans `ecrans`) se relit dans git', () => {
    const repo = projet(), un = valide(repo);
    expect(relire(un).ecrans).toEqual(['marees.css', 'marees.html']);
    expect(passe(repo, [code({ 'marees.html': '<p>t2</p>\n' })], { lot: 'L1/t2' }).e.etat).toBe('integre');
    expect(passe(repo, [code({ 'marees.css': 'b{top:0}\n' })], { sansMaquette: true }).e.etat).toBe('integre');
    for (const e of [relire(un)]) { delete e.ecrans; writeFileSync(e.fichier, JSON.stringify(e)); }
    expect(passe(repo, [code({ 'suite.txt': '1' })]).e.etat).toBe('integre');
  });

  it('un run où la maquette a été redemandée puis laissée sans réponse ne fait rien valider : l écran changé par un autre reste à valider', () => {
    const repo = projet(); valide(repo);
    ecrire(repo, { 'marees.css': 'b{color:red}\n' }); commit(repo, 'feat(L2): autre lot');
    expect(passe(repo, [code({ 'marees.css': 'b{color:pink}\n' })]).e.etat).toBe('attente');
    expect(passe(repo, [maquette]).brief).toContain(REDEMANDE);
    ecrire(repo, { 'marees.css': 'b{color:pink}\n' }); commit(repo, 'reprend à la main le style que personne n a validé');
    expect(passe(repo, [maquette]).brief).toContain(REDEMANDE);
  });

  it('run validé jamais intégré (porte rouge, puis abandonné) : le brief dit que son écran n est pas là, et où il est ; repris à la main ou intégré, il existe', () => {
    const repo = projet('test -f vert.txt'), un = valide(repo, { 'marees.html': '<p>1</p>\n' });
    expect(un.etat).toBe('porte-rouge');
    expect(clore(relire(un), () => {}, null, 'écran à refaire')).toBe(0);
    const p = passe(repo, [code({ 'suite.txt': '1' })]), diff = `git diff ${un.base} ${relire(un).clos!.tete}`;
    expect(p.brief).not.toContain(REDEMANDE);
    expect(p.brief).not.toContain(EXISTE);
    expect(p.brief).toContain(`le run ${un.id} n'a pas été intégré : son écran n'est pas dans ce worktree (son travail : \`${diff}\`), code-le d'après la maquette`);
    expect(git(repo, ...diff.split(' ').slice(1), '--name-only')).toBe('marees.html'); // la commande citée marche
    ecrire(repo, { 'marees.html': '<p>1</p>\n' }); commit(repo, 'reprend le travail du run à la main');
    expect(passe(repo, [code({ 'suite.txt': '1' })]).brief).toContain(EXISTE);
  });

  it('un run du lot encore sans tête notée (à sa porte, ou tué) : ses commits se lisent sur sa branche, la maquette vaut', () => {
    const repo = projet(); valide(repo, { 'fait.txt': 'ok', 'marees.css': 'b{}\n' });
    const t2 = relire(passe(repo, [code({ 'marees.css': 'b{top:0}\n' }), (cwd) => writeFileSync(`${cwd}.question.md`, '?')], { lot: 'L1/t2' }).e);
    const { integre, tete, ...reste } = t2; // l'état du run pendant sa porte : ni `integre` ni `tete` (posés par fin())
    git(repo, 'branch', '-f', t2.branche, (integre || tete)!); // la branche d'un run en cours porte ses commits
    git(repo, 'reset', '-q', '--hard', 'HEAD~1'); // rien de t2 n'est encore sur la cible, ni dans son histoire (L1138 : un travail arrivé puis annulé périme)
    writeFileSync(t2.fichier, JSON.stringify({ ...reste, etat: 'en-cours' }));
    const p = passe(repo, [code({ 'suite.txt': '1' })]);
    expect(p.j.l.join('\n')).not.toContain('ne se lit plus dans git');
    expect(p.brief).toContain(EXISTE);
    expect(p.e.etat).toBe('integre');
  });

  it('un commit du run validé qui ne se lit plus dans git : redemandée, et le journal dit la cause', () => {
    const repo = projet(), un = relire(valide(repo));
    writeFileSync(un.fichier, JSON.stringify({ ...un, integre: 'f'.repeat(40) }));
    const p = passe(repo, [maquette]);
    expect(p.brief).toContain(REDEMANDE);
    expect(p.j.l.join('\n')).toContain(`la maquette validée au run ${un.id} ne vaut plus : un commit d'un run du lot ne se lit plus dans git`);
  });

  it('une question de la passe de correction n est pas une maquette à valider ; dossier de la maquette retiré : le brief ne cite pas un fichier absent', () => {
    const repo = projet(), un = valide(repo);
    renameSync(`${un.worktree}.maquette`, `${un.worktree}.rangee`);
    const p = passe(repo, [(cwd) => writeFileSync(`${cwd}.question.md`, 'Quelle couleur ?'), code({ 'suite.txt': '1' })]);
    expect(p.e.etat).toBe('attente');
    expect(p.brief).toContain(`Maquette déjà validée au run ${un.id} (son dossier n'est plus là)`);
    expect(p.brief).not.toContain(`${un.worktree}.maquette`);
    expect(p.j.l.join('\n')).not.toContain('maquette à valider');
    expect(relire(p.e).maquette?.etat).toBe('repondue');
    expect(p.repondre('Bleu').etat).toBe('integre');
  });
});

const main = (cwd: string, ...a: string[]) => git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a);
/** L'autre lot, ou le lead à la main, sur la cible. */
const autre = (repo: string, fichiers: Record<string, string>) => { ecrire(repo, fichiers); commit(repo, 'feat(L2): autre lot'); };
const suivante = (repo: string) => passe(repo, [code({ 'suite.txt': String(Math.random()) })]);
const PERIMEE = (id: string, fichiers: string) => `la maquette validée au run ${id} ne vaut plus : fichiers d'écran du lot changés depuis (${fichiers})`;

describe('L1138 — la revue des correctifs de la maquette validée', () => {
  it.each([
    ['fusionné à la main', (repo: string, b: string) => { main(repo, 'merge', '-q', '--no-ff', '-m', 'à la main', b); }],
    ['repris en un seul commit (squash), un fichier partagé changé entre-temps', (repo: string, b: string) => {
      autre(repo, { 'serveur.ts': '0\n1\n' }); main(repo, 'merge', '-q', '--squash', b); main(repo, 'commit', '-qm', 'squash à la main');
    }],
  ])('écran en .js seul, run à sa porte rouge %s : le brief dit que l écran existe', (_n, reprendre) => {
    const repo = projet('test -f vert.txt'), un = valide(repo, { 'salle.js': 'ECRAN\n', 'serveur.ts': '1\n2\n' });
    expect(un.etat).toBe('porte-rouge');
    reprendre(repo, un.branche);
    expect(readFileSync(join(repo, 'salle.js'), 'utf8')).toBe('ECRAN\n');
    const p = suivante(repo);
    expect(p.brief).toContain(EXISTE);
    expect(p.brief).not.toContain("n'a pas été intégré");
  });

  it('écran en .js seul : seul le serveur repris, ou fusion annulée, ou run rebasé jamais fusionné : le brief dit que l écran manque', () => {
    const manque = (repo: string) => expect(suivante(repo).brief).toContain("n'a pas été intégré : son écran n'est pas dans ce worktree");
    const partiel = projet('test -f vert.txt'); valide(partiel, { 'salle.js': 'ECRAN\n', 'serveur.ts': '2\n' });
    autre(partiel, { 'serveur.ts': '2\n' }); manque(partiel);
    const annule = projet('test -f vert.txt'), un = valide(annule, { 'salle.js': 'ECRAN\n' });
    main(annule, 'merge', '-q', '--no-ff', '-m', 'à la main', un.branche); main(annule, 'revert', '--no-edit', '-m', '1', 'HEAD'); manque(annule);
    const rebase = projet('test -f vert.txt');
    passe(rebase, [maquette, (cwd) => { code({ 'salle.js': 'ECRAN\n' })(cwd); autre(rebase, { 'serveur.ts': '5\n' }); }]).repondre('Validée');
    manque(rebase);
  });

  it('revalidée par une correction du serveur seul, puis page changée par un autre lot : redemandée', () => {
    const repo = projet(); valide(repo);
    autre(repo, { 'marees.css': 'b{color:red}\n' });
    const deux = valide(repo, { 'serveur.ts': '2\n' });
    expect(suivante(repo).e.etat).toBe('integre'); // rien n'a changé depuis la revalidation : elle vaut
    autre(repo, { 'marees.html': '<p>autre</p>\n' });
    const p = suivante(repo);
    expect(p.brief).toContain(REDEMANDE);
    expect(p.j.l.join('\n')).toContain(PERIMEE(deux.id, 'marees.html'));
  });

  it('style intégré par un run --sans-maquette, puis première maquette validée (la page seule) ; style changé par un autre : redemandée', () => {
    const repo = projet();
    passe(repo, [code({ 'fait.txt': 'ok', 'marees.css': 'b{}\n' })], { sansMaquette: true });
    const deux = valide(repo, { 'marees.html': '<p>1</p>\n' });
    autre(repo, { 'marees.css': 'b{color:red}\n' });
    expect(suivante(repo).j.l.join('\n')).toContain(PERIMEE(deux.id, 'marees.css'));
  });

  it('un run d avant la validation fusionné après elle ne la périme pas', () => {
    const repo = projet('test ! -f rouge.txt');
    const avant = passe(repo, [code({ 'marees.css': 'b{}\n', 'rouge.txt': 'x' })], { sansMaquette: true }).e;
    valide(repo, { 'marees.html': '<p>1</p>\n' });
    main(repo, 'merge', '-q', '--no-ff', '-m', 'à la main', avant.branche);
    expect(suivante(repo).brief).not.toContain(REDEMANDE);
  });

  it('plan aux clés mappées (`plan.fields.id: code`) : les fichiers d écran d une sous-tâche sont ceux du lot', () => {
    const repo = projet();
    autre(repo, { 'cadence.yaml': 'porte:\n  test: test -f fait.txt\nplan:\n  fields:\n    id: code\n', '.cadence/raf.yaml': readFileSync(join(repo, '.cadence/raf.yaml'), 'utf8').replace(/\bid:/g, 'code:') });
    const un = valide(repo, { 'fait.txt': 'ok', 'marees.html': '<p>1</p>\n' });
    expect(passe(repo, [code({ 'marees.css': 'b{}\n' })], { lot: 'L1/t2' }).e.etat).toBe('integre');
    autre(repo, { 'marees.css': 'b{color:red}\n' });
    expect(suivante(repo).j.l.join('\n')).toContain(PERIMEE(un.id, 'marees.css'));
  });

  it('correction validée --sans-integration, fusionnée à la main, close, puis style annulé : redemandée', () => {
    const repo = projet();
    const f = passe(repo, [maquette, code({ 'fait.txt': 'ok', 'marees.css': 'b{}\n' })], { sansIntegration: true }).repondre('Validée');
    expect(f.etat).toBe('fini-sans-integration');
    main(repo, 'merge', '-q', '--ff-only', f.branche);
    expect(clore(relire(f), () => {}, null)).toBe(0);
    expect(suivante(repo).brief).not.toContain(REDEMANDE);
    main(repo, 'revert', '--no-edit', f.tete!);
    expect(suivante(repo).j.l.join('\n')).toContain(PERIMEE(f.id, 'marees.css'));
  });

  it('feuille de style produite par run.regenerate après la session : elle est du lot, changée par un autre elle périme la maquette', () => {
    const repo = projet();
    autre(repo, { 'cadence.yaml': 'porte:\n  test: test -f fait.txt\nrun:\n  regenerate:\n    - command: cp theme.txt marees.css\n', 'theme.txt': 'b{}\n' });
    const un = valide(repo, { 'fait.txt': 'ok', 'marees.html': '<p>1</p>\n' });
    expect(readFileSync(join(repo, 'marees.css'), 'utf8')).toBe('b{}\n');
    autre(repo, { 'marees.css': 'b{color:red}\n' });
    expect(suivante(repo).j.l.join('\n')).toContain(PERIMEE(un.id, 'marees.css'));
  });
});

// L1342 : la preuve de la revue de L1138 (.cadence/revues/cadence-L1138.md, défaut 1). Le contrat commité est un vrai contrat du dépôt.
const CONTRAT = { '.cadence/contrats/L1.json': readFileSync(join(import.meta.dirname, '../../.cadence/contrats/L1138.json'), 'utf8') };
const redemandee = (repo: string) => {
  const p = suivante(repo);
  expect(p.brief).toContain(REDEMANDE);
  expect(p.brief).not.toContain("la session l'a codée ensuite");
  expect(p.j.l.join('\n')).not.toContain('déjà validée');
};
/** Redate l'auteur du dernier commit, dans un autre fuseau que la réponse (notée en UTC) ; sa date de commit reste celle de maintenant, comme après un rebase. */
const redater = (cwd: string, minutes: number) => main(cwd, 'commit', '-q', '--amend', '--no-edit', `--date=${Math.floor(Date.now() / 1000) + 60 * minutes} +0900`);

describe('L1342 — la session a codé la maquette : ses propres commits, écrits après la réponse', () => {
  it.each([
    ['le contrat seul, la cible avance : rebasé puis intégré', CONTRAT, (repo: string) => autre(repo, { 'autre-lot.ts': '1\n', 'commun.css': 'a{top:0}\n' })],
    ['le contrat seul, la cible ne bouge pas', CONTRAT, () => {}],
    ['le contrat et la carte', { ...CONTRAT, '.cadence/carte.md': '# Carte\n' }, () => {}],
  ])('corrections sans code (%s) : la maquette est redemandée', (_n, fichiers, pendant) => {
    const repo = projet('test -d .');
    const un = passe(repo, [maquette, (cwd) => { code(fichiers)(cwd); pendant(repo); }]).repondre('Retire le graphique');
    expect(un.etat).toBe('integre');
    expect(relire(un).maquette).toMatchObject({ etat: 'repondue', codee: false });
    redemandee(repo);
  });

  it('la session rebase elle-même sur la cible avancée : le contrat seul ne vaut pas code, un écran en .ts seul si', () => {
    for (const [fichiers, codee] of [[CONTRAT, false], [{ ...CONTRAT, 'salle.ts': '1\n' }, true]] as const) {
      const repo = projet('test -d .');
      const un = passe(repo, [maquette, (cwd) => {
        code(fichiers)(cwd); autre(repo, { 'autre-lot.ts': '1\n' }); main(cwd, 'rebase', '-q', 'main');
      }]).repondre('Validée');
      expect(un.etat).toBe('integre');
      expect(relire(un).maquette?.codee).toBe(codee);
      if (codee) expect(suivante(repo).brief).toContain(EXISTE); else redemandee(repo);
    }
  });

  it('écran codé avant la réponse, puis « Validée » et le contrat seul, la cible avance : il est livré, la maquette vaut', () => {
    const repo = projet('test -d .');
    const un = passe(repo, [(cwd) => { code({ 'marees.html': '<p>1</p>\n' })(cwd); redater(cwd, -60); maquette(cwd); }, (cwd) => {
      code(CONTRAT)(cwd); autre(repo, { 'autre-lot.ts': '1\n' });
    }]).repondre('Validée');
    expect(un.etat).toBe('integre');
    expect(relire(un).maquette?.codee).toBe(true);
    expect(suivante(repo).brief).toContain(EXISTE);
  });

  it('codé après une première réponse, puis une question et une seconde réponse sans autre commit : la maquette vaut', () => {
    const repo = projet('test -d .'), p = passe(repo, [maquette, (cwd) => { code({ 'salle.ts': '1\n' })(cwd); redater(cwd, -30); writeFileSync(`${cwd}.question.md`, 'Quelle couleur ?'); }, () => {}]);
    const f = relire(p.repondre('Validée'));
    expect(f.etat).toBe('attente');
    f.maquette!.reponses![0] = new Date(Date.now() - 3_600_000).toISOString(); // une heure avant la seconde ; le code, une demi-heure après elle
    writeFileSync(f.fichier, JSON.stringify(f));
    const fin = relire(p.repondre('Bleu'));
    expect(fin.etat).toBe('integre');
    expect(fin.maquette).toMatchObject({ codee: true, reponses: [expect.any(String), expect.any(String)] });
    // QA après livraison : plus aucun commit propre au run, ce qui était noté reste
    expect(noterCode(repo, 'main', fin.maquette)).toEqual(fin.maquette);
    expect(suivante(repo).brief).toContain(EXISTE);
  });

  it('état d avant L1342 (sans `codee`) : des fichiers d écran notés valent code ; aucun, on ne sait pas : redemandée', () => {
    for (const [fichiers, vaut] of [[{ 'marees.html': '<p>1</p>\n' }, true], [CONTRAT, false]] as const) {
      const repo = projet('test -d .');
      const un = relire(passe(repo, [maquette, (cwd) => { code(fichiers)(cwd); autre(repo, { 'commun.css': 'a{top:0}\n' }); }]).repondre('Validée'));
      delete un.maquette!.codee; writeFileSync(un.fichier, JSON.stringify(un));
      if (vaut) expect(suivante(repo).brief).toContain(EXISTE); else redemandee(repo);
    }
  });

  // Relecture de L1342. Le faux claude qui rend un texte finit en erreur (code 1), comme une session coupée : la garde d'après session n'est pas jouée.
  const coupee = (a: Action) => ((cwd: string) => { a(cwd); return 'Crédit épuisé'; }) as unknown as Action;
  const TS = { 'salle.ts': '1\n' }, HTML = { 'marees.html': '<p>1</p>\n' };

  it.each([
    ['laissée sur sa branche', () => {}, "n'a pas été intégré : son écran n'est pas dans ce worktree"],
    ['fusionnée à la main', (repo: string, b: string) => { main(repo, 'merge', '-q', '--no-ff', '-m', 'à la main', b); }, EXISTE],
  ])('écran commité après « Validée » par une session finie en erreur, %s : la maquette vaut', (_n, reprendre, dit) => {
    for (const fichiers of [HTML, TS]) {
      const repo = projet('test -d .'), f = passe(repo, [maquette, coupee(code(fichiers))]).repondre('Validée');
      expect(f.etat).not.toBe('integre');
      reprendre(repo, f.branche);
      const p = suivante(repo);
      expect(p.brief).not.toContain(REDEMANDE);
      expect(p.brief).toContain(dit);
    }
  });

  it('session tuée après avoir commité l écran (rien n est noté) : il se lit sur sa branche, le git diff du brief le montre', () => {
    const repo = projet('test -d .');
    let avant = '';
    const p = passe(repo, [(cwd) => { code(CONTRAT)(cwd); maquette(cwd); }, (cwd) => { avant = readFileSync(p.e.fichier, 'utf8'); code(HTML)(cwd); }]); // le contrat d'abord : `ecrans: []` est noté
    const f = p.repondre('Validée');
    git(repo, 'reset', '-q', '--hard', f.base); // le run tué n'a pas intégré : son état est celui du début de la session, sa branche porte l'écran
    git(repo, 'branch', '-f', f.branche, f.integre!); writeFileSync(f.fichier, avant);
    expect(relire(f)).toMatchObject({ etat: 'en-cours', maquette: { etat: 'repondue' } });
    const s = suivante(repo);
    expect(s.brief).not.toContain(REDEMANDE);
    const diff = /`(git diff [^`]+)`/.exec(s.brief)![1].split(' ').slice(1);
    expect(git(repo, ...diff)).toContain('marees.html');
  });

  it('deux tours de maquette, le second code l écran puis finit en erreur : le « pas codée » du premier tour ne reste pas', () => {
    const repo = projet('test -d .');
    const p = passe(repo, [maquette, (cwd) => { code(CONTRAT)(cwd); maquette(cwd); }, coupee(code(HTML))]);
    expect(relire(p.repondre('Retire le graphique')).maquette).toMatchObject({ etat: 'soumise', codee: false });
    p.repondre('Validée');
    expect(suivante(repo).brief).not.toContain(REDEMANDE);
  });

  it.each([
    ['le fragment du changelog', { 'changelog.d/L1.md': '### Fixed\n\n- x\n' }, ''],
    ['le CHANGELOG et une entrée Nouveautés', { 'CHANGELOG.md': '# x\n', 'docs/nouveautes/2026-12-31-l1.md': 'x\n' }, ''],
    ['le plan, hors de .cadence', {}, 'plan: plan/lots.yaml\n'],
  ])('le contrat et %s : ce n est pas du code, la maquette est redemandée', (_n, fichiers, config) => {
    const repo = projet('test -d .');
    if (config) autre(repo, { 'cadence.yaml': `porte:\n  test: test -d .\n${config}`, 'plan/lots.yaml': readFileSync(join(repo, '.cadence/raf.yaml'), 'utf8') });
    const lots = config ? { 'plan/lots.yaml': `# relu\n${readFileSync(join(repo, '.cadence/raf.yaml'), 'utf8')}` } : fichiers;
    expect(passe(repo, [maquette, code({ ...CONTRAT, ...lots })]).repondre('Retire le graphique').etat).toBe('integre');
    redemandee(repo);
  });

  it('commits de régénération joués avant une porte rouge : ils ne sont pas de la session, la maquette est redemandée', () => {
    const repo = projet();
    autre(repo, { 'cadence.yaml': 'porte:\n  test: test -f vert.txt\nrun:\n  regenerate:\n    - command: cp theme.txt marees.css\n', 'theme.txt': 'b{}\n' });
    expect(passe(repo, [maquette, code(CONTRAT)]).repondre('Retire le graphique').etat).toBe('porte-rouge');
    redemandee(repo);
  });
});

// L1342, relecture, défaut 2 : l'écran est commité avant toute maquette, le run s'arrête, la commande conseillée fait poser la maquette, l'humain la valide.
describe('L1342 — écran commité avant la maquette, puis « Validée » sans autre code : il est validé et livré, la maquette n est pas redemandée', () => {
  it.each([
    ['un gabarit', { 'marees.html': '<p>1</p>\n' }],
    ['un écran en .js seul', { 'templates/salle/salle.js': 'ECRAN\n' }],
  ])('%s, run arrêté « maquette non soumise » puis repris', (_n, fichiers) => {
    const repo = projet('test -d .');
    const p = passe(repo, [(cwd) => { code(fichiers)(cwd); redater(cwd, -60); }, maquette, () => {}]);
    expect(p.e.detail).toContain('maquette non soumise (L875)');
    expect(relire(p.repondre('pose la maquette en question')).maquette?.etat).toBe('soumise');
    const fin = relire(p.repondre('Validée'));
    expect(fin.etat).toBe('integre');
    expect(fin.maquette?.codee).toBe(true);
    const s = suivante(repo);
    expect(s.brief).not.toContain(REDEMANDE);
    expect(s.brief).toContain(EXISTE);
    ancien(fin); // le même run écrit par une version d'avant `codee`
    expect(suivante(repo).brief).toContain(EXISTE);
  });

  it('session finie en erreur après « Validée », sans autre code : le run n est pas intégré, la maquette vaut et le brief dit que l écran manque', () => {
    const repo = projet('test -d .');
    const coupee = (() => 'Crédit épuisé') as unknown as Action;
    const f = passe(repo, [(cwd) => { code({ 'marees.html': '<p>1</p>\n' })(cwd); redater(cwd, -60); maquette(cwd); }, coupee]).repondre('Validée');
    expect(f.etat).not.toBe('integre');
    const s = suivante(repo);
    expect(s.brief).not.toContain(REDEMANDE);
    expect(s.brief).toContain("n'a pas été intégré : son écran n'est pas dans ce worktree");
  });
});

// L1342, relecture, défaut 3 : le patch-id de git ignore les espaces ; un amend qui ne change qu'elles change pourtant le texte à l'écran.
describe('L1342 — ébauche amendée après la réponse sans changer son patch-id : elle vaut code', () => {
  it.each([
    ['une seule espace dans un texte affiché', '<button>Seconnecter</button>\n', '<button>Se connecter</button>\n'],
    ['l indentation seule', '<pre>\na\n</pre>\n', '<pre>\n  a\n</pre>\n'],
    ['rien : seulement rebasée', '<p>1</p>\n', '<p>1</p>\n'],
  ])('%s', (_n, ebauche, corrige) => {
    const repo = projet('test -d .');
    const un = passe(repo, [(cwd) => { code({ 'marees.html': ebauche })(cwd); redater(cwd, -60); maquette(cwd); }, (cwd) => {
      ecrire(cwd, { 'marees.html': corrige }); git(cwd, 'add', '-A'); main(cwd, 'commit', '-q', '--amend', '--no-edit');
      autre(repo, { 'autre-lot.ts': '1\n' });
    }]).repondre('Corrige « Seconnecter » en « Se connecter »');
    expect(un.etat).toBe('integre');
    expect(relire(un).maquette?.codee).toBe(true);
    expect(suivante(repo).brief).toContain(EXISTE);
  });
});

// L1342, relecture, défaut 1. État réel d'avant `maquette.codee` : .cadence-run/cadence-20261211173559-3561516.json (L1126) — maquette répondue, ni `codee` ni
// `ecrans`, écran codé dans templates/salle/salle.js par le commit 121a371c7 « fix(L1126): salle des machines — … », cible avancée pendant le run.
const SALLE = { 'templates/salle/salle.js': 'ECRAN\n' };
/** Récrit l'état du run `e` tel qu'une version d'avant L1342 l'écrivait. */
const ancien = (e: Etat) => {
  const x = relire(e);
  delete x.maquette!.codee; delete x.ecrans;
  writeFileSync(x.fichier, JSON.stringify(x));
};
const commitSous = (cwd: string, sujet: string, fichiers: Record<string, string>) => { ecrire(cwd, fichiers); commit(cwd, sujet); };

describe('L1342 — état d avant `codee`, écran en .js : les commits du run dont la portée cite le lot disent le code', () => {
  it.each([
    ['la cible ne bouge pas', 'fix(L1): salle des machines', () => {}],
    ['la cible avance pendant le run (rebase avant la porte)', 'fix(L1): salle des machines', (repo: string) => autre(repo, { 'autre-lot.ts': '1\n' })],
    ['le commit cite une sous-tâche', 'feat(L1/t2): salle des machines', () => {}],
    ['le commit cite deux lots', 'fix(L2, L1)!: salle des machines', () => {}],
  ])('%s : la maquette vaut', (_n, sujet, pendant) => {
    const repo = projet('test -d .');
    const un = passe(repo, [maquette, (cwd) => { commitSous(cwd, sujet, SALLE); pendant(repo); }]).repondre('Validée');
    expect(un.etat).toBe('integre');
    ancien(un);
    const p = suivante(repo);
    expect(p.brief).not.toContain(REDEMANDE);
    expect(p.brief).toContain(EXISTE);
  });

  it('run à sa porte rouge, fusionné à la main : la maquette vaut', () => {
    const repo = projet('test -f vert.txt'), un = valide(repo, SALLE);
    expect(un.etat).toBe('porte-rouge');
    main(repo, 'merge', '-q', '--no-ff', '-m', 'à la main', un.branche);
    ancien(un);
    expect(suivante(repo).brief).toContain(EXISTE);
  });

  it('contrat seul : les commits de la cible arrivés par le rebase, d un lot voisin (L11) ou citant L1 hors de leur portée, ne sont pas le code du run', () => {
    const repo = projet('test -d .');
    const un = passe(repo, [maquette, (cwd) => {
      code(CONTRAT)(cwd);
      commitSous(repo, 'feat(L11): lot voisin', { 'voisin.ts': '1\n' });
      commitSous(repo, 'feat(L2): reprend L1', { 'reprise.ts': '1\n' });
    }]).repondre('Retire le graphique');
    expect(un.etat).toBe('integre');
    ancien(un);
    redemandee(repo);
  });
});
