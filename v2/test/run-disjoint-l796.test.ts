// L796 (2) (issue #70 du compte pro) : la branche cible avance pendant la porte par des commits sur des fichiers que le run ne touche pas (le lead
// commite son plan ou une doc, ce que L796 (1) lui permet désormais) : le run se rebase. Revue r1 (M1) : « disjoint » ne compare que des chemins, un
// test, un module importé ou un manifeste arrivés changent ce que la porte juge ; la porte est donc rejouée sur le sha rebasé, sans compter parmi les
// trois rebases de L723 (un commit disjoint ne rend plus le lot). Seuls des commits du plan, du registre des demandes ou des connaissances du
// projet (L1266), que la porte ne lit pas, laissent intégrer sans la rejouer. Un vrai chevauchement garde le chemin de L723 (porte rejouée, conflit rendu).
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
function porte(repo: string, pendant: string, suite = ''): string {
  const compte = join(repo, '..', 'porte.compte');
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt && echo x >> ${compte} && ${pendant}\n${suite}`);
  git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'porte');
  return compte;
}
const passages = (compte: string) => (existsSync(compte) ? readFileSync(compte, 'utf8').split('\n').filter(Boolean).length : 0);
/** Commande shell : le lead commite `fichiers` sur main (dossiers créés), en un commit. */
const lead = (repo: string, fichiers: string[]) => `{ ${fichiers.map((f) => `mkdir -p "$(dirname ${repo}/${f})" && echo '# lead' >> ${repo}/${f}`).join(' && ')} `
  + `&& git -C ${repo} add ${fichiers.join(' ')} && git -C ${repo} ${ID.join(' ')} commit -qm 'lead ${fichiers.join(' ')}'; }`;
/** Commande shell de la porte : aux `n` premiers passages seulement, le lead commite `fichiers` sur main. */
const nFois = (repo: string, n: number, ...fichiers: string[]) => `( c=$(cat ${repo}/../avances 2>/dev/null || echo 0); test "$c" -ge ${n} `
  + `|| { echo $((c + 1)) > ${repo}/../avances && ${lead(repo, fichiers)}; } )`;
const uneFois = (repo: string, ...fichiers: string[]) => nFois(repo, 1, ...fichiers);

describe('cadence run : la cible avance pendant la porte sur des fichiers disjoints (L796)', () => {
  it('commits du plan et du registre seuls : rebase puis avance rapide, porte jouée une seule fois, le détail le dit', () => {
    const repo = depot(), compte = porte(repo, uneFois(repo, '.cadence/raf.yaml', 'docs/plan/L1.md', '.cadence/demandes/D-1.json')), { l, out } = io();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(passages(compte)).toBe(1);
    expect(git(repo, 'log', '--format=%s', '-2')).toBe('ajoute fait.txt\nlead .cadence/raf.yaml docs/plan/L1.md .cadence/demandes/D-1.json');
    expect(e.detail).toMatch(/main a avancé pendant la porte sur des fichiers que le run ne touche pas \(1 commit : [^)]*raf\.yaml[^)]*\) : rebasé, intégré sans rejouer la porte, qui a jugé [0-9a-f]{7} : ils ne touchent que le plan, le registre des demandes ou les connaissances du projet, que la porte ne lit pas/);
    expect(e.cible_avancee?.map((a) => a.plan_seul)).toEqual([true]);
    expect(l.join('\n')).not.toMatch(/porte rejouée/);
    expect(e.detail).not.toMatch(/pre-push/);
  });

  it('chaque porte voit main avancer sur le plan : intégré après une seule porte, jamais refus-integration', () => {
    const repo = depot(), compte = porte(repo, `( ${lead(repo, ['.cadence/raf.yaml'])} )`);
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(passages(compte)).toBe(1);
  });

  it('M1 : un commit disjoint hors du plan (un module que la porte lit) : rebase, porte rejouée sur le sha rebasé, hors du compte des rebases de L723', () => {
    const repo = depot(), compte = porte(repo, uneFois(repo, 'src/b.ts')), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(passages(compte)).toBe(2);
    expect(git(repo, 'log', '--format=%s', '-2')).toBe('ajoute fait.txt\nlead src/b.ts');
    expect(e.detail).toMatch(/main a avancé pendant la porte sur des fichiers que le run ne touche pas \(1 commit : src\/b\.ts\) : rebasé, porte rejouée sur le sha rebasé \(L796\)/);
    expect(e.detail).not.toMatch(/sans rejouer la porte|pre-push/);
    expect(l.join('\n')).not.toMatch(/\(2\/3\)/); // pas un rebase de L723
  });

  it('plusieurs avances successives hors du plan : une porte rejouée par avance, intégré, chaque avance au détail', () => {
    const repo = depot(), compte = porte(repo, nFois(repo, 4, 'src/b.ts'));
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(e.etat).toBe('integre'); // 4 avances : au-delà des 3 rebases de L723, le lot n'est pas rendu
    expect(passages(compte)).toBe(5);
    expect(e.cible_avancee?.length).toBe(4);
    expect(e.detail.match(/porte rejouée sur le sha rebasé/g)?.length).toBe(4);
  });

  it('DISJOINTS_MAX atteint : la cible qui avance sans fin finit par le chemin de L723, refus-integration après 3 rebases', () => {
    const repo = depot(), compte = porte(repo, `( ${lead(repo, ['src/b.ts'])} )`), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('refus-integration');
    expect(e.cible_avancee?.length).toBe(10);
    expect(passages(compte)).toBe(13); // 1 + 10 portes rejouées après rebase disjoint + 2 rebases de L723
    expect(l.join('\n')).toMatch(/rebase et porte rejouée \(3\/3\)/);
    expect(e.detail).toMatch(/main a encore avancé après 3 rebases/);
  });

  it('cadence.yaml changé sur main pendant la porte : pas disjoint (la porte a changé), porte rejouée comme en L723', () => {
    const repo = depot(), compte = porte(repo, uneFois(repo, 'cadence.yaml'));
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(passages(compte)).toBe(2);
    expect(e.cible_avancee).toBeUndefined();
  });

  it('run à commit de régénération (L781) : même un commit du plan seul repasse par L723 (régénération rejouée, porte rejouée)', () => {
    const repo = depot(), compte = porte(repo, uneFois(repo, '.cadence/raf.yaml'), 'run:\n  regenerate:\n    - { command: "date +%s%N > gen.txt" }\n'), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(passages(compte)).toBe(2);
    expect(e.cible_avancee).toBeUndefined();
    expect(l.join('\n')).toMatch(/rebase et porte rejouée \(2\/3\)/);
  });
});

// L1266 (issue #99 du compte pro) : le lead commite le piège d'une revue dans .cadence/connaissances.md, seul (ccde079f4 de ce dépôt, « plan: piège vécu
// de la revue L1149 ») ou avec le plan (skills/lead/SKILL.md) ; chaque commit de ce genre rejouait la porte. PIEGE est la ligne ajoutée par ccde079f4.
const CONNAISSANCES = '.cadence/connaissances.md';
const PIEGE = '- Les refus du hook pre-push sont préfixés « raf: » (src/cli/gates.ts:275) : un faux hook de test sans ce préfixe masque toute lecture ancrée en début de ligne (revue L1149, 12-12).';
/** Un dépôt qui a déjà ses connaissances (commitées avec cadence.yaml par `porte`) ; le lead y ajoute ensuite une ligne. */
function depotConnaissances(): string {
  const repo = depot();
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, CONNAISSANCES), `# Connaissances du projet\n${PIEGE}\n`);
  return repo;
}

