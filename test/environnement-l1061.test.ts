// L1061 (suite de L1057, revue Codex du 04-12) : (1) un paquet absent d'un dossier sans node_modules, dont les autres dépendances se résolvent au-dessus,
// est vu ; (2) npm ci arrêté par un signal est « interrompu » ; (3) un seul geste nvm pour .nvmrc et engines.node ; (4) la commande de reprise se
// colle dans bash (apostrophes) et garde --fond ; (5) --liste relit l'ancien detail d'un état sans `perime`.
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { environnementPerime, lignesPerime, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { commandeReprise, lignesListePerime, perimeALaReprise } from '../scripts/environnement-run.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

type Paquet = { version: string; optional?: boolean };
const verrou = (deps: Record<string, string | Paquet>) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, '*'])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, typeof v === 'string' ? { version: v } : v])) } });
const installe = (d: string, nom: string, v: string) => { mkdirSync(join(d, 'node_modules', nom), { recursive: true }); writeFileSync(join(d, 'node_modules', nom, 'package.json'), JSON.stringify({ name: nom, version: v })); };

/** Monorepo : la racine installe yaml 2.8.2 ; frontend, sans node_modules, verrouille `deps`. */
function monorepo(deps: Record<string, string | Paquet>): { racine: string; front: string } {
  const racine = tempDir(), front = join(racine, 'frontend');
  writeFileSync(join(racine, 'package-lock.json'), verrou({ yaml: '2.8.2' }));
  installe(racine, 'yaml', '2.8.2');
  mkdirSync(front);
  writeFileSync(join(front, 'package-lock.json'), verrou(deps));
  return { racine, front };
}

describe('L1061 (1) : un paquet absent d\'un dossier qui résout ses dépendances au-dessus', () => {
  it('yaml résolu à la racine, zod nulle part : zod absent, npm ci dans frontend', () => {
    const { racine, front } = monorepo({ yaml: '2.8.2', zod: '3.23.0' });
    const p = environnementPerime(racine, process.env, null);
    expect(p).toHaveLength(1);
    expect(p[0].probleme).toBe('frontend n\'a pas de node_modules et résout ses dépendances au-dessus, en retard sur frontend/package-lock.json (1 écart(s) : zod absent (3.23.0 au lockfile))');
    expect(p[0].remede).toBe(`cd ${front} && npm ci`);
  });

  it('un optionnel absent n\'est pas jugé ; un sous-projet dont rien ne se résout non plus', () => {
    expect(environnementPerime(monorepo({ yaml: '2.8.2', fsevents: { version: '2.3.3', optional: true } }).racine, process.env, null)).toEqual([]);
    expect(environnementPerime(monorepo({ zod: '3.23.0', vite: '6.0.0' }).racine, process.env, null)).toEqual([]);
  });

  it('au lancement (remettreANiveau), npm ci est joué dans frontend et le relit à jour', () => {
    const { racine, front } = monorepo({ yaml: '2.8.2', zod: '3.23.0' }), joues: string[] = [];
    const r = remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, lancer: (d) => { joues.push(d); installe(d, 'yaml', '2.8.2'); installe(d, 'zod', '3.23.0'); return { code: 0, sortie: '' }; } });
    expect(joues).toEqual([front]);
    expect(r.problemes).toEqual([]);
  });
});

