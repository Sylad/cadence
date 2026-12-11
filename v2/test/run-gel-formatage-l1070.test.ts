// L1070/t1 (revue r2, constat 1) : en run, la base de formatage gelée au premier passage restait un fichier non suivi du worktree. Les scénarios du
// rapport, par cadence run : (a) aucun verdict noté, (b) rien ne prévenait le lead et la base partait avec le worktree, (c) le rebase cassait quand la
// base arrivait sur la cible pendant le run, (d) un fichier mal formaté commité hors porte était gelé sans bruit par le lot suivant.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCRIPT } from '../../scripts/analyse.mjs';
import { verdictPour } from '../../scripts/verdicts-porte.mjs';
import { executerRun, repondreRun } from '../src/run/run.js';
import { depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const BASE = '.cadence/analyse/format-ruff.json';
const PATH_AVANT = process.env.PATH;

// Un faux ruff sur le PATH : « Would reformat » pour chaque .py qui contient MAL.
beforeAll(() => {
  const bin = dossierTemp('ruff-');
  writeFileSync(join(bin, 'ruff'), `#!/bin/sh
n=0; for f in $(git ls-files -co --exclude-standard '*.py'); do grep -q MAL "$f" && { echo "Would reformat: $f"; n=1; }; done
exit $n
`);
  chmodSync(join(bin, 'ruff'), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH_AVANT}`;
});
afterAll(() => { process.env.PATH = PATH_AVANT; });

/** Un projet d'avant L1070 : un outil déclaré (base commitée), ruff détecté, `src/vieux.py` mal formaté, pas de base du formatage sur main ; porte : `test`. */
function projet(test = '"true"'): string {
  const repo = depot('true');
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${test}\nanalyse:\n  - { name: lint, command: "echo []", format: eslint-json }\n`);
  writeFileSync(join(repo, 'ruff.toml'), 'line-length = 100\n');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/vieux.py'), 'x=1 # MAL\n');
  execFileSync(process.execPath, [SCRIPT, '--init', '--outil', 'lint'], { cwd: repo });
  git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'projet');
  return repo;
}
const ecrit = (f: string, texte: string) => (cwd: string) => { writeFileSync(join(cwd, f), texte); git(cwd, 'add', '-A'); git(cwd, ...ID, 'commit', '-qm', `feat(L9): ${f}`); };
const GEL = /^analyse : formatage : base gelée au premier passage : format-ruff \(\.cadence\/analyse\/format-ruff\.json\) — 1 fichier\(s\) non formaté\(s\) à main[^,]*, l'existant passe$/;