describe('cadence run : un commit des connaissances du projet ne rejoue pas la porte (L1266)', () => {
  for (const [cas, fichiers] of [['seul', [CONNAISSANCES]], ['avec le plan', [CONNAISSANCES, '.cadence/raf.yaml']]] as const) {
    it(`${CONNAISSANCES} ${cas} : une seule porte, intégré, le détail nomme les connaissances`, () => {
      const repo = depotConnaissances(), compte = porte(repo, uneFois(repo, ...fichiers)), { l, out } = io();
      const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('fait.txt')]), out });
      expect(e.etat).toBe('integre');
      expect(passages(compte)).toBe(1);
      expect(e.cible_avancee?.map((a) => [[...a.fichiers].sort(), a.plan_seul])).toEqual([[[...fichiers].sort(), true]]);
      expect(git(repo, 'log', '--format=%s', '-2')).toBe(`ajoute fait.txt\nlead ${fichiers.join(' ')}`);
      expect(readFileSync(join(repo, CONNAISSANCES), 'utf8')).toBe(`# Connaissances du projet\n${PIEGE}\n# lead\n`);
      expect(e.detail).toMatch(/rebasé, intégré sans rejouer la porte, qui a jugé [0-9a-f]{7} : ils ne touchent que le plan, le registre des demandes ou les connaissances du projet, que la porte ne lit pas/);
      expect(l.join('\n')).not.toMatch(/porte rejouée/);
    });
  }

  for (const autre of ['src/b.ts', `${CONNAISSANCES}.bak`, '.cadence/autre/connaissances.md', 'docs/v2/connaissances.md']) {
    it(`${CONNAISSANCES} avec ${autre} : la porte est rejouée`, () => {
      const repo = depotConnaissances(), compte = porte(repo, uneFois(repo, CONNAISSANCES, autre));
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
      expect(e.etat).toBe('integre');
      expect(passages(compte)).toBe(2);
      expect(e.cible_avancee?.map((a) => a.plan_seul)).toEqual([false]);
      expect(e.detail).not.toMatch(/sans rejouer la porte/);
    });
  }

  it('main avance encore, sur du code, entre la lecture des connaissances arrivées et l\'avance rapide : la porte est rejouée', () => {
    const repo = depotConnaissances(), compte = porte(repo, uneFois(repo, CONNAISSANCES)), fait = join(repo, '..', 'pendant-rebase');
    // post-rewrite : git le joue à la fin du rebase du run, donc après la lecture de main et avant l'avance rapide
    const hooks = join(repo, '.git', 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'post-rewrite'), `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX\n[ -f ${fait} ] && exit 0\ntouch ${fait}\n${lead(repo, ['src/b.ts'])}\n`);
    chmodSync(join(hooks, 'post-rewrite'), 0o755);
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(existsSync(fait)).toBe(true);
    expect(e.etat).toBe('integre');
    expect(e.cible_avancee?.map((a) => [a.fichiers, a.plan_seul])).toEqual([[[CONNAISSANCES], true], [['src/b.ts'], false]]);
    expect(passages(compte)).toBe(2);
  });
});