describe('L1061 (2) : npm ci arrêté par un signal est interrompu, pas « en échec »', () => {
  it('un vrai npm (faux, sur le PATH) tué par SIGINT : cause « interrompu », installation partielle retirée', () => {
    const { racine, front } = monorepo({ yaml: '2.9.0' }), bin = tempDir(), lignes: string[] = [];
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\nmkdir -p node_modules && touch node_modules/partiel\nkill -INT $$\nsleep 5\n');
    chmodSync(join(bin, 'npm'), 0o755);
    const r = remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, out: (l) => lignes.push(l), env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    expect(r.problemes[0]).toMatchObject({ interrompu: true });
    expect(r.problemes[0].probleme).toContain('npm ci interrompu dans frontend (code 130'); // revue du 10-12 : pas « a échoué »
    expect(r.problemes[0].probleme).toContain('npm ci interrompu (SIGINT)');
    expect(lignes[0]).toMatch(/^q : npm ci interrompu dans frontend \(code 130/);
    expect(spawnSync('ls', [join(front, 'node_modules')]).status).not.toBe(0);
  });

  it('revue du 10-12 : npm ci de la reprise interrompu, CADENCE_PORTE_ENV=jouer ou non : refusé, « interrompu » (pas « toujours périmé »), la même reprise à rejouer', () => {
    for (const jouer of [true, false]) {
      const { racine } = monorepo({ yaml: '2.9.0' }), bin = tempDir(), dits: string[] = [];
      writeFileSync(join(bin, 'npm'), '#!/bin/sh\nmkdir -p node_modules && touch node_modules/partiel\nkill -INT $$\nsleep 5\n');
      chmodSync(join(bin, 'npm'), 0o755);
      const e: Record<string, unknown> = { id: '20261210-1', etat: 'environnement-perime', worktree: racine };
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...(jouer ? { CADENCE_PORTE_ENV: 'jouer' } : {}) };
      const refus = perimeALaReprise(e as never, (l) => dits.push(l), "c'est bon", env, { fond: true });
      expect(refus, `jouer=${jouer} : ${dits.join('\n')}`).toContain('cadence run 20261210-1 (reprise) : npm ci interrompu pendant la vérification de l\'environnement : aucune session lancée (0 $), le run reste environnement-perime :');
      expect(refus).toContain("  ensuite, la même reprise : cadence run --reponse 20261210-1 'c'\\''est bon' --fond");
      expect(refus).not.toContain('toujours périmé');
      expect(e.perime).toEqual([expect.objectContaining({ probleme: expect.stringMatching(/^npm ci interrompu dans frontend \(code 130/) })]);
    }
  });

  it('un échec ordinaire n\'est pas interrompu', () => {
    const { racine } = monorepo({ yaml: '2.9.0' });
    const r = remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, lancer: () => ({ code: 1, sortie: 'npm error E503' }) });
    expect(r.problemes[0].interrompu).toBeUndefined();
  });
});

/** Joue `geste` dans bash avec des cales nvm et npm qui écrivent leurs arguments et le dossier courant. */
function jouer(geste: string): { code: number | null; sortie: string } {
  const r = spawnSync('bash', ['-c', `nvm() { echo "nvm $* @ $PWD"; }; ${geste}`], { encoding: 'utf8' });
  return { code: r.status, sortie: `${r.stdout}${r.stderr}` };
}

/** Un dépôt qui demande `.nvmrc` et engines.node ; le geste de chaque problème vu sous Node v18.0.0. */
function gestes(nvmrc: string, engines: string): { racine: string; remedes: string[] } {
  const racine = tempDir();
  writeFileSync(join(racine, '.nvmrc'), `${nvmrc}\n`);
  writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: 'x', engines: { node: engines } }));
  const p = environnementPerime(racine, process.env, 'v18.0.0');
  expect(p).toHaveLength(2);
  return { racine, remedes: p.map((x) => x.remede.split(', puis relancer')[0]) };
}