describe('cadence run : la base de formatage gelée au premier passage est commitée par le run avant sa porte (L1070/t1)', () => {
  it('(a) et (b) : premier run après la montée de version — intégré, verdict noté au sha intégré, base versionnée sur la cible, ligne au journal et au détail ; le lot suivant ne re-gèle rien', () => {
    const repo = projet(), { l, out } = io();
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n')]), out });
    expect(e.etat).toBe('integre');
    // (a) la porte a jugé un arbre égal au commit : verdict noté, vert, au sha intégré
    expect(l.join('\n')).not.toContain('aucun verdict noté');
    expect(verdictPour(repo, git(repo, 'rev-parse', 'main'))?.code).toBe(0);
    // la base est sur la cible, dans un commit du lot fait par le run, seule
    expect(JSON.parse(git(repo, 'show', `main:${BASE}`))).toEqual({ 'src/vieux.py|format': 1 });
    expect(git(repo, 'log', '-1', '--format=%s', 'main')).toBe(`chore(L9): gèle la base de formatage au premier passage (cadence run ${e.id})`);
    expect(git(repo, 'show', '--name-only', '--format=', 'main')).toBe(BASE);
    // (b) le lead est prévenu : la ligne de l'analyse une fois au journal, et au détail avec le commit du run
    expect(l.filter((x) => GEL.test(x))).toHaveLength(1);
    const detail = (e.detail ?? '').split('\n');
    expect(detail.filter((x) => GEL.test(x.replace(/ — à relire$/, '')) && x.endsWith(' — à relire'))).toHaveLength(1);
    expect(detail).toContain(`base de formatage gelée au premier passage, commitée par le run avant la porte (L1070) : commit ${git(repo, 'rev-parse', '--short', 'main')}`);
    expect(e.detail).not.toContain('run.regenerate'); // ce n'est pas une régénération déclarée

    // le lot suivant part d'une cible qui a sa base : un seul commit (le sien), aucune ligne de gel
    const suivant = io(), avant = git(repo, 'rev-parse', 'main');
    const e2 = executerRun({ repo, demande: 'Ajoute c', lot: 'L9', exec: fauxClaude([ecrit('src/c.py', 'w = 4\n')]), out: suivant.out });
    expect(e2.etat).toBe('integre');
    expect(git(repo, 'rev-list', '--count', `${avant}..main`)).toBe('1');
    expect(suivant.l.join('\n')).not.toContain('base gelée');
    expect(suivant.l.join('\n')).not.toContain('aucun verdict noté');
    expect(e2.detail).toBe('');
  });

  it('le gel est la mesure du départ : un fichier mal formaté ajouté par la session rougit la porte, rien n\'est intégré', () => {
    const repo = projet(), { out } = io();
    const e = executerRun({ repo, demande: 'Ajoute n', lot: 'L9', exec: fauxClaude([ecrit('src/neuf.py', 'z=3 # MAL\n'), () => {}]), out });
    expect(e.etat).toBe('porte-rouge');
    expect(e.detail).toContain('src/neuf.py|format : 0 → 1');
    expect(git(repo, 'ls-tree', '-r', '--name-only', 'main')).not.toContain('format-ruff.json');
  });

  it('(c) la base arrive sur la cible pendant la porte du run : le commit de gel est retiré, le rebase passe sans conflit, la porte rejouée juge contre la base de la cible', () => {
    // au premier passage de la porte, le lead commite la base sur main (même mesure, autre écriture : un ajout des deux côtés serait un conflit)
    const lead = (repo: string) => `( test -f ${repo}/../avance || { touch ${repo}/../avance && mkdir -p ${repo}/.cadence/analyse `
      + `&& printf '{"src/vieux.py|format":1}' > ${repo}/${BASE} && git -C ${repo} add ${BASE} && git -C ${repo} ${ID.join(' ')} commit -qm 'chore: base du formatage'; } )`;
    const repo = projet();
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(lead(repo))}\nanalyse:\n  - { name: lint, command: "echo []", format: eslint-json }\n`);
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n')]), out });
    expect(e.etat).toBe('integre');
    expect(e.conflits).toBeUndefined();
    expect(l.join('\n')).toContain('main a avancé pendant la porte : rebase et porte rejouée (2/3)');
    // la base de la cible est celle du lead, le commit de gel du run n'est plus dans l'histoire, rien n'en est dit au détail
    expect(git(repo, 'show', `main:${BASE}`)).toBe('{"src/vieux.py|format":1}');
    expect(git(repo, 'log', '--format=%s', 'main')).not.toContain('gèle la base');
    expect(e.detail).not.toContain('commitée par le run');
    expect(verdictPour(repo, git(repo, 'rev-parse', 'main'))?.code).toBe(0);
  });

  it('L1076 : un hook refuse le commit de gel, la porte écrit la base non suivie et la cible la reçoit pendant la porte : la base non suivie est retirée, le rebase passe, le lot s\'intègre', () => {
    // le hook du dépôt (partagé avec le worktree) refuse la base dans un worktree, la laisse passer dans l'arbre principal (le lead)
    const lead = (repo: string) => `( test -f ${repo}/../avance || { touch ${repo}/../avance && mkdir -p ${repo}/.cadence/analyse `
      + `&& printf '{"src/vieux.py|format":1}' > ${repo}/${BASE} && git -C ${repo} add ${BASE} && git -C ${repo} ${ID.join(' ')} commit -qm 'chore: base du formatage'; } )`;
    const repo = projet();
    writeFileSync(join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\ncase "$(git rev-parse --git-dir)" in */worktrees/*) '
      + 'git diff --cached --name-only | grep -q format-ruff && { echo "hook : pas de base ici" >&2; exit 1; } ;; esac\nexit 0\n');
    chmodSync(join(repo, '.git/hooks/pre-commit'), 0o755);
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(lead(repo))}\nanalyse:\n  - { name: lint, command: "echo []", format: eslint-json }\n`);
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n'), () => {}]), out });
    const journal = l.join('\n');
    expect(journal).toContain('base de formatage gelée NON commitée avant la porte (L1070)');
    expect(journal).toContain('hook : pas de base ici');
    expect(e.conflits, journal).toBeUndefined();
    expect(e.etat, journal).toBe('integre');
    expect(l.filter((x) => x.startsWith('base de formatage non suivie retirée avant le rebase (L1076) : .cadence/analyse/format-ruff.json — '))).toEqual([
      expect.stringMatching(/ — [0-9a-f]{7} la porte déjà, versionnée, identique$/)]); // même mesure écrite autrement (revue r1 de L1076)
    // la base de la cible reste celle du lead ; aucun commit de gel du run ; la porte rejouée a jugé le sha intégré
    expect(git(repo, 'show', `main:${BASE}`)).toBe('{"src/vieux.py|format":1}');
    expect(git(repo, 'log', '--format=%s', 'main')).not.toContain('gèle la base');
    expect(git(repo, 'log', '-1', '--format=%s', 'main')).toBe('feat(L9): src/b.py');
    expect(verdictPour(repo, git(repo, 'rev-parse', 'main'))?.code).toBe(0);
  });

  // Revue r1 de L1076 : le cas ci-dessus passe par l'avance disjointe ; quand la cible touche aussi cadence.yaml (ou un fichier du run), seul le rebase de
  // `rebaser` reste, et c'est lui qui doit retirer la base. `extra` : ce que le lead commite en plus de la base, dans l'arbre principal.
  const refusEtBase = (extra: (repo: string) => string) => {
    const lead = (repo: string) => `( test -f ${repo}/../avance || { touch ${repo}/../avance && mkdir -p ${repo}/.cadence/analyse `
      + `&& printf '{"src/vieux.py|format":1}' > ${repo}/${BASE} && ${extra(repo)} && git -C ${repo} add -A && git -C ${repo} ${ID.join(' ')} commit -qm 'chore: base et plus'; } )`;
    const repo = projet();
    writeFileSync(join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\ncase "$(git rev-parse --git-dir)" in */worktrees/*) '
      + 'git diff --cached --name-only | grep -q format-ruff && { echo "hook : pas de base ici" >&2; exit 1; } ;; esac\nexit 0\n');
    chmodSync(join(repo, '.git/hooks/pre-commit'), 0o755);
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(lead(repo))}\nanalyse:\n  - { name: lint, command: "echo []", format: eslint-json }\n`);
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    return repo;
  };

  it('L1076 r1 : la cible reçoit la base ET touche cadence.yaml pendant la porte : pas d\'avance disjointe, le rebase de la boucle retire la base, le lot s\'intègre', () => {
    const repo = refusEtBase((r) => `printf '# le lead\\n' >> ${r}/cadence.yaml`);
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n'), () => {}]), out });
    const journal = l.join('\n');
    expect(journal).toContain('base de formatage gelée NON commitée avant la porte (L1070)');
    expect(e.cible_avancee, journal).toBeUndefined(); // pas le chemin disjoint
    expect(journal).toContain('main a avancé pendant la porte : rebase et porte rejouée (2/3)');
    expect(e.conflits, journal).toBeUndefined();
    expect(e.etat, journal).toBe('integre');
    expect(l.filter((x) => x.startsWith(`base de formatage non suivie retirée avant le rebase (L1076) : ${BASE} — `))).toEqual([
      expect.stringMatching(/ — [0-9a-f]{7} la porte déjà, versionnée, identique$/)]);
    expect(git(repo, 'show', `main:${BASE}`)).toBe('{"src/vieux.py|format":1}');
    expect(git(repo, 'show', 'main:cadence.yaml')).toContain('# le lead');
    expect(git(repo, 'log', '-1', '--format=%s', 'main')).toBe('feat(L9): src/b.py');
  });

  it('L1076 r1 (second avis) : un report.json non suivi bloque aussi le rebase : rien n\'est intégré et la base du worktree est remise telle quelle, dite au journal', () => {
    // le lead commite la base et report.json ; la porte du worktree laisse son propre report.json, non suivi : git refuse le checkout pour lui
    const repo = refusEtBase((r) => `echo cible > ${r}/report.json`);
    const yaml = (r: string) => `( [ "$(pwd -P)" = "$(cd ${r} && pwd -P)" ] || echo local > report.json ) && `;
    writeFileSync(join(repo, 'cadence.yaml'), readFileSync(join(repo, 'cadence.yaml'), 'utf8').replace('test: "', `test: "${yaml(repo).replace(/"/g, '\\"')}`));
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte : report.json');
    // Revue r3 (majeur) : la session de conflit lancée après ce rebase refusé tournait sur un worktree SANS la base (rendue seulement après elle).
    const { l, out } = io(), vue: (string | null)[] = [];
    const lit = (cwd: string) => { vue.push(existsSync(join(cwd, BASE)) ? readFileSync(join(cwd, BASE), 'utf8') : null); out('<session de conflit>'); };
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n'), lit]), out });
    const journal = l.join('\n');
    expect(e.etat, journal).toBe('conflit');
    expect(e.conflits?.map((c) => c.fichiers), journal).toEqual([[]]); // refusé sans conflit : c'est bien la session de conflit qui a tourné
    expect(vue.map((v) => v && JSON.parse(v)), journal).toEqual([{ 'src/vieux.py|format': 1 }]); // elle lit la base, entière
    expect(vue[0]).not.toBe('{"src/vieux.py|format":1}'); // la sienne (écrite par la porte), pas celle de la cible
    const dite = l.indexOf(`base de formatage non suivie remise en place (L1076) : ${BASE} — le rebase n'a pas abouti`);
    expect(dite, journal).toBeGreaterThanOrEqual(0);
    expect(dite).toBeLessThan(l.indexOf('<session de conflit>')); // rendue et dite AVANT que la session parte
    expect(git(repo, 'log', '--format=%s', 'main')).not.toContain('feat(L9): src/b.py');
    const retraits = l.filter((x) => x.startsWith(`base de formatage non suivie retirée avant le rebase (L1076) : ${BASE}`));
    const remises = l.filter((x) => x === `base de formatage non suivie remise en place (L1076) : ${BASE} — le rebase n'a pas abouti`);
    expect(retraits.length, journal).toBeGreaterThan(0);
    expect(remises, journal).toHaveLength(retraits.length); // chaque retrait suivi d'un rebase raté est rendu
    expect(git(e.worktree, 'status', '--porcelain', '--untracked-files=all').split('\n').sort()).toEqual([`?? ${BASE}`, '?? report.json']);
    expect(JSON.parse(readFileSync(join(e.worktree, BASE), 'utf8'))).toEqual({ 'src/vieux.py|format': 1 });
  });

  it('L1076 r3 : vrai conflit (rebase en cours) : la session de conflit voit la base de la cible, rien n\'est rendu par-dessus ; résolu, le lot s\'intègre', () => {
    const repo = refusEtBase((r) => `echo 'y = 3' > ${r}/src/b.py`); // la cible ajoute le même fichier que le run : conflit d'ajout
    const { l, out } = io(), vue: (string | null)[] = [];
    const resout = (cwd: string) => {
      vue.push(existsSync(join(cwd, BASE)) ? readFileSync(join(cwd, BASE), 'utf8') : null);
      writeFileSync(join(cwd, 'src/b.py'), 'y = 2\ny = 3\n'); git(cwd, 'add', 'src/b.py');
      execFileSync('git', [...ID, 'rebase', '--continue'], { cwd, env: { ...process.env, GIT_EDITOR: 'true' } });
    };
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n'), resout, () => {}]), out });
    const journal = l.join('\n');
    expect(e.conflits?.map((c) => [c.fichiers, c.resolu]), journal).toEqual([[['src/b.py'], true]]);
    expect(vue, journal).toEqual(['{"src/vieux.py|format":1}']); // celle de la cible, que le rebase en cours a posée
    expect(journal).not.toContain('remise en place');
    expect(e.etat, journal).toBe('integre');
    expect(git(repo, 'show', `main:${BASE}`)).toBe('{"src/vieux.py|format":1}');
  });

  // Revue r2 de L1076 (second avis, majeur) : après un rebase PASSÉ, la copie mise de côté restait ; la cible supprimait la base pendant la porte suivante,
  // le rebase disjoint appliquait la suppression, puis le rebase d'après ressuscitait la vieille base en disant « le rebase n'a pas abouti ».
  it('L1076 r2 : la cible reçoit la base (rebase passé), puis la supprime pendant la porte suivante : la base mise de côté n\'est pas ressuscitée, rien n\'est dit « remis »', () => {
    const repo = refusEtBase((r) => `printf '# le lead\\n' >> ${r}/cadence.yaml`);
    // second passage de la porte : le lead retire la base de la cible, par un commit disjoint des fichiers du run
    const retire = `( test ! -f ${repo}/../avance || test -f ${repo}/../avance2 || { touch ${repo}/../avance2 && git -C ${repo} rm -q ${BASE} && git -C ${repo} ${ID.join(' ')} commit -qm 'chore: sans base'; } )`;
    const yaml = readFileSync(join(repo, 'cadence.yaml'), 'utf8');
    writeFileSync(join(repo, 'cadence.yaml'), yaml.replace('test: "', `test: "${retire.replace(/"/g, '\\"')} && `));
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).not.toBe(yaml);
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte : puis la base est retirée');
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n'), () => {}]), out });
    const journal = l.join('\n');
    expect(l.filter((x) => x.startsWith(`base de formatage non suivie retirée avant le rebase (L1076) : ${BASE} — `)), journal).toHaveLength(1); // le premier rebase l'a mise de côté
    expect(e.cible_avancee?.map((a) => a.fichiers), journal).toEqual([[BASE]]); // la suppression est passée par l'avance disjointe
    expect(journal).not.toContain('remise en place'); // aucun rebase n'a échoué : le dire serait faux
    expect(e.etat, journal).toBe('integre');
    expect(git(repo, 'ls-tree', '-r', '--name-only', 'main')).not.toContain('format-ruff.json'); // la cible a retiré la base : elle n'y revient pas
    expect(git(repo, 'log', '-1', '--format=%s', 'main')).toBe('feat(L9): src/b.py');
  });

  // Revue r2 de L1076 (second avis, majeur) : une coupure après le retrait et avant le rebase laissait la base dans la copie ; `--reponse` relançait la
  // session avant toute remise, et la session lisait un worktree sans sa base (ENOENT).
  it('L1076 r2 : run coupé entre le retrait et le rebase, puis --reponse : la base est rendue AVANT la session reprise, qui la lit ; le run finit intégré', () => {
    const repo = refusEtBase(() => 'true');
    const { l, out } = io();
    const coupure = (x: string) => { out(x); if (x.startsWith('base de formatage non suivie retirée avant le rebase (L1076)')) throw new Error('coupure simulée après le retrait'); };
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n')]), out: coupure });
    expect(e.etat, l.join('\n')).toBe('echec');
    expect(e.detail).toContain('coupure simulée');
    expect(existsSync(join(e.worktree, BASE))).toBe(false); // l'état laissé par la coupure : la base est dans la copie, pas dans le worktree
    const reprise = io(), vue: (string | null)[] = [];
    const lit = (cwd: string) => { vue.push(existsSync(join(cwd, BASE)) ? readFileSync(join(cwd, BASE), 'utf8') : null); reprise.out('<session reprise>'); };
    const e2 = repondreRun(e.id, repo, 'reprends', { exec: fauxClaude([lit]), out: reprise.out });
    const journal = reprise.l.join('\n');
    expect(vue.map((v) => v && JSON.parse(v)), journal).toEqual([{ 'src/vieux.py|format': 1 }]); // la session reprise lit la base, entière
    const remise = reprise.l.indexOf(`base de formatage non suivie remise en place (L1076) : ${BASE} — le rebase n'a pas abouti`);
    expect(remise, journal).toBeGreaterThanOrEqual(0);
    expect(remise).toBeLessThan(reprise.l.indexOf('<session reprise>')); // dite avant que la session parte
    expect(e2.etat, journal).toBe('integre');
    expect(git(repo, 'show', `main:${BASE}`)).toBe('{"src/vieux.py|format":1}');
    expect(git(repo, 'log', '-1', '--format=%s', 'main')).toBe('feat(L9): src/b.py');
  });

  it('la cible avance pendant la porte sur un fichier que le run ne touche pas : le gel est refait sur le nouveau départ (chemin du rebase, pas l\'avance disjointe)', () => {
    // sans base sur la cible, l'existant du nouveau départ passe encore (premier passage) : le fichier du lead, mal formaté, est gelé avec le reste
    const lead = (repo: string) => `( test -f ${repo}/../avance || { touch ${repo}/../avance && echo 'h=0 # MAL' > ${repo}/src/hors.py `
      + `&& git -C ${repo} add src/hors.py && git -C ${repo} ${ID.join(' ')} commit -qm 'hors porte'; } )`;
    const repo = projet();
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(lead(repo))}\nanalyse:\n  - { name: lint, command: "echo []", format: eslint-json }\n`);
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n'), () => {}]), out });
    expect(e.etat).toBe('integre');
    expect(l.join('\n')).toContain('main a avancé pendant la porte : rebase et porte rejouée (2/3)');
    expect(e.cible_avancee).toBeUndefined();
    expect(JSON.parse(git(repo, 'show', `main:${BASE}`))).toEqual({ 'src/hors.py|format': 1, 'src/vieux.py|format': 1 });
    expect(git(repo, 'log', '--format=%s', 'main').split('\n').filter((x) => x.includes('gèle la base'))).toHaveLength(1);
  });

  it('(d) après le premier run, un fichier mal formaté commité hors porte sur la cible n\'est plus gelé sans bruit : la porte du lot suivant le nomme', () => {
    const repo = projet();
    expect(executerRun({ repo, demande: 'Ajoute b', lot: 'L9', exec: fauxClaude([ecrit('src/b.py', 'y = 2\n')]), out: io().out }).etat).toBe('integre');
    writeFileSync(join(repo, 'src/hors.py'), 'h=0 # MAL\n');
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'hors porte');
    const e = executerRun({ repo, demande: 'Ajoute c', lot: 'L9', exec: fauxClaude([ecrit('src/c.py', 'w = 4\n'), () => {}]), out: io().out });
    expect(e.etat).toBe('porte-rouge');
    expect(e.detail).toContain('src/hors.py|format : 0 → 1');
  });
});