// Revue de L1266 (second avis Codex, défaut 1, .cadence/revues/cadence-L1266.md) : le lead commite les connaissances avec un fichier ajouté par erreur,
// puis le retire dans un second commit. Le diff net entre les deux têtes ne montre que les connaissances ; la porte n'a pourtant pas jugé le commit mixte.
describe('cadence run : plan seul se lit sur chaque commit arrivé, pas sur le diff net (revue de L1266)', () => {
  /** Le lead fait deux commits de suite pendant la première porte : `premier`, puis `second` (commande shell qui prépare l'index) sous le sujet « second ». */
  const deuxCommits = (repo: string, premier: string[], second: string) => `( test -f ${repo}/../deux || { touch ${repo}/../deux && ${lead(repo, premier)} `
    + `&& ${second} && git -C ${repo} ${ID.join(' ')} commit -qm second; } )`;

  for (const autre of ['b.ts', 'src/b.ts']) {
    it(`${CONNAISSANCES} commité avec ${autre}, retiré au commit suivant : la porte est rejouée, le détail nomme ${autre}`, () => {
      const repo = depotConnaissances(), compte = porte(repo, deuxCommits(repo, [CONNAISSANCES, autre], `git -C ${repo} rm -q ${autre}`));
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
      expect(git(repo, 'log', '--format=%s', '-3')).toBe(`ajoute fait.txt\nsecond\nlead ${CONNAISSANCES} ${autre}`);
      expect(git(repo, 'diff', '--name-only', 'HEAD~3', 'HEAD~1')).toBe(CONNAISSANCES); // le diff net cache le fichier retiré
      expect(e.etat).toBe('integre');
      expect(passages(compte)).toBe(2);
      expect(e.cible_avancee?.map((a) => [a.commits, [...a.fichiers].sort(), a.plan_seul])).toEqual([[2, [CONNAISSANCES, autre].sort(), false]]);
      expect(e.detail).toContain(`(2 commits : ${[CONNAISSANCES, autre].sort().join(', ')}) : rebasé, porte rejouée sur le sha rebasé (L796)`);
      expect(e.detail).not.toMatch(/sans rejouer la porte/);
      expect(existsSync(join(repo, autre))).toBe(false);
    });
  }

  it('deux commits de suite, connaissances puis plan : toujours une seule porte', () => {
    const repo = depotConnaissances(), compte = porte(repo, deuxCommits(repo, [CONNAISSANCES], `echo x >> ${repo}/.cadence/raf.yaml && git -C ${repo} add .cadence/raf.yaml`));
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(passages(compte)).toBe(1);
    expect(e.cible_avancee?.map((a) => [a.commits, [...a.fichiers].sort(), a.plan_seul])).toEqual([[2, [CONNAISSANCES, '.cadence/raf.yaml'].sort(), true]]);
  });

  it('un commit des connaissances annulé par le suivant (diff net vide) : une seule porte', () => {
    const repo = depotConnaissances(), compte = porte(repo, deuxCommits(repo, [CONNAISSANCES], `git -C ${repo} revert --no-commit HEAD`));
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(passages(compte)).toBe(1);
    expect(e.cible_avancee?.map((a) => [a.commits, a.fichiers, a.plan_seul])).toEqual([[2, [CONNAISSANCES], true]]);
  });

  // Relecture de cette passe (sous-agent, 30-12), défaut 1 : `git log -m` listait un merge contre son second parent, donc des fichiers de main
  // antérieurs à la porte (ici le cadence.yaml de `porte`) comme s'ils arrivaient.
  it('les connaissances arrivent par un merge d\'une branche partie avant d\'autres commits de main : une seule porte, seul ce fichier est nommé', () => {
    const repo = depotConnaissances();
    git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'connaissances'); git(repo, 'branch', 'cote');
    writeFileSync(join(repo, 'ancien.ts'), 'x'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'ancien sur main');
    git(repo, 'checkout', '-q', 'cote'); writeFileSync(join(repo, CONNAISSANCES), `# Connaissances du projet\n${PIEGE}\n- autre\n`);
    git(repo, ...ID, 'commit', '-qam', 'cote: connaissances'); git(repo, 'checkout', '-q', 'main');
    const compte = porte(repo, `( test -f ${repo}/../deux || { touch ${repo}/../deux && git -C ${repo} ${ID.join(' ')} merge -q --no-ff -m merge cote; } )`);
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(git(repo, 'log', '--format=%s', '-2')).toBe('ajoute fait.txt\nmerge');
    expect(e.etat).toBe('integre');
    expect(e.cible_avancee?.map((a) => [a.commits, a.fichiers, a.plan_seul])).toEqual([[2, [CONNAISSANCES], true]]);
    expect(passages(compte)).toBe(1);
  });

  // Relecture de cette passe, défaut 2 : un fichier du run, ou cadence.yaml, commité puis retiré par le commit suivant était dit « fichiers que le
  // run ne touche pas ». Ce n'est pas une avance disjointe : chemin de L723 (rebase, porte rejouée), sans `cible_avancee`.
  for (const [cas, premier, second] of [
    ['un fichier que le run crée (fait.txt), commité avec les connaissances', [CONNAISSANCES, 'fait.txt'], (r: string) => `git -C ${r} rm -q fait.txt`],
    ['cadence.yaml changé', ['cadence.yaml'], (r: string) => `git -C ${r} revert --no-commit HEAD`],
  ] as const) {
    it(`${cas}, puis retiré au commit suivant : pas une avance disjointe, porte rejouée par le chemin de L723`, () => {
      const repo = depotConnaissances(), compte = porte(repo, deuxCommits(repo, [...premier], second(repo))), { l, out } = io();
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
      expect(git(repo, 'log', '--format=%s', '-3')).toBe(`ajoute fait.txt\nsecond\nlead ${premier.join(' ')}`);
      expect(e.etat).toBe('integre');
      expect(passages(compte)).toBe(2);
      expect(e.cible_avancee).toBeUndefined();
      expect(l.join('\n')).toMatch(/rebase et porte rejouée \(2\/3\)/);
      expect(`${e.detail}\n${l.join('\n')}`).not.toMatch(/fichiers que le run ne touche pas/);
    });
  }
});
