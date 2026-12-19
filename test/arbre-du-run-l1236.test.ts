// L1236 (issue #93) : scripts/arbre-du-run.mjs — ce que le passage de session d'un run laisse sans le commiter, et ce que le run en dit.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { causeSansCommit, dernierMot, detailRebaseRefuse, detailSansCommit, etatArbre, fichiersLaisses, reprendreReference, noterDebutPassage, noterMotDuPassage, sansCommit } from '../scripts/arbre-du-run.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(() => cleanupTempDirs());
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
function depot(): string {
  const d = tempDir();
  git(d, 'init', '-q', '-b', 'main'); writeFileSync(join(d, 'a.txt'), 'a\n');
  git(d, 'add', '.'); git(d, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
  return d;
}

describe('etatArbre et fichiersLaisses (L1236)', () => {
  it('un arbre propre : vide ; ni le plan en attente ni la base de formatage NON SUIVIE ne comptent', () => {
    const d = depot();
    expect(etatArbre(d)).toEqual(new Map());
    mkdirSync(join(d, '.cadence', 'analyse'), { recursive: true });
    writeFileSync(join(d, '.cadence', 'plan-en-attente.yaml'), 'x');
    writeFileSync(join(d, '.cadence', 'analyse', 'format-abc.json'), '{}');
    expect(fichiersLaisses(d, new Map())).toEqual([]);
  });

  it('la base de formatage SUIVIE et modifiée compte (seule la non suivie, écrite par la porte, est exclue)', () => {
    const d = depot();
    mkdirSync(join(d, '.cadence', 'analyse'), { recursive: true });
    writeFileSync(join(d, '.cadence', 'analyse', 'format-abc.json'), '{}');
    git(d, 'add', '.'); git(d, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base suivie');
    writeFileSync(join(d, '.cadence', 'analyse', 'format-abc.json'), '{"x":1}');
    expect(fichiersLaisses(d, new Map())).toEqual(['.cadence/analyse/format-abc.json']);
  });

  it('caché par status.showUntrackedFiles=no, un non suivi est vu ; un dossier non suivi est nommé fichier par fichier', () => {
    const d = depot();
    git(d, 'config', 'status.showUntrackedFiles', 'no');
    mkdirSync(join(d, 'neuf')); writeFileSync(join(d, 'neuf', 'x.txt'), 'x'); writeFileSync(join(d, 'neuf', 'y.txt'), 'y');
    expect(fichiersLaisses(d, null)).toEqual(['neuf/x.txt', 'neuf/y.txt']);
  });

  it('ce qui était déjà là au début du passage, inchangé, n\'est pas laissé par lui ; changé (contenu, index, suppression), il l\'est', () => {
    const d = depot();
    writeFileSync(join(d, 'porte.log'), 'porte\n');
    const avant = etatArbre(d)!;
    expect(fichiersLaisses(d, avant)).toEqual([]);
    writeFileSync(join(d, 'porte.log'), 'autre\n'); // même statut (??), autre contenu
    expect(fichiersLaisses(d, avant)).toEqual(['porte.log']);
    writeFileSync(join(d, 'porte.log'), 'porte\n'); git(d, 'add', 'porte.log'); // même contenu, indexé
    expect(fichiersLaisses(d, avant)).toEqual(['porte.log']);
    git(d, 'rm', '-q', '--cached', 'porte.log'); rmSync(join(d, 'porte.log')); // disparu : plus rien à laisser
    expect(fichiersLaisses(d, avant)).toEqual([]);
  });

  it('vidé et supprimé ne se confondent pas : deux empreintes différentes', () => {
    const d = depot();
    writeFileSync(join(d, 'a.txt'), '');
    const vide = etatArbre(d)!.get('a.txt');
    rmSync(join(d, 'a.txt'));
    const supprime = etatArbre(d)!.get('a.txt');
    expect(vide).not.toBe(supprime);
    expect(supprime).toMatch(/^\.D .*:absent$/);
  });

  it('un lien symbolique : sa cible fait l\'empreinte (changer de cible compte)', () => {
    const d = depot();
    symlinkSync('a.txt', join(d, 'lien'));
    const avant = etatArbre(d)!;
    rmSync(join(d, 'lien')); symlinkSync('autre', join(d, 'lien'));
    expect(fichiersLaisses(d, avant)).toEqual(['lien']);
  });

  it('un nom à saut de ligne ou à accent est lu tel quel', () => {
    const d = depot();
    writeFileSync(join(d, 'été.txt'), 'x'); writeFileSync(join(d, 'deux\nlignes.txt'), 'y');
    expect(fichiersLaisses(d, new Map())?.sort()).toEqual(['deux\nlignes.txt', 'été.txt']);
  });

  it('seconde revue (défaut 2) : il n\'y a plus de `deja` — un fichier inchangé depuis la référence ne compte pas, quoi qu\'un passage précédent ait rendu', () => {
    const d = depot();
    writeFileSync(join(d, 'moitie.txt'), 'x');
    const avant = etatArbre(d)!;
    expect((fichiersLaisses as (...a: unknown[]) => string[] | null)(d, avant, ['moitie.txt'])).toEqual([]);
    expect(fichiersLaisses(d, null)).toEqual(['moitie.txt']); // référence illisible : tout compte
  });

  it('git ne répond pas (pas un dépôt) : null, rien n\'est affirmé', () => {
    const d = tempDir();
    expect(etatArbre(d)).toBeNull();
    expect(fichiersLaisses(d, new Map())).toBeNull();
  });
});

describe('dernierMot, detailSansCommit, detailRebaseRefuse (L1236)', () => {
  it('le dernier message hors de ce qui suit le rapport, borné', () => {
    expect(dernierMot([{ texte: ' non fini ' }, { texte: 'après', apres: true }])).toBe('non fini');
    expect(dernierMot(undefined)).toBe('');
    expect(dernierMot([{ texte: 'x'.repeat(700) }])).toBe(`${'x'.repeat(600)}…`);
  });

  it('commits et arbre propre : null ; arbre illisible avec commits : null (le rebase dira) ; sans commit : toujours un détail', () => {
    expect(detailSansCommit({ commits: 2, laisses: [], mot: 'fini' })).toBeNull();
    expect(detailSansCommit({ commits: 2, laisses: null, mot: 'fini' })).toBeNull();
    expect(detailSansCommit({ commits: 0, laisses: null, mot: '' })).toBe('la session n\'a rien commité ; elle n\'a rien dit');
    expect(detailSansCommit({ commits: 0, laisses: ['x'], mot: 'm', quoi: 'la correction' }))
      .toMatch(/^la correction n'a rien commité et laisse 1 fichier\(s\) non commité\(s\) : x — .* ; son dernier mot : « m »$/);
  });

  it('le refus de git : ses lignes error:/fatal: et les fichiers nommés ; sinon ses dernières lignes ; sans sortie, dit tel quel', () => {
    const sortie = 'error: The following untracked working tree files would be overwritten by checkout:\n\tsortie.txt\nPlease move or remove them.\nAborting\nerror: could not detach HEAD\n';
    expect(detailRebaseRefuse('main', sortie)).toContain('« error: The following untracked working tree files would be overwritten by checkout: ⏎ sortie.txt ⏎ error: could not detach HEAD »');
    expect(detailRebaseRefuse('main', 'un\ndeux\ntrois\nquatre')).toContain('« deux ⏎ trois ⏎ quatre »');
    expect(detailRebaseRefuse('main', '')).toContain('(sans message)');
  });
});

describe('sansCommit : le passage de session (L1236)', () => {
  it('le mot est celui de la dernière session du passage ; un nouveau passage l\'efface', () => {
    const d = depot(), e = { worktree: d, base: git(d, 'rev-parse', 'HEAD'), etat: 'en-cours', detail: '' } as { worktree: string; base: string; etat: string; detail: string; laisses?: string[] };
    noterDebutPassage(e); noterMotDuPassage(e, [{ texte: 'premier' }]); noterMotDuPassage(e, []);
    expect(sansCommit(e)).toBe(true);
    expect(e.detail).toBe('la session n\'a rien commité ; elle n\'a rien dit'); // la 2e session (muette) remplace le mot de la 1re
    noterMotDuPassage(e, [{ texte: 'ancien' }]); noterDebutPassage(e);
    sansCommit(e);
    expect(e.detail).not.toContain('ancien');
  });

  it('une base illisible : une erreur, jamais « rien commité » affirmé à tort', () => {
    const d = depot(), e = { worktree: d, base: 'pas-un-sha', etat: 'en-cours', detail: '' };
    noterDebutPassage(e);
    expect(() => sansCommit(e)).toThrow(/rev-list pas-un-sha\.\.HEAD illisible/);
    expect(e.etat).toBe('en-cours');
  });
});

// Revue de L1236 : deux arbres différents ne donnent plus la même empreinte ; la référence est gardée dans l'état, reprise seulement après une porte.
describe('revue L1236 : empreinte et arbre de référence', () => {
  it('le mode compte : un suivi modifié rendu exécutable, un non suivi rendu exécutable (second avis, défaut 2)', () => {
    const d = depot();
    writeFileSync(join(d, 'a.txt'), 'build\n'); writeFileSync(join(d, 'sortie.sh'), 'x');
    const avant = etatArbre(d)!;
    chmodSync(join(d, 'a.txt'), 0o755);
    expect(fichiersLaisses(d, avant)).toEqual(['a.txt']);
    chmodSync(join(d, 'a.txt'), 0o644); chmodSync(join(d, 'sortie.sh'), 0o755);
    expect(fichiersLaisses(d, avant)).toEqual(['sortie.sh']);
    chmodSync(join(d, 'sortie.sh'), 0o644);
    expect(fichiersLaisses(d, avant)).toEqual([]);
  });

  it('une autre version indexée sous le même contenu d\'arbre et le même statut compte', () => {
    const d = depot();
    writeFileSync(join(d, 'a.txt'), 'v1\n'); git(d, 'add', 'a.txt'); writeFileSync(join(d, 'a.txt'), 'v3\n'); // MM
    const avant = etatArbre(d)!;
    writeFileSync(join(d, 'a.txt'), 'v2\n'); git(d, 'add', 'a.txt'); writeFileSync(join(d, 'a.txt'), 'v3\n'); // MM, même arbre, autre index
    expect(fichiersLaisses(d, avant)).toEqual(['a.txt']);
  });

  it('la référence est prise une fois et gardée dans l\'état (relu en JSON), reprise seulement après une porte', () => {
    const d = depot();
    writeFileSync(join(d, 'porte.log'), '1');
    const e = { worktree: d, base: git(d, 'rev-parse', 'HEAD'), etat: 'en-cours', detail: '' } as Parameters<typeof sansCommit>[0];
    noterDebutPassage(e);
    writeFileSync(join(d, 'moitie.txt'), 'x');
    const relu = JSON.parse(JSON.stringify(e)) as typeof e; // un --reponse relit l'état du disque
    noterDebutPassage(relu);
    expect(relu.arbre_reference?.map(([f]) => f)).toEqual(['porte.log']);
    expect(sansCommit(relu)).toBe(true);
    expect(relu.laisses).toEqual(['moitie.txt']);
    rmSync(join(d, 'moitie.txt')); writeFileSync(join(d, 'porte.log'), '2');
    reprendreReference(relu); noterDebutPassage(relu);
    expect(relu.arbre_reference?.map(([f]) => f)).toEqual(['porte.log']);
  });

  it('causeSansCommit : la cause sans le dernier mot ; « laisse » seulement avec des commits', () => {
    expect(causeSansCommit('la session laisse 1 fichier(s) non commité(s) : x — ni rebase ; son dernier mot : « m »')).toEqual({ laisse: true, raison: 'la session laisse 1 fichier(s) non commité(s) : x' });
    expect(causeSansCommit('la session n\'a rien commité et laisse 1 fichier(s) non commité(s) : x — y')).toEqual({ laisse: false, raison: 'la session n\'a rien commité et laisse 1 fichier(s) non commité(s) : x' });
    expect(causeSansCommit(undefined)).toEqual({ laisse: false, raison: 'la session n\'a rien commité' });
  });
});

// Seconde revue de L1236 (second avis, 19-12) : deux entrées de statut pour un même chemin ne s'écrasent plus ; un fichier remis exactement dans son
// état de référence n'est plus retenu contre la session ; un nom que `hash-object --stdin-paths` lirait autrement est haché seul.
describe('seconde revue L1236 : même chemin deux fois, retour à la référence, noms piégeux', () => {
  const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
  type E = Parameters<typeof sansCommit>[0];
  const etat = (d: string): E => ({ worktree: d, base: git(d, 'rev-parse', 'HEAD'), etat: 'en-cours', detail: '' });

  it('défaut 1 : la sortie de porte commitée par erreur puis désindexée (git rm --cached) sans commit — « D » et « ?? » pour le même chemin, elle compte', () => {
    const d = depot();
    writeFileSync(join(d, 'rapport.json'), '{}');
    const e = etat(d); noterDebutPassage(e); // référence : ?? rapport.json
    git(d, 'add', 'rapport.json'); git(d, ...ID, 'commit', '-qm', 'rapport commité par erreur');
    expect(sansCommit(e)).toBe(false); // commitée : l'arbre est son commit
    git(d, 'rm', '-q', '--cached', 'rapport.json');
    expect(git(d, 'status', '--porcelain')).toBe('D  rapport.json\n?? rapport.json');
    expect(sansCommit(e)).toBe(true);
    expect(e.laisses).toEqual(['rapport.json']); // nommé une fois
    expect(e.detail).toContain('la session laisse 1 fichier(s) non commité(s) : rapport.json —');
    git(d, ...ID, 'commit', '-qm', 'retire le rapport'); // la suppression commitée : de nouveau ?? seul, comme la référence
    e.etat = 'en-cours';
    expect(sansCommit(e)).toBe(false);
    expect(e.laisses).toBeUndefined();
  });

  it('défaut 1 : les deux entrées font une empreinte que ni « ?? » seul ni « D » seul ne donnent', () => {
    const d = depot();
    writeFileSync(join(d, 'r.json'), '{}');
    const nonSuivi = etatArbre(d)!.get('r.json');
    git(d, 'add', 'r.json'); git(d, ...ID, 'commit', '-qm', 'r');
    git(d, 'rm', '-q', '--cached', 'r.json');
    const deux = etatArbre(d)!;
    expect([...deux.keys()]).toEqual(['r.json']);
    rmSync(join(d, 'r.json'));
    const supprime = etatArbre(d)!.get('r.json');
    expect(new Set([nonSuivi, deux.get('r.json'), supprime]).size).toBe(3);
  });

  it('défaut 2 : git add -A sans commit (sans-commit, le rapport de la porte indexé), puis le rapport désindexé et le correctif commité — le rapport est revenu à sa référence, le run continue', () => {
    const d = depot();
    writeFileSync(join(d, 'rapport.json'), '{}');
    const e = etat(d); noterDebutPassage(e);
    writeFileSync(join(d, 'travail.txt'), 't'); git(d, 'add', 'travail.txt'); git(d, ...ID, 'commit', '-qm', 'travail');
    writeFileSync(join(d, 'fix.txt'), 'f'); git(d, 'add', '-A');
    expect(sansCommit(e)).toBe(true);
    expect(e.laisses).toEqual(['fix.txt', 'rapport.json']);
    const relu = JSON.parse(JSON.stringify(e)) as E; relu.etat = 'en-cours'; noterDebutPassage(relu); // --reponse
    git(d, 'restore', '--staged', 'rapport.json'); git(d, ...ID, 'commit', '-qm', 'fix');
    expect(git(d, 'status', '--porcelain')).toBe('?? rapport.json');
    expect(sansCommit(relu)).toBe(false);
    expect(relu.laisses).toBeUndefined();
    expect(relu.etat).toBe('en-cours');
  });

  it('défaut 2, l\'autre sens : le correctif commité mais le rapport resté indexé — sans-commit, lui seul nommé ; réécrit avec un autre contenu aussi', () => {
    const d = depot();
    writeFileSync(join(d, 'rapport.json'), '{}');
    const e = etat(d); noterDebutPassage(e);
    writeFileSync(join(d, 'fix.txt'), 'f'); git(d, 'add', '-A');
    expect(sansCommit(e)).toBe(true);
    git(d, 'restore', '--staged', 'rapport.json'); git(d, ...ID, 'commit', '-qm', 'fix'); git(d, 'add', 'rapport.json');
    expect(sansCommit(e)).toBe(true);
    expect(e.laisses).toEqual(['rapport.json']);
    git(d, 'restore', '--staged', 'rapport.json'); writeFileSync(join(d, 'rapport.json'), '{"autre":1}');
    expect(sansCommit(e)).toBe(true);
    expect(e.laisses).toEqual(['rapport.json']);
  });

  it('un nom qui commence par un guillemet ou finit par un retour chariot est haché tel quel : l\'arbre reste lisible, son contenu compte', () => {
    const d = depot();
    writeFileSync(join(d, '"cite".txt'), 'a'); writeFileSync(join(d, 'fin\r'), 'b'); writeFileSync(join(d, 'simple.txt'), 'c');
    const avant = etatArbre(d);
    expect(avant, 'un arbre illisible laisserait passer le run').not.toBeNull();
    expect([...avant!.keys()].sort()).toEqual(['"cite".txt', 'fin\r', 'simple.txt']);
    expect(fichiersLaisses(d, avant!)).toEqual([]);
    writeFileSync(join(d, '"cite".txt'), 'autre');
    expect(fichiersLaisses(d, avant!)).toEqual(['"cite".txt']);
    writeFileSync(join(d, '"cite".txt'), 'a'); writeFileSync(join(d, 'fin\r'), 'autre');
    expect(fichiersLaisses(d, avant!)).toEqual(['fin\r']);
  });
});
