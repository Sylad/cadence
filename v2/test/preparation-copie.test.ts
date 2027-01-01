// scripts/preparation-copie.mjs dans un cadence run : porte.gate.install jouée dans le worktree, une fois, avant la première porte.
// Cas vécu (L1377 au plan, .cadence/raf.yaml : « vécu 01-01 : maritime UXW-58 et Q-QC1/a-part-1, porte rouge sans rapport avec le lot ») : trois suites
// sorties en code 127, « outil introuvable, worktree non préparé », et une passe de correction ouverte. Les trois suites sont ici trois parties de porte.test
// qui appellent un outil que seule l'installation pose ; le code 127 est celui du vrai shell, rien n'est simulé.
// Quand ce fichier tourne : la porte rapide d'un lot qui touche le module, la suite entière de la porte de fin, et la CI, avant l'arrivée sur main.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { ligneSansOutil, preparerRun, sansOutil } from '../../scripts/preparation-copie.mjs';
import { commite, depot, fauxClaude, git } from './run-outils.js';

const SUITES = ['back', 'front', 'e2e'];
/** Un dépôt à trois suites, chacune par l'outil node_modules/.bin/suite ; `install` : porte.gate.install, absente si vide. */
function projet(install: string, run = '../node_modules/.bin/suite'): string {
  const repo = depot();
  for (const s of SUITES) { mkdirSync(join(repo, s)); writeFileSync(join(repo, s, 'suite.txt'), s); }
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n.venv\njournal\n');
  writeFileSync(join(repo, 'installe.sh'), 'echo jouee >> journal\nmkdir -p node_modules/.bin\nprintf "#!/bin/sh\\nexit 0\\n" > node_modules/.bin/suite\nchmod +x node_modules/.bin/suite\n');
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n${install ? `  gate: { install: '${install}' }\n` : ''}  test:\n${SUITES.map((d) => `    - { dir: ${d}, run: ${run} }\n`).join('')}`);
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'trois suites');
  return repo;
}
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
function jouer(repo: string, actions: Parameters<typeof fauxClaude>[0]) {
  const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], l: string[] = [];
  const e = executerRun({ repo, demande: 'x', exec: fauxClaude(actions, appels), out: (x) => l.push(x) });
  return { e: relire(e), appels, l, texte: l.join('\n') };
}

describe('porte.gate.install dans un cadence run (L1377)', () => {
  it('cas vécu UXW-58, clé déclarée : jouée dans la copie après la session et avant la porte, durée dite, intégré sans correction', () => {
    const repo = projet('sh installe.sh');
    const { e, appels, l } = jouer(repo, [(cwd) => { expect(existsSync(join(cwd, 'journal'))).toBe(false); commite('fait.txt')(cwd); }]);
    expect(appels).toHaveLength(1);
    expect(e.etat).toBe('integre');
    const dites = l.filter((x) => x.includes('porte.gate.install'));
    expect(dites).toHaveLength(1);
    expect(dites[0]).toMatch(/^porte du run : porte\.gate\.install \(« sh installe\.sh »\) jouée dans la copie : environnement préparé en \d+,\d s$/);
    expect(existsSync(join(repo, 'journal'))).toBe(false); // rien dans l'arbre principal
    expect(existsSync(join(repo, 'node_modules', '.bin'))).toBe(false);
  });

  it('cas vécu, installation en échec : une ligne avec sa cause, les suites en 127 n\'ouvrent aucune correction ; la reprise conseillée rejoue l\'installation', () => {
    const repo = projet('sh installe.sh');
    writeFileSync(join(repo, 'installe.sh'), 'echo "registre injoignable" >&2\nexit 7\n');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'installation cassée');
    const { e, appels, l } = jouer(repo, [commite('fait.txt')]);
    expect(appels).toHaveLength(1);
    expect(e).toMatchObject({ etat: 'porte-rouge' });
    expect(e.corrections ?? []).toHaveLength(0);
    const ligne = l.find((x) => x.startsWith('porte du run : environnement non préparé : '))!;
    expect(ligne).toMatch(/porte\.gate\.install \(« sh installe\.sh »\) en échec \(code 7, \d+,\d s\) : registre injoignable$/);
    expect(e.detail).toContain(ligne);
    expect(e.detail).toContain(`cadence run --reponse ${e.id} "environnement préparé"`);
    expect(l.join('\n')).toContain('aucun verdict noté');
    // la commande conseillée, l'installation réparée dans le worktree par la session reprise
    const repare = (cwd: string) => { writeFileSync(join(cwd, 'installe.sh'), readFileSync(join(cwd, 'installe.sh'), 'utf8').replace(/^[^]*$/, 'mkdir -p node_modules/.bin\nprintf "#!/bin/sh\\nexit 0\\n" > node_modules/.bin/suite\nchmod +x node_modules/.bin/suite\n')); commite('repare.txt')(cwd); };
    expect(repondreRun(e.id, repo, 'environnement préparé', { exec: fauxClaude([repare]), out: () => {} }).etat).toBe('integre');
  });

  it('reprise sans commit neuf, l\'environnement réparé hors du dépôt : la même commande est rejouée, le run s\'intègre', () => {
    const repo = projet('sh "$OUTILLAGE_L1377"');
    process.env.OUTILLAGE_L1377 = '/absent/installe.sh';
    try {
      const { e } = jouer(repo, [commite('fait.txt')]);
      expect(e.etat).toBe('porte-rouge');
      process.env.OUTILLAGE_L1377 = join(repo, 'installe.sh');
      expect(repondreRun(e.id, repo, 'environnement préparé', { exec: fauxClaude([() => {}]), out: () => {} }).etat).toBe('integre');
    } finally { delete process.env.OUTILLAGE_L1377; }
  });

  it('installation réussie qui ne pose pas l\'outil : la ligne ne parle pas d\'un échec de l\'installation', () => {
    const { e, appels } = jouer(projet('true'), [commite('fait.txt')]);
    expect(appels).toHaveLength(1);
    expect(e.detail).toContain('environnement non préparé : outil introuvable (code 127) alors que porte.gate.install (« true ») a réussi');
    expect(e.detail).not.toContain('en échec');
  });

  it('un vrai rouge (code 1) garde sa correction ; l\'installation n\'est pas rejouée par la seconde porte', () => {
    const repo = projet('sh installe.sh', 'test -f ../corrige.txt');
    const { e, appels, l } = jouer(repo, [commite('fait.txt'), commite('corrige.txt')]);
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    expect(l.filter((x) => x.includes('porte.gate.install'))).toHaveLength(1);
  });

  it('commande changée par le run entre deux portes : la nouvelle est lue et jouée', () => {
    const repo = projet('true', 'test -f ../node_modules/.bin/suite');
    const change = (cwd: string) => { writeFileSync(join(cwd, 'cadence.yaml'), readFileSync(join(cwd, 'cadence.yaml'), 'utf8').replace("'true'", "'sh installe.sh'")); commite('fait2.txt')(cwd); };
    const { e, l } = jouer(repo, [commite('fait.txt'), change]);
    expect(e.etat).toBe('integre');
    expect(l.filter((x) => x.includes('environnement préparé en'))).toHaveLength(2);
  });

  it('la cible avance pendant la porte : la porte rejouée sur le sha rebasé garde la copie préparée, une seule installation', () => {
    const repo = projet('sh installe.sh', '../node_modules/.bin/suite && sh ../avance.sh');
    writeFileSync(join(repo, 'avance.sh'), `cd '${repo}' && [ -f voisin.txt ] || { cd '${repo}' && echo v > voisin.txt && git add voisin.txt && env -u GIT_DIR git -c user.email=t@t -c user.name=t commit -qm voisin --no-verify; }\n`);
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'avance');
    const { e, l } = jouer(repo, [commite('fait.txt')]);
    expect(e.etat).toBe('integre');
    expect(e.portes!.length).toBeGreaterThan(1);
    expect(l.filter((x) => x.includes('porte.gate.install'))).toHaveLength(1);
  });

  it('sans la clé, rien ne change : aucune ligne de préparation, un rouge en 127 ouvre sa correction', () => {
    const { appels, texte, e } = jouer(projet(''), [commite('fait.txt'), commite('fait2.txt')]);
    expect(appels).toHaveLength(2);
    expect(e.corrections).toHaveLength(1);
    expect(texte).not.toMatch(/préparé|porte\.gate\.install/);
  });
});

describe('preparerRun : la copie et l\'arbre principal', () => {
  const copie = (commande: string) => {
    const repo = depot(), wt = depot();
    writeFileSync(join(wt, 'cadence.yaml'), `porte:\n  gate: { install: '${commande}' }\n`);
    mkdirSync(join(wt, '.venv')); writeFileSync(join(wt, '.venv', 'pyvenv.cfg'), 'avant');
    const l: string[] = [];
    return { e: { repo, worktree: wt } as Parameters<typeof preparerRun>[0], wt, l, out: (x: string) => l.push(x) };
  };

  it('la commande part sans dépendances, comme sur l\'hôte ; celles qu\'elle ne refait pas reviennent', () => {
    const c = copie('test ! -e node_modules && test ! -e .venv && mkdir node_modules && echo neuf > node_modules/neuf');
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(c.l.join()).toContain('environnement préparé');
    expect(readFileSync(join(c.wt, 'node_modules', 'neuf'), 'utf8')).toBe('neuf\n');
    expect(existsSync(join(c.wt, 'node_modules', 'dep'))).toBe(false);
    expect(readFileSync(join(c.wt, '.venv', 'pyvenv.cfg'), 'utf8')).toBe('avant');
    expect(existsSync(join(c.wt, 'node_modules.avant-install'))).toBe(false);
  });

  it('en échec, l\'installation partielle est retirée et les dépendances d\'avant reviennent ; une préparation tuée est reprise de même', () => {
    const c = copie('mkdir node_modules .venv; exit 3');
    mkdirSync(join(c.wt, 'front', 'node_modules.avant-install', 'dep'), { recursive: true });
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(existsSync(join(c.wt, 'node_modules', 'dep', 'index.js'))).toBe(true);
    expect(readFileSync(join(c.wt, '.venv', 'pyvenv.cfg'), 'utf8')).toBe('avant');
    expect(statSync(join(c.wt, 'front', 'node_modules', 'dep')).isDirectory()).toBe(true);
  });

  it('délai dépassé : dit, et plus rien n\'installe après', async () => {
    const c = copie('(sleep 2; touch trop-tard) & wait');
    preparerRun(c.e, c.out, { cmds: ['true'], delaiMs: 300 });
    expect(c.l.join()).toMatch(/environnement non préparé : .*\(code 124, \d+,\d s\) : délai dépassé/);
    await new Promise((r) => { setTimeout(r, 2500); });
    expect(existsSync(join(c.wt, 'trop-tard'))).toBe(false);
  });

  it('un vrai npm ci refusé : la cause est celle de npm, pas le chemin de son journal', () => {
    const c = copie('npm ci');
    writeFileSync(join(c.wt, 'package.json'), '{"name":"x","version":"1.0.0"}');
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(c.l.join()).toContain('npm error code EUSAGE');
    expect(c.l.join()).not.toContain('A complete log');
  });
});

describe('sansOutil : les codes de sortie seuls', () => {
  it.each([[[127, 127, 127], true], [[0, 127], true], [[127, 1], false], [[0, 0], false], [[124, 127], false], [[], false]])('%j → %s', (codes, attendu) => {
    expect(sansOutil(codes)).toBe(attendu);
  });
  it('sans préparation (clé absente), un 127 n\'est pas requalifié', () => expect(ligneSansOutil(undefined, [127])).toBeNull());
});
