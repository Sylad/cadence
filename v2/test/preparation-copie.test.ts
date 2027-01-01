// scripts/preparation-copie.mjs dans un cadence run : porte.gate.install jouée dans le worktree, une fois, avant la première porte.
// Cas vécu (L1377 au plan, .cadence/raf.yaml : « vécu 01-01 : maritime UXW-58 et Q-QC1/a-part-1, porte rouge sans rapport avec le lot ») : trois suites
// sorties en code 127, « outil introuvable, worktree non préparé », et une passe de correction ouverte. Les trois suites sont ici trois parties de porte.test
// qui appellent un outil que seule l'installation pose ; le code 127 est celui du vrai shell, rien n'est simulé.
// Quand ce fichier tourne : la porte rapide d'un lot qui touche le module, la suite entière de la porte de fin, et la CI, avant l'arrivée sur main.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { codeDeSortieJuge, excuserSansOutil, ligneSansOutil, preparerCopie, preparerRun, remettreDependances, sansOutil } from '../../scripts/preparation-copie.mjs';
import { MARQUE } from '../../scripts/verrou-lot.mjs';
import { attendre, commite, depot, fauxClaude, git, vivant } from './run-outils.js';

const MODULE = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../scripts/preparation-copie.mjs');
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
/** Les lignes de fin de scripts/porte-tests.sh de maritime, mot pour mot : une porte d'une seule commande qui réunit les suites `suites` et sort en 1. */
const porteReunie = (suites: string) => `rouges=0; absents=0
for c in ${suites}; do sh -c "$c"; code=$?; [ $code -eq 0 ] && continue; rouges=$((rouges + 1)); [ $code -eq 127 ] && absents=$((absents + 1)); done
[ $rouges -eq 0 ] && exit 0
[ $absents -gt 0 ] && echo "porte-tests (build) : $absents suite(s) en code 127 (outil introuvable, worktree non préparé) : api front — lancer d'abord « bash scripts/porte-preparer.sh »"
echo "porte-tests (build) : ÉCHEC — $rouges suite(s) rouge(s) sur 2 (0 s) : api front"
echo "FAILED porte::api"
exit 1
`;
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
    expect(e.detail).toContain('porte du run : outil introuvable (code 127)');
    expect(e.detail).toContain('alors que porte.gate.install (« true ») a réussi');
    expect(e.detail).not.toContain('environnement non préparé');
    expect(e.detail).not.toContain('en échec');
  });

  // La porte de maritime, le projet du cas vécu, est une seule commande qui réunit ses suites et sort en 1 : le 127 ne se lit que dans son bilan.
  it.each([
    ['toutes ses suites en 127 : aucune correction', "'node_modules/.bin/api' 'node_modules/.bin/front'", 1, 0],
    ['une suite rouge pour de vrai parmi elles : sa correction est ouverte', "'node_modules/.bin/api' false", 2, 1],
  ])('porte d\'une seule commande, sortie en 1, %s', (_, suites, sessions, corrections) => {
    const repo = projet('exit 7');
    writeFileSync(join(repo, 'porte-tests.sh'), porteReunie(suites));
    writeFileSync(join(repo, 'cadence.yaml'), "porte:\n  gate: { install: 'exit 7' }\n  test: bash porte-tests.sh\n  build: bash porte-tests.sh\n");
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'porte réunie');
    const { e, appels, texte } = jouer(repo, [commite('fait.txt'), commite('fait2.txt')]);
    expect(e.etat).toBe('porte-rouge');
    expect(appels).toHaveLength(sessions);
    expect(e.corrections ?? []).toHaveLength(corrections);
    if (!corrections) expect(texte).toContain('aucune passe de correction (L1377)');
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

  // Un outil posé par l'installation pour chaque ligne de requirements.txt : ce que fait pip, sans réseau.
  const PIP = 'mkdir -p .venv/bin\nwhile read -r o; do printf "#!/bin/sh\\nexit 0\\n" > .venv/bin/$o; chmod +x .venv/bin/$o; done < requirements.txt\n';
  const python = (run: string) => {
    const repo = projet('sh installe.sh', run);
    writeFileSync(join(repo, 'installe.sh'), PIP); writeFileSync(join(repo, 'requirements.txt'), 'pytest\n');
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'python');
    return repo;
  };
  const ajouteRuff = (cwd: string) => { writeFileSync(join(cwd, 'requirements.txt'), 'pytest\nruff\n'); commite('ruff.txt')(cwd); };

  it('une correction ajoute une dépendance : l\'installation est rejouée avant la porte suivante', () => {
    const { e, l } = jouer(python('test -f ../ruff.txt && ../.venv/bin/ruff'), [commite('fait.txt'), ajouteRuff]);
    expect(e.etat).toBe('integre');
    expect(l.filter((x) => x.includes('environnement préparé en'))).toHaveLength(2);
  });

  it('la cible apporte une dépendance pendant la porte : l\'installation est rejouée avant la porte du sha rebasé', () => {
    const repo = python('../.venv/bin/pytest && (test ! -f ../ruff.txt || ../.venv/bin/ruff) && sh "$AVANCE_L1377"'), avance = join(repo, '..', 'avance.sh');
    writeFileSync(avance, `cd '${repo}' && [ -f ruff.txt ] || { printf 'pytest\\nruff\\n' > requirements.txt; echo v > ruff.txt; git add ruff.txt requirements.txt; git -c user.email=t@t -c user.name=t commit -qm ruff --no-verify; }\n`);
    process.env.AVANCE_L1377 = avance;
    try {
      const { e, l } = jouer(repo, [commite('fait.txt')]);
      expect(e.etat).toBe('integre');
      expect(l.filter((x) => x.includes('environnement préparé en'))).toHaveLength(2);
    } finally { delete process.env.AVANCE_L1377; }
  });

  it('installation cassée par le lot, réparée par la correction : rejouée', () => {
    const repo = projet('sh installe.sh', 'test -f ../corrige.txt && ../node_modules/.bin/suite'), bon = readFileSync(join(repo, 'installe.sh'), 'utf8');
    const casse = (cwd: string) => { writeFileSync(join(cwd, 'installe.sh'), 'exit 7\n'); commite('fait.txt')(cwd); };
    const repare = (cwd: string) => { writeFileSync(join(cwd, 'installe.sh'), bon); commite('corrige.txt')(cwd); };
    expect(jouer(repo, [casse, repare]).e.etat).toBe('integre');
  });

  it('script d\'installation changé par la correction, sans fichier de dépendances touché : rejouée', () => {
    const repo = projet('sh installe.sh', 'test -f ../corrige.txt && ../node_modules/.bin/suite'), bon = readFileSync(join(repo, 'installe.sh'), 'utf8');
    const incomplet = (cwd: string) => { writeFileSync(join(cwd, 'installe.sh'), 'true\n'); commite('fait.txt')(cwd); };
    const complete = (cwd: string) => { writeFileSync(join(cwd, 'installe.sh'), bon); commite('corrige.txt')(cwd); };
    expect(jouer(repo, [incomplet, complete]).e.etat).toBe('integre');
  });

  it.each([['127 puis 1', ['../node_modules/.bin/absent', 'test -f ../corrige.txt']], ['1 puis 127', ['test -f ../corrige.txt', '../node_modules/.bin/absent']]])(
    'suites en %s : le vrai rouge ouvre sa correction, quel que soit l\'ordre ; le 127 resté seul n\'en ouvre pas', (_, [un, deux]) => {
      const repo = projet('sh installe.sh');
      writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  gate: { install: 'sh installe.sh' }\n  test:\n    - { dir: back, run: ${un} }\n    - { dir: front, run: ${deux} }\n`);
      git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'deux suites');
      const { e, appels } = jouer(repo, [commite('fait.txt'), commite('corrige.txt'), commite('de-trop.txt')]);
      expect(appels).toHaveLength(2);
      expect(e.corrections).toHaveLength(1);
      expect(e.detail).toContain('porte du run : outil introuvable (code 127)');
    });

  it('un fichier suivi réécrit par l\'installation est remis au commit, et dit : la cible qui avance n\'est pas un conflit', () => {
    const repo = projet('sh installe.sh', '../node_modules/.bin/suite && sh "$AVANCE_L1377"'), avance = join(repo, '..', 'avance.sh');
    writeFileSync(join(repo, 'installe.sh'), `${readFileSync(join(repo, 'installe.sh'), 'utf8').replace('echo jouee >> journal\n', '')}echo réécrit > uv.lock\n`); writeFileSync(join(repo, 'uv.lock'), 'verrou\n');
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'uv');
    writeFileSync(avance, `cd '${repo}' && [ -f voisin.txt ] || { echo v > voisin.txt; git add voisin.txt; git -c user.email=t@t -c user.name=t commit -qm voisin --no-verify; }\n`);
    process.env.AVANCE_L1377 = avance;
    try {
      const { e, texte } = jouer(repo, [commite('fait.txt')]);
      expect(e.etat).toBe('integre');
      expect(texte).toContain('fichiers suivis réécrits par porte.gate.install, remis au commit : uv.lock');
      expect(texte).not.toContain('aucun verdict noté');
      expect(readFileSync(join(repo, 'uv.lock'), 'utf8')).toBe('verrou\n');
    } finally { delete process.env.AVANCE_L1377; }
  });

  it('--sans-porte, aucune commande de porte : l\'installation n\'est pas jouée', () => {
    const repo = projet('sh installe.sh'), l: string[] = [];
    writeFileSync(join(repo, 'cadence.yaml'), "porte:\n  gate: { install: 'sh installe.sh' }\n");
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'sans test');
    executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), sansPorte: true, out: (x) => l.push(x) });
    expect(l.join('\n')).not.toContain('porte.gate.install');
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
    return { repo, e: { repo, worktree: wt } as Parameters<typeof preparerRun>[0], wt, l, out: (x: string) => l.push(x) };
  };

  it('la commande part sans dépendances, comme sur l\'hôte ; celles qu\'elle ne refait pas reviennent', () => {
    const c = copie('test ! -e node_modules && test ! -e .venv && mkdir node_modules && echo neuf > node_modules/neuf');
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(c.l.join()).toContain('environnement préparé');
    expect(readFileSync(join(c.wt, 'node_modules', 'neuf'), 'utf8')).toBe('neuf\n');
    expect(existsSync(join(c.wt, 'node_modules', 'dep'))).toBe(false);
    expect(readFileSync(join(c.wt, '.venv', 'pyvenv.cfg'), 'utf8')).toBe('avant');
    expect(existsSync(join(c.wt, '.cadence-avant-install'))).toBe(false);
  });

  it('en échec, l\'installation partielle est retirée et les dépendances d\'avant reviennent', () => {
    const c = copie('mkdir -p node_modules .venv front/node_modules/.bin; exit 3');
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(existsSync(join(c.wt, 'node_modules', 'dep', 'index.js'))).toBe(true);
    expect(readFileSync(join(c.wt, '.venv', 'pyvenv.cfg'), 'utf8')).toBe('avant');
    expect(existsSync(join(c.wt, 'front', 'node_modules'))).toBe(false); // il n'y en avait pas : la porte ne joue pas sur une moitié d'installation
  });

  it('un lien node_modules (run.links) et porte.worktreeDeps sont mis de côté aussi : la commande n\'écrit pas dans l\'arbre principal', () => {
    const c = copie('mkdir -p node_modules venv && touch node_modules/neuf && echo neuf > venv/activate');
    writeFileSync(join(c.wt, 'cadence.yaml'), `${readFileSync(join(c.wt, 'cadence.yaml'), 'utf8')}  worktreeDeps: [venv]\n`);
    renameSync(join(c.wt, 'node_modules'), join(c.wt, '..', 'ancien')); symlinkSync(join(c.repo, 'node_modules'), join(c.wt, 'node_modules'));
    mkdirSync(join(c.repo, 'venv')); writeFileSync(join(c.repo, 'venv', 'activate'), 'principal');
    spawnSync('cp', ['-al', join(c.repo, 'venv'), join(c.wt, 'venv')]);
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(existsSync(join(c.wt, 'node_modules', 'neuf'))).toBe(true);
    expect(existsSync(join(c.repo, 'node_modules', 'neuf'))).toBe(false);
    expect(existsSync(join(c.repo, 'node_modules', 'dep', 'index.js'))).toBe(true);
    expect(readFileSync(join(c.wt, 'venv', 'activate'), 'utf8')).toBe('neuf\n');
    expect(readFileSync(join(c.repo, 'venv', 'activate'), 'utf8')).toBe('principal');
  });

  // Le vrai processus, dans son propre groupe, arrêté comme par un terminal (signal au groupe) ou seul (kill -9).
  it.each([['Ctrl-C', 'SIGINT', true], ['le run tué seul', 'SIGKILL', false]] as const)(
    '%s pendant l\'installation : elle s\'arrête, ce qui est de côté est ignoré de git et revient à la reprise', async (_, signal, groupe) => {
      const c = copie('touch ../commencee; echo réécrit > suivi.txt; mkdir node_modules; sleep 2; touch ../trop-tard');
      writeFileSync(join(c.wt, 'suivi.txt'), 'commit\n'); writeFileSync(join(c.wt, '.gitignore'), 'node_modules\n.venv\n'); git(c.wt, 'add', '-A'); git(c.wt, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x');
      const p = spawn(process.execPath, ['--input-type=module', '-e', `import { preparerRun } from ${JSON.stringify(MODULE)}; preparerRun(${JSON.stringify(c.e)}, () => {}, { cmds: ['true'] });`], { detached: true, stdio: 'ignore' });
      await attendre(() => (existsSync(join(c.wt, '..', 'commencee')) ? true : undefined), 15_000, 'installation jamais commencée');
      process.kill(groupe ? -p.pid! : p.pid!, signal);
      await attendre(() => (vivant(p.pid!) ? undefined : true), 15_000, 'le run vit encore');
      expect(git(c.wt, 'status', '--porcelain')).not.toMatch(/avant-install|venv/);
      remettreDependances(c.wt);
      expect(existsSync(join(c.wt, 'node_modules', 'dep', 'index.js'))).toBe(true);
      expect(readFileSync(join(c.wt, '.venv', 'pyvenv.cfg'), 'utf8')).toBe('avant');
      expect(git(c.wt, 'status', '--porcelain')).toBe('');
      await new Promise((r) => { setTimeout(r, 2500); });
      expect(existsSync(join(c.wt, '..', 'trop-tard'))).toBe(false);
    });

  it('coupure pendant l\'installation : la session reprise retrouve ses dépendances avant de travailler', () => {
    const repo = projet('sh installe.sh', 'test -f ../corrige.txt'), l: string[] = [];
    const pose = (cwd: string) => { mkdirSync(join(cwd, '.venv')); writeFileSync(join(cwd, '.venv', 'avant'), ''); commite('fait.txt')(cwd); };
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([pose, commite('a.txt'), commite('b.txt'), commite('c.txt')]), out: (x) => l.push(x) });
    const cote = join(e.worktree, '.cadence-avant-install');
    mkdirSync(cote); writeFileSync(join(cote, '.gitignore'), '*\n'); writeFileSync(join(cote, 'liste.json'), JSON.stringify({ noms: ['.venv', 'node_modules'], modifies: [] }));
    renameSync(join(e.worktree, '.venv'), join(cote, '0')); renameSync(join(e.worktree, 'node_modules'), join(cote, '1'));
    let vu = false;
    repondreRun(e.id, repo, 'reprends', { exec: fauxClaude([(cwd) => { vu = existsSync(join(cwd, '.venv', 'avant')) && existsSync(join(cwd, 'node_modules')); commite('corrige.txt')(cwd); }]), out: () => {} });
    expect(vu).toBe(true);
    expect(git(repo, 'ls-files')).not.toContain('avant-install');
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

  it('npm ci réussi : node_modules porte la marque de son verrou (la porte n\'en rejoue pas un second), un lien file: sortant reste vivant', () => {
    const c = copie('npm ci'), voisin = join(c.repo, '..', 'voisin'), paquet = { name: 'x', version: '1.0.0', dependencies: { voisin: 'file:../voisin' } };
    mkdirSync(voisin); writeFileSync(join(voisin, 'package.json'), '{"name":"voisin","version":"1.0.0"}');
    writeFileSync(join(c.repo, 'package.json'), JSON.stringify(paquet));
    expect(spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: c.repo }).status).toBe(0);
    for (const f of ['package.json', 'package-lock.json']) writeFileSync(join(c.wt, f), readFileSync(join(c.repo, f)));
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(c.l.join()).toContain('environnement préparé');
    expect(existsSync(join(c.wt, 'node_modules', MARQUE))).toBe(true);
    expect(existsSync(join(c.wt, 'node_modules', 'voisin', 'package.json'))).toBe(true);
  });

  it.each([['//registre.exemple/:_authToken=npm_SECRET123', 'SECRET123'], ['authorization: Bearer SECRET123 refusé', 'SECRET123'], ['PIP_PASSWORD=SECRET123 pip', 'SECRET123'],
    ['password: SECRET123', 'SECRET123'], ['https://u:SECRET123@registre.exemple/x injoignable', 'SECRET123']])('un secret de la sortie ne va ni au journal ni à l\'état : %s', (ligne, secret) => {
    const c = copie('cat erreur.txt; exit 5');
    writeFileSync(join(c.wt, 'erreur.txt'), ligne);
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(c.l.join()).toContain('***');
    expect(`${c.l.join()}${JSON.stringify(c.e)}`).not.toContain(secret);
  });
  it('une cause qui parle de jeton sans le montrer reste lisible', () => {
    const c = copie('echo "invalid token: expected string" ; exit 5');
    preparerRun(c.e, c.out, { cmds: ['true'] });
    expect(c.l.join()).toContain('invalid token: expected string');
  });

  it('run.memoryMax : la commande joue dans un scope plafonné, sous son garde', () => {
    // Un systemd-run et un systemctl de remplacement : le premier note ses options puis joue la commande, comme --scope.
    const c = copie('touch ../jouee'), bin = join(c.wt, '..', 'bin'), notes = join(c.wt, '..', 'options');
    mkdirSync(bin);
    writeFileSync(join(bin, 'systemd-run'), `#!/bin/bash\necho "$@" >> '${notes}'\n[ "\${!#}" = true ] && exit 0\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'systemctl'), '#!/bin/sh\necho LoadState=not-found\n', { mode: 0o755 });
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { preparerRun } from ${JSON.stringify(MODULE)}; preparerRun(${JSON.stringify(c.e)}, console.log, { cmds: ['true'] });`],
      { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CADENCE_MEMORY_MAX: '512M' }, encoding: 'utf8' });
    expect(r.stdout).toContain('environnement préparé');
    expect(existsSync(join(c.wt, '..', 'jouee'))).toBe(true);
    expect(readFileSync(notes, 'utf8')).toMatch(/--unit=cadence-porte-.*MemoryMax=512M.*npm-ci-garde/);
  });

  it('commande qui ne peut pas démarrer (bash absent du PATH) : un échec dit, le run survit', () => {
    const c = copie('true'), bin = join(c.wt, '..', 'bin');
    mkdirSync(bin); for (const x of ['git', 'find']) symlinkSync(spawnSync('which', [x], { encoding: 'utf8' }).stdout.trim(), join(bin, x));
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { preparerRun } from ${JSON.stringify(MODULE)}; preparerRun(${JSON.stringify(c.e)}, console.log, { cmds: ['true'] }); console.log('survivant');`], { env: { PATH: bin, CADENCE_MEMORY_MAX: 'false' }, encoding: 'utf8', detached: true });
    expect(r.stdout).toContain('environnement non préparé');
    expect(r.stdout).toContain('survivant');
  });

  it('registre qui refuse l\'intégration : la porte ne jouera pas, rien n\'est installé', () => {
    const c = copie('touch ../jouee');
    preparerRun(c.e, c.out, { refus: 'D-1 manque', cmds: ['true'] });
    expect(existsSync(join(c.wt, '..', 'jouee'))).toBe(false);
  });
});

