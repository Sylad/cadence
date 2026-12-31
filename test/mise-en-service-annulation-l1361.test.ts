import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkLotsDone } from '../scripts/mise-en-service.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1361 : les trois défauts « à suivre » de la revue de L1358. Source des données : l'historique de main.
// - L1290 : neuf commits (cc44c70fc..58701e070), annulés un à un du dernier au premier (09e364c25..7224d4bda), « todo » au plan le 31-12 ;
// - L851 : d3758f92a, annulé par 299fea539 « revert(L851): retire le rejeu… », « doing » dans le plan que porte 299fea539.
const REPO = join(import.meta.dirname, '..');
afterAll(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 28 }).trim();
const plan = (lots: Record<string, string>) =>
  `version: 1\nproject: "x"\nprefix: L\nlots:\n${Object.entries(lots).map(([id, s]) => `  - { id: ${id}, title: "t", status: ${s}, estimate: 1, created: 2026-10-01 }`).join('\n')}\n`;

function identite(dir: string) {
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

function ecrirePlan(dir: string, lots: Record<string, string>) {
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  writeFileSync(join(dir, '.cadence/raf.yaml'), plan(lots));
  git(dir, 'add', '.cadence/raf.yaml');
  git(dir, 'commit', '-q', '-m', 'plan: statuts');
}

/** Le vrai historique (objets partagés, rien n'est copié), avec sous HEAD un plan qui fixe le statut des lots : celui du dépôt change. */
function vraiHistorique(lots: Record<string, string>) {
  const dir = join(tempDir(), 'clone');
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', REPO, dir], { stdio: 'pipe' });
  identite(dir);
  git(dir, 'checkout', '-q', '--orphan', 'plan-du-test');
  git(dir, 'read-tree', '--empty');
  ecrirePlan(dir, lots);
  return dir;
}

function depot(lots: Record<string, string>) {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  identite(dir);
  ecrirePlan(dir, lots);
  return { dir, base: git(dir, 'rev-parse', 'HEAD') };
}

function commit(dir: string, sujet: string, fichier: string, texte = sujet) {
  writeFileSync(join(dir, fichier), `${texte}\n`);
  git(dir, 'add', fichier);
  git(dir, 'commit', '-q', '-m', sujet);
  return git(dir, 'rev-parse', 'HEAD');
}

/** `git revert` réel ; avec `titre`, seul le sujet change : même corps, même diff. */
function annuler(dir: string, sha: string, titre?: string) {
  git(dir, 'revert', '--no-edit', sha);
  if (titre) git(dir, 'commit', '-q', '--amend', '-m', titre, '-m', git(dir, 'log', '-1', '--format=%b'));
  return git(dir, 'rev-parse', 'HEAD');
}

const verdict = (dir: string, sha: string, enService?: string) => {
  try {
    checkLotsDone(dir, sha, enService);
    return 'accepté';
  } catch (e) {
    return (e as Error).message;
  }
};

describe('L1361 — une série de reverts : ce qui reste du lot refuse, avec ou sans version en service', () => {
  it('vrai historique de L1290 : refusé du premier à l’avant-dernier revert de code, accepté au dernier', () => {
    const dir = vraiHistorique({ L1290: 'todo' });
    const avant = '9c652c808c16'; // le commit sous le lot
    const entre = '58701e0702c'; // le lot entier, une version qui le porterait déjà
    for (const enService of [undefined, avant, entre]) {
      for (const sha of ['09e364c2551', '445ad0589ea', '37a475add74']) expect(verdict(dir, sha, enService), `${sha} sur ${enService}`).toContain('L1290 (todo)');
      for (const sha of ['17bd7b6764c', '7224d4bda07']) expect(verdict(dir, sha, enService), `${sha} sur ${enService}`).toBe('accepté');
    }
  });

  it('un travail déjà en service, laissé tel quel, ne refuse pas un ajout du lot entièrement annulé au-dessus', () => {
    const { dir } = depot({ L2: 'todo' });
    const servi = commit(dir, 'feat(L2): déjà en service', 'a.txt');
    const ajout = commit(dir, 'fix(L2): ajout', 'b.txt');
    expect(verdict(dir, ajout, servi)).toContain('L2 (todo)');
    expect(verdict(dir, annuler(dir, ajout), servi)).toBe('accepté');
    // sans version en service, ce même travail n'a jamais été accepté
    expect(verdict(dir, 'HEAD')).toContain('L2 (todo)');
  });

  it('le travail d’un lot voisin (L20, sous L2) ne retient pas L2', () => {
    const { dir } = depot({ L2: 'todo', L20: 'todo' });
    commit(dir, 'feat(L20): voisin resté', 'a.txt');
    const travail = commit(dir, 'feat(L2): annulé', 'b.txt');
    expect(verdict(dir, annuler(dir, travail))).toBe('accepté');
  });

  it('le lot voisin que le titre annulé nomme n’est pas retenu : vrai historique, L1118 cité par le sujet de 56a6a1821 (L1117)', () => {
    const dir = vraiHistorique({ L1117: 'done', L1118: 'todo' });
    for (const enService of [undefined, '56a6a1821de^']) expect(verdict(dir, '56a6a1821de', enService && git(dir, 'rev-parse', enService)), String(enService)).toBe('accepté');
  });

  it('le commit d’un autre projet au même numéro (beta:L2) ne compte pas, celui du projet même nommé (x:L2) compte', () => {
    for (const [portee, attendu] of [['beta:L2', /^accepté$/], ['x:L2', /L2 \(todo\)/], ['beta:L2, L2', /L2 \(todo\)/]] as const) {
      const { dir } = depot({ L2: 'todo' });
      commit(dir, `feat(${portee}): resté`, 'b.txt');
      const travail = commit(dir, 'feat(L2): annulé', 'a.txt');
      expect(verdict(dir, annuler(dir, travail)), portee).toMatch(attendu);
    }
    const { dir } = depot({ L2: 'todo' });
    expect(verdict(dir, commit(dir, 'fix:L2 sans espace', 'a.txt'))).toContain('L2 (todo)');
  });

  it('un seul revert de deux commits, dont un déjà en service, fait regarder tout le lot', () => {
    const { dir } = depot({ L2: 'todo' });
    commit(dir, 'feat(L2): resté', 'c.txt');
    const servi = commit(dir, 'feat(L2): en service', 'a.txt');
    const ajout = commit(dir, 'feat(L2): ajout', 'b.txt');
    git(dir, 'revert', '--no-commit', ajout, servi);
    git(dir, 'commit', '-q', '-m', 'Revert "feat(L2): ajout"', '-m', `This reverts commit ${ajout}.`, '-m', `This reverts commit ${servi}.`);
    expect(verdict(dir, 'HEAD', servi)).toContain('L2 (todo)');
  });

  it('un revert sans corps ne dit pas ce qu’il annule : tout le lot est regardé', () => {
    const { dir } = depot({ L2: 'todo' });
    const travail = commit(dir, 'feat(L2): travail', 'a.txt');
    git(dir, 'revert', '--no-edit', travail);
    git(dir, 'commit', '-q', '--amend', '-m', 'Revert "feat(L2): travail"');
    expect(verdict(dir, 'HEAD')).toContain('L2 (todo)');
  });
});

describe('L1361 — une annulation intégrale est reconnue quel que soit son titre', () => {
  it('vrai historique de L851 : « revert(L851): … » annule d3758f92a en entier', () => {
    const dir = vraiHistorique({ L851: 'doing' });
    const avant = git(dir, 'rev-parse', 'd3758f92aa4^');
    expect(verdict(dir, 'd3758f92aa4', avant)).toContain('L851 (doing)');
    expect(verdict(dir, '299fea53913', avant)).toBe('accepté');
  });

  it('même corps et même diff : le titre par défaut de git et les titres conventionnels passent tous', () => {
    for (const titre of [undefined, 'revert(L2): retire le rejeu', 'revert: L2, le rejeu part', 'fix(L2)!: retire le rejeu']) {
      const { dir, base } = depot({ L2: 'doing' });
      const travail = commit(dir, 'fix(L2): le rejeu', 'a.txt');
      const annulation = annuler(dir, travail, titre);
      expect(verdict(dir, annulation, base), String(titre)).toBe('accepté');
      expect(verdict(dir, annulation), String(titre)).toBe('accepté');
    }
  });

  it('un revert conventionnel partiel, ou qui ajoute du code, refuse', () => {
    for (const autre of ['a.txt', 'c.txt']) {
      const { dir, base } = depot({ L2: 'doing' });
      const travail = commit(dir, 'feat(L2): travail', 'a.txt');
      git(dir, 'revert', '--no-commit', travail);
      writeFileSync(join(dir, autre), 'du code neuf\n');
      git(dir, 'add', autre);
      git(dir, 'commit', '-q', '-m', 'revert(L2): retire le travail', '-m', `This reverts commit ${travail}.`);
      expect(verdict(dir, 'HEAD', base), autre).toContain('L2 (doing)');
    }
  });

  it('un corps qui cite seulement le commit, sans l’annuler, refuse', () => {
    const { dir, base } = depot({ L2: 'doing' });
    const travail = commit(dir, 'feat(L2): travail', 'a.txt');
    writeFileSync(join(dir, 'b.txt'), 'b\n');
    git(dir, 'add', 'b.txt');
    git(dir, 'commit', '-q', '-m', 'fix(L2): suite', '-m', `Voir \`This reverts commit ${travail}\`, écrit par git revert.`);
    expect(verdict(dir, 'HEAD', base)).toContain('L2 (doing)');
  });

  it('un travail rétabli (Reapply, ou titre conventionnel) refuse, annulé de nouveau il passe', () => {
    for (const titre of [undefined, 'revert(L2): rétablit le travail']) {
      const { dir, base } = depot({ L2: 'todo' });
      const annulation = annuler(dir, commit(dir, 'feat(L2): travail', 'a.txt'));
      const retabli = annuler(dir, annulation, titre);
      expect(verdict(dir, retabli, base), String(titre)).toContain('L2 (todo)');
      expect(verdict(dir, retabli), String(titre)).toContain('L2 (todo)');
      expect(verdict(dir, annuler(dir, retabli, 'revert(L2): retire de nouveau'), base), String(titre)).toBe('accepté');
    }
  });

  it('git revert d’une annulation au titre conventionnel rétablit le travail : refusé (299fea539 de L851, et dépôt neuf)', () => {
    const { dir, base } = depot({ L2: 'todo' });
    const annulation = annuler(dir, commit(dir, 'feat(L2): travail', 'a.txt'), 'revert(L2): retire le travail');
    const retabli = annuler(dir, annulation);
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('Revert "revert(L2): retire le travail"');
    for (const enService of [undefined, base, annulation]) expect(verdict(dir, retabli, enService), String(enService)).toContain('L2 (todo)');
    expect(verdict(dir, annuler(dir, retabli), base)).toBe('accepté');

    const vrai = vraiHistorique({ L851: 'doing' });
    git(vrai, 'checkout', '-q', '-f', '299fea53913');
    git(vrai, 'revert', '--no-edit', 'HEAD');
    const sha = git(vrai, 'rev-parse', 'HEAD');
    git(vrai, 'checkout', '-q', '-f', 'plan-du-test');
    expect(verdict(vrai, sha, git(vrai, 'rev-parse', 'd3758f92aa4^'))).toContain('L851 (doing)');
  });

  it('un lot non rendu qui annule le travail d’un lot rendu est un changement non relu : refusé', () => {
    const { dir, base } = depot({ L1: 'done', L2: 'doing' });
    const rendu = commit(dir, 'feat(L1): rendu', 'a.txt');
    expect(verdict(dir, annuler(dir, rendu, 'revert(L2): retire le travail de L1'), base)).toContain('L2 (doing)');
  });
});

describe('L1361 — la doc dit la règle de la porte', () => {
  it.each(['docs/fonctionnement.md', 'docs/concepts.md', 'skills/lead/SKILL.md'])('%s : un lot non rendu entièrement annulé passe, quel que soit son statut', (page) => {
    const md = readFileSync(join(REPO, page), 'utf8').replace(/\s+/g, ' ');
    expect(md).toMatch(/not (?:`done`|done),? unless every commit of (?:the|that) lot is reverted under the sha/);
    expect(md).not.toMatch(/A `dropped` lot whose every commit is undone/);
  });
});
