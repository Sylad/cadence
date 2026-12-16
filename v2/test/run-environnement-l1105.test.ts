// L1105 : l'environnement périmé se voit au DÉPART du run, pas à sa porte. Vécu 08-12 (cadence 3.0.0, avant la vérification du lancement de L1057,
// publiée en 3.1.0) : un lot intégré ajoute happy-dom au package-lock.json, l'arbre principal garde ses node_modules d'avant ; 4 runs lancés ensuite
// travaillent 30 min et sont rendus environnement-perime à leur porte. Rejoué ici tel quel : npm ci joue au lancement, dans le worktree, avant la
// session, et la porte ne le rejoue pas. Seul reste vu à la porte ce que le départ ne pouvait pas voir : la cible qui change son verrou pendant la
// session (un autre run intégré) ; npm ci y joue après le rebase, et seul son échec rend le run.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const verrou = (deps: Record<string, string>) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', devDependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, `^${deps[n]}`])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v, dev: true }])) } });
const installe = (d: string, nom: string, v: string) => { mkdirSync(join(d, 'node_modules', nom), { recursive: true }); writeFileSync(join(d, 'node_modules', nom, 'package.json'), JSON.stringify({ name: nom, version: v })); };
const commit = (repo: string, m: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };

/** `f` joué avec un faux npm devant le PATH : il note « <dossier> ci », puis installe d'après package-lock.json, ou échoue comme un registre injoignable. */
function avecNpm<T>(echec: boolean, f: (appels: () => string[]) => T): T {
  const bin = join(dossierTemp('npm-'), 'bin'), log = join(bin, 'npm.log');
  mkdirSync(bin);
  const installer = `node -e 'const fs=require("fs");const l=JSON.parse(fs.readFileSync("package-lock.json"));for(const[k,v]of Object.entries(l.packages)){if(!k)continue;fs.mkdirSync(k,{recursive:true});fs.writeFileSync(k+"/package.json",JSON.stringify({version:v.version}))}'`;
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $*" >> ${log}\n`
    + (echec ? 'echo "npm error code E503 registre injoignable"\nexit 1\n' : `rm -rf node_modules && ${installer}\n`));
  chmodSync(join(bin, 'npm'), 0o755);
  const avant = process.env.PATH;
  process.env.PATH = `${bin}:${avant}`;
  try { return f(() => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])); } finally { process.env.PATH = avant; }
}

/** Un projet dont l'arbre principal a installé vitest 4.0.0, à jour de son verrou commité. */
function projet(): string {
  const repo = depot('test -f fait.txt');
  writeFileSync(join(repo, 'package-lock.json'), verrou({ vitest: '4.0.0' }));
  installe(repo, 'vitest', '4.0.0');
  commit(repo, 'verrou');
  return repo;
}
/** Le lot Q4/nouveautes-3 intégré sur la cible : happy-dom ajouté au verrou, l'arbre principal sans npm ci (ses node_modules d'avant). */
const integrerHappyDom = (repo: string) => { writeFileSync(join(repo, 'package-lock.json'), verrou({ vitest: '4.0.0', 'happy-dom': '20.0.0' })); commit(repo, 'feat(Q4/nouveautes-3): happy-dom'); };

describe('L1105 : le verrou changé avant le run est remis à niveau au départ', () => {
  it('happy-dom au verrou, absent des node_modules de l\'arbre principal : npm ci dans le worktree avant la session, une seule fois, run intégré', () => {
    const repo = projet();
    integrerHappyDom(repo);
    const { out, l } = io(), appels: unknown[] = [];
    let vuParLaSession = false;
    avecNpm(false, (npm) => {
      const e = executerRun({ repo, demande: 'x', out, exec: fauxClaude([(cwd) => {
        vuParLaSession = existsSync(join(cwd, 'node_modules', 'happy-dom', 'package.json')); // la session travaille déjà sur les bons node_modules
        commite('fait.txt')(cwd);
      }], appels as never) });
      expect(relire(e).etat).toBe('integre');
      expect(npm()).toEqual([`${e.worktree} ci`]); // au lancement seulement : la porte n'a rien à remettre à niveau
      expect(vuParLaSession).toBe(true);
      expect(l.join('\n')).toContain(`cadence run ${e.id} (lancement) : ./node_modules en retard sur ./package-lock.json (1 écart(s)) : npm ci joué dans ${e.worktree}`);
      expect(l.join('\n')).not.toContain('environnement périmé');
    });
    expect(appels).toHaveLength(1);
    expect(existsSync(join(repo, 'node_modules', 'happy-dom'))).toBe(false); // l'arbre principal n'est pas touché par le run
  });

  it('npm ci du départ en échec : refusé au lancement, 0 $, aucune session (jamais après 30 min de travail)', () => {
    const repo = projet();
    integrerHappyDom(repo);
    const { out } = io(), appels: unknown[] = [];
    avecNpm(true, (npm) => {
      const e = executerRun({ repo, demande: 'x', out, exec: fauxClaude([commite('fait.txt')], appels as never) });
      expect(relire(e)).toMatchObject({ etat: 'environnement-perime', cout_usd: 0, perime_au_lancement: true });
      expect(relire(e).detail).toContain('happy-dom absent (20.0.0 au lockfile)');
      expect(npm()).toEqual([`${e.worktree} ci`]);
    });
    expect(appels).toHaveLength(0);
  });

  it('happy-dom retiré du verrou, encore installé dans l\'arbre principal (lockfile caché de npm) : npm ci au départ aussi', () => {
    const repo = projet();
    installe(repo, 'happy-dom', '20.0.0');
    writeFileSync(join(repo, 'node_modules', '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: {
      'node_modules/vitest': { version: '4.0.0', dev: true }, 'node_modules/happy-dom': { version: '20.0.0', dev: true } } }));
    const { out } = io(), appels: unknown[] = [];
    avecNpm(false, (npm) => {
      const e = executerRun({ repo, demande: 'x', out, exec: fauxClaude([commite('fait.txt')], appels as never) });
      expect(relire(e).etat).toBe('integre');
      expect(npm()).toEqual([`${e.worktree} ci`]);
    });
  });
});