describe('L1061 (3) : un seul geste nvm pour .nvmrc et engines.node', () => {
  it.each([
    ['22.23.5', '>=22.12.0', '22.23.5'], // .nvmrc d'abord : nvm use la lit aussi
    ['22', '>=22.12.0', '22'], // le plus récent de 22 tient les deux
    ['22', '>=22.12.0 <22.15', '22.12.0'], // le plus récent de 22 sortirait de engines : sa borne basse exacte
    ['24', '^20.19.0 || >=22.12', '24'],
  ])('.nvmrc %s et engines « %s » : nvm install %s sous les deux problèmes', (nvmrc, engines, version) => {
    const { racine, remedes } = gestes(nvmrc, engines), attendu = `cd ${racine} && nvm install ${version} && nvm use ${version}`;
    expect(remedes).toEqual([attendu, attendu]);
    expect(jouer(attendu)).toEqual({ code: 0, sortie: `nvm install ${version} @ ${racine}\nnvm use ${version} @ ${racine}\n` });
  });

  it('revue du 10-12 : .nvmrc 20 et engines « <18 » (une seule version candidate) ne se tiennent pas : le dire, pas « nvm install 20 » sous les deux', () => {
    const { remedes } = gestes('20', '<18');
    expect(remedes).toEqual(Array(2).fill('aucune version de Node ne tient à la fois .nvmrc (20) et package.json (engines.node) (<18) : les accorder dans le dépôt'));
  });

  it('un alias (lts/*) ne contredit rien : engines seule donne la version', () => {
    const racine = tempDir();
    writeFileSync(join(racine, '.nvmrc'), 'lts/*\n');
    writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: 'x', engines: { node: '>=22.12' } }));
    const p = environnementPerime(racine, process.env, 'v18.0.0');
    expect(p.map((x) => x.remede.split(', puis relancer')[0])).toEqual([`cd ${racine} && nvm install 22 && nvm use 22`]);
  });

  it('.nvmrc 20 et engines >=22 ne se tiennent pas : le dire, aucune commande inventée', () => {
    const { remedes } = gestes('20', '>=22');
    for (const r of remedes) {
      expect(r).toBe('aucune version de Node ne tient à la fois .nvmrc (20) et package.json (engines.node) (>=22) : les accorder dans le dépôt');
      expect(r).not.toContain('nvm install');
    }
  });
});

describe('L1061 (4) : la commande de reprise se colle dans bash', () => {
  it.each([
    ['remis à niveau', false],
    ['ok, vérifie $HOME et `id` puis !! "fini"', false],
    ["l'environnement est à jour", true],
  ])('« %s » (--fond : %s) : bash rend le texte tel quel, --fond à la fin', (texte, fond) => {
    const c = commandeReprise('20261210-1', texte, fond);
    const r = spawnSync('bash', ['-c', `cadence() { printf '%s\\n' "$@"; }; ${c}`], { encoding: 'utf8' });
    expect(r.stdout.trimEnd().split('\n')).toEqual(['run', '--reponse', '20261210-1', texte, ...(fond ? ['--fond'] : [])]);
  });
});

describe('L1061 (5) : --liste relit le detail d\'un état écrit sans `perime`', () => {
  it('cause et commande de chaque problème, sans la sortie de npm', () => {
    const detail = [...lignesPerime('porte du run', [
      { probleme: 'npm ci a échoué dans . (code 1, 3,2 s), joué par la porte parce que ./node_modules n\'est pas à jour :\n      | npm error E503\n      | fin', remede: 'cd /d && npm ci' },
      { probleme: 'le Node du PATH de la porte est v20.0.0, .nvmrc demande 22', remede: 'cd /d && nvm install 22 && nvm use 22, puis relancer' },
    ]), '  après la remise à niveau : cadence run --reponse x "environnement remis à niveau"'].join('\n');
    expect(lignesListePerime({ etat: 'environnement-perime', detail })).toEqual([
      '    cause : npm ci a échoué dans . (code 1, 3,2 s), joué par la porte parce que ./node_modules n\'est pas à jour',
      '    remise à niveau : cd /d && npm ci',
      '    cause : le Node du PATH de la porte est v20.0.0, .nvmrc demande 22',
      '    remise à niveau : cd /d && nvm install 22 && nvm use 22, puis relancer',
    ]);
  });

  it('`perime` présent : c\'est lui qui est lu ; un autre état : rien', () => {
    expect(lignesListePerime({ etat: 'environnement-perime', detail: '  - autre\n    remise à niveau : x', perime: [{ probleme: 'p', remede: 'r' }] })).toEqual(['    cause : p', '    remise à niveau : r']);
    expect(lignesListePerime({ etat: 'porte-rouge', detail: '  - a\n    remise à niveau : b' })).toEqual([]);
  });
});