const ecrire = (d: string, f: string, t: string) => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), t); };
const lire = (d: string, f: string) => readFileSync(join(d, f), 'utf8');
const valide = (d: string) => { git(d, 'add', '-A'); git(d, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x', '--allow-empty'); };
/** Une copie commitée avec porte.worktreeDeps (`deps`, le contenu de la liste YAML) et porte.gate.install. */
function declaree(deps: string, install: string): string {
  const wt = depot();
  writeFileSync(join(wt, 'cadence.yaml'), `porte:\n  worktreeDeps: [${deps}]\n  gate: { install: '${install}' }\n`);
  valide(wt);
  return wt;
}
const preparer = (wt: string, repo = wt) => {
  const l: string[] = [];
  preparerRun({ repo, worktree: wt } as Parameters<typeof preparerRun>[0], (x) => l.push(x), { cmds: ['true'] });
  return l.join('\n');
};

describe('porte.worktreeDeps : les chemins tels qu\'écrits (L1377, second avis et cas voisins)', () => {
  it.each(['./node_modules', './.venv', './front/node_modules', './/vendor/'])('%s : la même dépendance que sans « ./ », préparée sans plantage', (declare) => {
    const dossier = declare.replace(/^\.\/+/, '').replace(/\/$/, ''), wt = declaree(`"${declare}"`, 'mkdir -p outils');
    ecrire(wt, join(dossier, 'la'), 'avant');
    expect(preparer(wt)).toContain('environnement préparé');
    expect(lire(wt, join(dossier, 'la'))).toBe('avant');
    expect(existsSync(join(wt, '.cadence-avant-install'))).toBe(false);
  });

  it('un dossier suivi déclaré (services) ne cache pas la .venv qu\'il contient : mise de côté, l\'arbre principal n\'est pas écrit', () => {
    const principal = depot(), wt = declaree('services', 'mkdir -p services/api/.venv && echo neuf >> services/api/.venv/activate');
    ecrire(wt, 'services/api/app.py', 'x'); ecrire(wt, '.gitignore', 'node_modules\n.venv\n'); valide(wt);
    ecrire(principal, 'services/api/.venv/activate', 'principal\n');
    spawnSync('cp', ['-al', join(principal, 'services/api/.venv'), join(wt, 'services/api/.venv')]);
    expect(preparer(wt, principal)).toContain('environnement préparé');
    expect(lire(wt, 'services/api/.venv/activate')).toBe('neuf\n');
    expect(lire(principal, 'services/api/.venv/activate')).toBe('principal\n');
  });

  it.each([
    ['déclaré « ./services », installation qui ne le recrée pas', './services', 'mkdir outils'],
    ['installation qui n\'en refait qu\'une partie : le reste revient', 'services', 'mkdir -p services/api/.venv services/web/node_modules'],
  ])('%s : rien de ce que le dossier déclaré contenait n\'est perdu', (_, declare, install) => {
    const wt = declaree(declare, install);
    ecrire(wt, '.gitignore', 'node_modules\n.venv\nservices\n'); valide(wt);
    ecrire(wt, 'services/api/config.ini', 'local'); ecrire(wt, 'services/data/gardee', 'd'); ecrire(wt, 'services/api/.venv/ancien', 'v');
    expect(preparer(wt)).toContain('environnement préparé');
    expect(lire(wt, 'services/api/config.ini')).toBe('local');
    expect(lire(wt, 'services/data/gardee')).toBe('d');
    // une .venv refaite l'est en entier ; pas refaite, elle revient
    expect(existsSync(join(wt, 'services/api/.venv/ancien'))).toBe(install === 'mkdir outils');
  });

  it.each([
    ['la même, écrite « ./vendor »', 'vendor', './vendor'],
    ['son dossier parent', 'deps/vendor', 'deps'],
    ['un dossier local en plus', 'vendor', 'vendor, data'],
  ])('préparation coupée puis déclaration changée avant la reprise (%s) : tout revient, rien n\'est supprimé', (_, avant, apres) => {
    const wt = declaree(avant, 'mkdir outils');
    ecrire(wt, '.gitignore', 'node_modules\nvendor\ndeps\ndata\n'); valide(wt);
    ecrire(wt, join(avant, 'local'), 'unique'); ecrire(wt, 'data/local', 'aussi');
    void preparerCopie({ qui: 'verify', racine: wt, principal: wt, commande: 'mkdir outils', out: () => {} }, () => new Promise(() => {}));
    writeFileSync(join(wt, 'cadence.yaml'), lire(wt, 'cadence.yaml').replace(`[${avant}]`, `[${apres}]`));
    valide(wt); // commitée : une retouche non commitée serait remise au commit avant d'être lue
    remettreDependances(wt);
    expect(lire(wt, join(avant, 'local'))).toBe('unique');
    expect(lire(wt, 'data/local')).toBe('aussi');
    expect(existsSync(join(wt, '.cadence-avant-install'))).toBe(false);
  });
});

describe('sansOutil : les codes de sortie seuls', () => {
  it.each([[[127, 127, 127], true], [[0, 127], true], [[127, 1], false], [[0, 0], false], [[124, 127], false], [[], false]])('%j → %s', (codes, attendu) => {
    expect(sansOutil(codes)).toBe(attendu);
  });
  it('sans préparation (clé absente), un 127 n\'est pas requalifié', () => expect(ligneSansOutil(undefined, [127])).toBeNull());

  const BILAN = (n: number, rouges: number) => `porte-tests (test) : ${n} suite(s) en code 127 (outil introuvable, worktree non préparé) : a\nporte-tests (test) : ÉCHEC — ${rouges} suite(s) rouge(s) sur 9 (1 s) : a\nFAILED porte::a\n`;
  it.each([
    ['toutes les suites rouges en 127', 1, BILAN(4, 4), 127],
    ['une suite rouge pour une autre raison', 1, BILAN(3, 4), 1],
    ['le bilan cité par la sortie d\'une suite, avant le vrai', 1, `${BILAN(4, 4)}porte-tests (test) : ÉCHEC — 4 suite(s) rouge(s) sur 9 (1 s) : scripts\n`, 1],
    ['sans bilan', 1, 'AssertionError: 2 suite(s) en code 127\n', 1],
    ['un délai dépassé reste un délai', 124, BILAN(4, 4), 124],
  ])('une commande sortie en %#, %s : code jugé', (_, code, sortie, juge) => expect(codeDeSortieJuge(code, sortie)).toBe(juge));
});

// Second avis de la relecture : chaque verify --gate et chaque run écartaient les dépendances puis réinstallaient tout, même une commande qui ne refait
// rien quand tout est là (porte-preparer.sh de maritime, 91 à 319 s à froid). Le dépôt et la copie au même empreinte, la commande repart d'une copie à part.
describe('porte.gate.install : les dépendances déjà là sont reprises, à part de l\'arbre principal (L1377)', () => {
  /** La commande idempotente de la preuve : rien à faire quand node_modules/.bin est là. */
  const IDEM = '[ -d node_modules/.bin ] && exit 0; mkdir -p node_modules/.bin; touch node_modules/reinstalle\n';
  /** L'arbre principal (dépendances installées, `prepare` y écrit ses fichiers suivis) et sa copie jetable au même commit, dépendances liées en dur. */
  function principalEtCopie(install: string, prepare: (principal: string) => void = () => {}) {
    const principal = depot();
    ecrire(principal, '.gitignore', 'node_modules\n.venv\n'); ecrire(principal, 'package-lock.json', '{"lockfileVersion":3}\n');
    ecrire(principal, 'i.sh', IDEM); ecrire(principal, 'cadence.yaml', `porte:\n  gate: { install: '${install}' }\n`);
    prepare(principal); valide(principal);
    const wt = join(principal, '..', 'copie');
    git(principal, 'worktree', 'add', '-q', '--detach', wt);
    ecrire(principal, 'node_modules/.bin/outil', 'o');
    expect(spawnSync('cp', ['-al', join(principal, 'node_modules'), join(wt, 'node_modules')]).status).toBe(0);
    return { principal, wt };
  }
  const verifie = async (racine: string, principal: string, commande: string) => {
    const l: string[] = [];
    const jouer = async (c: string) => { const r = spawnSync('bash', ['-c', c], { cwd: racine, encoding: 'utf8' }); return { code: r.status ?? 1, output: `${r.stdout}${r.stderr}` }; };
    const preparation = await preparerCopie({ qui: 'verify', racine, principal, commande, out: (x) => l.push(x) }, jouer);
    return { preparation, texte: l.join('\n') };
  };

  it('la preuve de la relecture : un run sur des dépendances déjà là ne les réinstalle pas', () => {
    const d = depot();
    ecrire(d, '.gitignore', 'node_modules\n'); ecrire(d, 'i.sh', IDEM); ecrire(d, 'cadence.yaml', 'porte: { gate: { install: sh i.sh } }\n'); valide(d);
    ecrire(d, 'node_modules/.bin/outil', 'o');
    expect(preparer(d)).toContain('environnement préparé');
    expect(existsSync(join(d, 'node_modules', 'reinstalle'))).toBe(false);
    expect(lire(d, 'node_modules/.bin/outil')).toBe('o');
    expect(existsSync(join(d, '.cadence-avant-install'))).toBe(false);
  });

  it('verify --gate : la commande trouve les dépendances de la copie, sur des fichiers à elle : écrire en place n\'atteint pas l\'arbre principal', async () => {
    const { principal, wt } = principalEtCopie('sh i.sh && echo ajout >> node_modules/.bin/outil');
    const { texte } = await verifie(wt, principal, 'sh i.sh && echo ajout >> node_modules/.bin/outil');
    expect(texte).toContain('environnement préparé');
    expect(existsSync(join(wt, 'node_modules', 'reinstalle'))).toBe(false);
    expect(lire(wt, 'node_modules/.bin/outil')).toBe('oajout\n');
    expect(lire(principal, 'node_modules/.bin/outil')).toBe('o');
  });

  it('en échec après avoir écrit : les dépendances d\'avant reviennent, intactes', async () => {
    const commande = 'test -d node_modules/.bin && rm node_modules/.bin/outil && exit 3';
    const { principal, wt } = principalEtCopie(commande);
    const { texte } = await verifie(wt, principal, commande);
    expect(texte).toMatch(/environnement non préparé : .*\(code 3, /);
    expect(lire(wt, 'node_modules/.bin/outil')).toBe('o');
    expect(lire(principal, 'node_modules/.bin/outil')).toBe('o');
  });

  it('un node_modules en lien vers l\'arbre principal (run.links) n\'est pas copié : la commande part sans lui, le lien revient', async () => {
    const commande = '[ -e node_modules ] || { mkdir node_modules && touch node_modules/neuf; }';
    const { principal, wt } = principalEtCopie(commande);
    renameSync(join(wt, 'node_modules'), join(wt, '..', 'ancien')); symlinkSync(join(principal, 'node_modules'), join(wt, 'node_modules'));
    await verifie(wt, principal, commande);
    expect(existsSync(join(wt, 'node_modules', 'neuf'))).toBe(true);
    expect(existsSync(join(principal, 'node_modules', 'neuf'))).toBe(false);
    expect(lire(principal, 'node_modules/.bin/outil')).toBe('o');
  });

  it('la copie apporte une dépendance que l\'arbre principal n\'a pas : installée de rien', async () => {
    const { principal, wt } = principalEtCopie('sh i.sh');
    ecrire(wt, 'package-lock.json', '{"lockfileVersion":3,"packages":{"neuf":{}}}\n'); valide(wt);
    await verifie(wt, principal, 'sh i.sh');
    expect(existsSync(join(wt, 'node_modules', 'reinstalle'))).toBe(true);
  });

  it('dépendances reprises et outil introuvable : la ligne dit qu\'elles viennent de l\'arbre principal', async () => {
    const { principal, wt } = principalEtCopie('sh i.sh');
    const { preparation } = await verifie(wt, principal, 'sh i.sh');
    expect(ligneSansOutil(preparation, [127])).toContain('sur les dépendances reprises de l\'arbre principal');
  });

  it('après un rouge en 127, la reprise installe de rien, même pour la même empreinte', () => {
    const d = depot();
    ecrire(d, '.gitignore', 'node_modules\n'); ecrire(d, 'i.sh', IDEM); ecrire(d, 'cadence.yaml', 'porte: { gate: { install: sh i.sh } }\n'); valide(d);
    ecrire(d, 'node_modules/.bin/outil', 'o');
    const e = { id: 'r', repo: d, worktree: d } as Parameters<typeof preparerRun>[0] & { id: string };
    preparerRun(e, () => {}, { cmds: ['true'] });
    excuserSansOutil(e, { ok: false, sortie: '', code: 127 }, [], () => {});
    preparerRun(e, () => {}, { cmds: ['true'] });
    expect(existsSync(join(d, 'node_modules', 'reinstalle'))).toBe(true);
  });

  /** Une vraie venv dans l'arbre principal (sans pip : hors réseau) et sa copie liée en dur, comme dans le worktree d'un run. */
  function avecVenv(install: string) {
    const c = principalEtCopie(install, (p) => ecrire(p, 'requirements.txt', 'rien\n'));
    expect(spawnSync('python3', ['-m', 'venv', '--without-pip', join(c.principal, '.venv')]).status).toBe(0);
    return { ...c, lier: () => expect(spawnSync('cp', ['-al', join(c.principal, '.venv'), join(c.wt, '.venv')]).status).toBe(0) };
  }
  const sites = (d: string) => join(d, '.venv', 'lib', readdirSync(join(d, '.venv', 'lib'))[0]!, 'site-packages');

  it('une venv reprise est déplacée : ses scripts jouent la copie, n\'écrivent plus dans l\'arbre principal', async () => {
    const commande = '.venv/bin/outil && grep -c . .venv/bin/activate > /dev/null';
    const v = avecVenv(commande);
    writeFileSync(join(v.principal, '.venv', 'bin', 'outil'), `#!${join(v.principal, '.venv', 'bin', 'python')}\nimport sys\nopen(sys.prefix + '/trace', 'w').write('ici')\n`, { mode: 0o755 });
    v.lier();
    const { texte } = await verifie(v.wt, v.principal, commande);
    expect(texte).toContain('environnement préparé');
    expect(lire(v.wt, '.venv/trace')).toBe('ici');
    expect(existsSync(join(v.principal, '.venv', 'trace'))).toBe(false);
    expect(lire(v.wt, '.venv/bin/activate')).toContain(join(v.wt, '.venv'));
    expect(lire(v.wt, '.venv/bin/activate')).not.toContain(join(v.principal, '.venv'));
    expect(lire(v.principal, '.venv/bin/activate')).toContain(join(v.principal, '.venv'));
  });

  it('une venv d\'un autre nom, dans un dossier déclaré (porte.worktreeDeps), est déplacée aussi', async () => {
    const commande = 'grep -c . envs/py/bin/activate > /dev/null';
    const c = principalEtCopie(commande, (p) => { ecrire(p, '.gitignore', 'node_modules\n.venv\nenvs\n'); ecrire(p, 'cadence.yaml', `porte:\n  worktreeDeps: [envs]\n  gate: { install: '${commande}' }\n`); });
    expect(spawnSync('python3', ['-m', 'venv', '--without-pip', join(c.principal, 'envs', 'py')]).status).toBe(0);
    expect(spawnSync('cp', ['-al', join(c.principal, 'envs'), join(c.wt, 'envs')]).status).toBe(0);
    await verifie(c.wt, c.principal, commande);
    expect(lire(c.wt, 'envs/py/bin/activate')).toContain(join(c.wt, 'envs', 'py'));
    expect(lire(c.principal, 'envs/py/bin/activate')).toContain(join(c.principal, 'envs', 'py'));
  });

  it('une venv dont l\'installation éditable vise l\'arbre principal n\'est pas reprise : la porte jugerait son code', async () => {
    const commande = 'test -e .venv || { mkdir .venv && touch .venv/refaite; }';
    const v = avecVenv(commande);
    writeFileSync(join(sites(v.principal), '__editable__.projet.pth'), `${join(v.principal, 'src')}\n`);
    v.lier();
    await verifie(v.wt, v.principal, commande);
    expect(existsSync(join(v.wt, '.venv', 'refaite'))).toBe(true);
    expect(existsSync(join(v.principal, '.venv', 'refaite'))).toBe(false);
  });
});