// Revue L1105 (mineur 2) : les deux premiers cas passent par « happy-dom absent », lu avant L1105 ; celui-ci ne se voit que par la lecture neuve
// (même numéro, autre archive) et prouve qu'aucun jeton d'une URL resolved n'arrive dans l'état du run quand npm ci tombe.
describe('L1105 revue : le départ voit une autre archive au même numéro, et ne recopie pas de jeton', () => {
  const prive = (sha: string) => ({ version: '1.0.0', resolved: `git+https://x-access-token:ghp_SECRET@github.com/o/prive.git#${sha}` });
  /** Le verrou commité veut prive au commit b2 ; l'arbre principal l'a installé au commit a1 (même numéro 1.0.0). */
  function projetPrive(): string {
    const repo = depot('test -f fait.txt');
    writeFileSync(join(repo, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x', dependencies: { prive: 'github:o/prive' } },
      'node_modules/prive': prive('b2') } }));
    installe(repo, 'prive', '1.0.0');
    writeFileSync(join(repo, 'node_modules', '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/prive': prive('a1') } }));
    commit(repo, 'verrou');
    return repo;
  }

  it('npm ci joué au lancement, run intégré', () => {
    const repo = projetPrive(), { out } = io();
    avecNpm(false, (npm) => {
      const e = executerRun({ repo, demande: 'x', out, exec: fauxClaude([commite('fait.txt')]) });
      expect(relire(e).etat).toBe('integre');
      expect(npm()).toEqual([`${e.worktree} ci`]);
    });
  });

  it('npm ci en échec : refusé au lancement à 0 $, la cause nomme l\'autre archive, sans le jeton nulle part dans l\'état', () => {
    const repo = projetPrive(), { out, l } = io(), appels: unknown[] = [];
    avecNpm(true, () => {
      const e = executerRun({ repo, demande: 'x', out, exec: fauxClaude([commite('fait.txt')], appels as never) });
      expect(relire(e)).toMatchObject({ etat: 'environnement-perime', cout_usd: 0, perime_au_lancement: true });
      expect(relire(e).detail).toContain('prive 1.0.0 installé depuis une autre archive que celle du lockfile (source git+https://x-access-token:***@github.com/o/prive.git#a1');
      expect(readFileSync(e.fichier, 'utf8')).not.toContain('ghp_SECRET');
      expect(l.join('\n')).not.toContain('ghp_SECRET');
    });
    expect(appels).toHaveLength(0);
  });
});

describe('L1105 : ce que le départ ne pouvait pas voir — la cible change son verrou pendant la session', () => {
  const pendantLaSession = (repo: string) => (cwd: string) => { integrerHappyDom(repo); commite('fait.txt')(cwd); };

  it('rebasé avant la porte, npm ci y joue sur le verrou de la cible : intégré, pas environnement-perime', () => {
    const repo = projet(), { out } = io();
    avecNpm(false, (npm) => {
      const e = executerRun({ repo, demande: 'x', out, exec: fauxClaude([pendantLaSession(repo)]) });
      expect(relire(e).etat).toBe('integre');
      expect(npm()).toEqual([`${e.worktree} ci`]); // à la porte : au départ, l'environnement était à jour
      expect(readFileSync(join(repo, 'package-lock.json'), 'utf8')).toContain('happy-dom');
      expect(existsSync(join(repo, 'fait.txt'))).toBe(true);
    });
  });

  it('npm ci de la porte en échec : environnement-perime à la porte (pas au lancement), la cause nomme happy-dom et le geste de reprise', () => {
    const repo = projet(), { out } = io();
    avecNpm(true, () => {
      const e = executerRun({ repo, demande: 'x', out, exec: fauxClaude([pendantLaSession(repo)]) }), s = relire(e);
      expect(s.etat).toBe('environnement-perime');
      expect((s as Etat & { perime_au_lancement?: boolean }).perime_au_lancement).toBeUndefined();
      expect(s.detail).toContain('happy-dom absent (20.0.0 au lockfile)');
      expect(s.detail).toContain(`cadence run --reponse ${e.id} "environnement remis à niveau"`);
      expect(existsSync(e.worktree)).toBe(true); // le travail de la session est gardé pour la reprise
    });
  });
});
