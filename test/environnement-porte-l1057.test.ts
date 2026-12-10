// L1057, revue r1 : (M1) un sous-dossier sans node_modules d'un monorepo aux dépendances remontées résout ses paquets dans le node_modules parent ; ce
// qu'il résout est comparé à son package-lock.json (scénario de Codex : frontend résout yaml 2.8.2, verrou 2.9.0). (m3) Le geste se copie tel quel dans
// bash : cd entre guillemets, jamais « <version> » littéral. (m5) Un Node hors de .nvmrc / engines.node est dit avant tout npm ci.
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { environnementPerime, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const verrou = (deps: Record<string, string>) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, `^${deps[n]}`])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });
const installe = (d: string, nom: string, v: string) => { mkdirSync(join(d, 'node_modules', nom), { recursive: true }); writeFileSync(join(d, 'node_modules', nom, 'package.json'), JSON.stringify({ name: nom, version: v })); };

/** Monorepo : la racine installe yaml 2.8.2 ; frontend, sans node_modules, verrouille `yamlFront`. */
function monorepo(yamlFront: string, racine = tempDir()): { racine: string; front: string } {
  writeFileSync(join(racine, 'package-lock.json'), verrou({ yaml: '2.8.2' }));
  installe(racine, 'yaml', '2.8.2');
  const front = join(racine, 'frontend');
  mkdirSync(front);
  writeFileSync(join(front, 'package-lock.json'), verrou({ yaml: yamlFront }));
  return { racine, front };
}

describe('L1057 r1 (M1) : un dossier sans node_modules est jugé sur ce qu\'il résout au-dessus', () => {
  it('frontend résout yaml 2.8.2 dans le node_modules parent, son verrou demande 2.9.0 : signalé, remise à niveau npm ci dans frontend', () => {
    const { racine, front } = monorepo('2.9.0');
    const p = environnementPerime(racine, process.env, null);
    expect(p).toHaveLength(1);
    expect(p[0].probleme).toBe('frontend n\'a pas de node_modules et résout ses dépendances au-dessus, en retard sur frontend/package-lock.json (1 écart(s) : yaml 2.8.2 installé, 2.9.0 au lockfile)');
    expect(p[0].remede).toBe(`cd ${front} && npm ci`);
    expect(p[0].dossier).toBe(front);
  });

  it('même version résolue : rien ; un sous-projet dont rien ne se résout n\'est pas jugé (jamais installé)', () => {
    expect(environnementPerime(monorepo('2.8.2').racine, process.env, null)).toEqual([]);
    const { racine, front } = monorepo('2.8.2');
    writeFileSync(join(front, 'package-lock.json'), verrou({ 'jamais-installe': '1.0.0', 'autre-absent': '2.0.0' }));
    expect(environnementPerime(racine, process.env, null)).toEqual([]);
  });

  it('remise à niveau d\'un dossier sans node_modules : npm ci joué ; réussi, relu à jour ; en échec, l\'installation partielle retirée, sans « mis de côté » impossible', () => {
    const { racine, front } = monorepo('2.9.0'), joues: string[] = [];
    const ok = remettreANiveau({ qui: 'q', racine, node: null, lancer: (d) => { joues.push(d); installe(d, 'yaml', '2.9.0'); return { code: 0, sortie: '' }; } });
    expect(joues).toEqual([front]);
    expect(ok.problemes).toEqual([]);
    const autre = monorepo('2.9.0');
    const ko = remettreANiveau({ qui: 'q', racine: autre.racine, node: null, lancer: (d) => { installe(d, 'yaml', '2.9.0'); return { code: 1, sortie: 'npm error registre' }; } });
    expect(ko.problemes[0].probleme).toContain('npm ci a échoué dans frontend (code 1');
    expect(ko.problemes[0].probleme).toContain('| npm error registre');
    expect(existsSync(join(autre.front, 'node_modules'))).toBe(false);
  });
});

/** Joue `geste` dans bash avec des cales nvm et npm qui écrivent leurs arguments et le dossier courant : rend la sortie, ou l'erreur de bash. */
function jouer(geste: string): { code: number | null; sortie: string } {
  const r = spawnSync('bash', ['-c', `nvm() { echo "nvm $* @ $PWD"; }; npm() { echo "npm $* @ $PWD"; }; ${geste}`], { encoding: 'utf8' });
  return { code: r.status, sortie: `${r.stdout}${r.stderr}` };
}

describe('L1057 r1 (m3) : le geste se copie dans bash tel quel', () => {
  it('chemin avec une espace : cd entre guillemets, npm ci joué dans le bon dossier', () => {
    const racine = join(tempDir(), 'projet web');
    mkdirSync(racine);
    writeFileSync(join(racine, 'package-lock.json'), verrou({ yaml: '2.9.0' }));
    installe(racine, 'yaml', '2.8.2');
    const [p] = environnementPerime(racine, process.env, null);
    expect(p.remede).toBe(`cd '${racine}' && npm ci`);
    expect(jouer(p.remede)).toEqual({ code: 0, sortie: `npm ci @ ${racine}\n` });
  });

  it('.nvmrc dans un dossier avec une espace : cd entre guillemets', () => {
    const racine = join(tempDir(), 'projet web');
    mkdirSync(racine);
    writeFileSync(join(racine, '.nvmrc'), '24\n');
    const [p] = environnementPerime(racine, process.env, 'v22.22.3');
    expect(jouer(p.remede.split(', ')[0])).toEqual({ code: 0, sortie: `nvm install 24 @ ${racine}\nnvm use 24 @ ${racine}\n` });
  });

  it.each([
    ['>=24', '24'],
    ['^20.19.0 || >=22.12', '22'],
    ['>=22.12.0 <22.15', '22.12.0'],
    ['>22.12.0 <22.15', '22.12.1'],
    ['20.x', '20'],
  ])('engines.node « %s » seule : nvm install %s, jamais <version>', (plage, version) => {
    const racine = tempDir();
    writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: 'x', engines: { node: plage } }));
    const [p] = environnementPerime(racine, process.env, 'v18.0.0');
    expect(p.remede).not.toContain('<version>');
    expect(p.remede).toContain(`cd ${racine} && nvm install ${version} && nvm use ${version}, puis relancer`); // L1061 : même forme que .nvmrc
    expect(jouer(`nvm install ${version} && nvm use ${version}`).code).toBe(0);
  });

  it('engines.node sans borne basse lisible (« <18 ») : pas de commande inventée, ni <version>', () => {
    const racine = tempDir();
    writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: 'x', engines: { node: '<18' } }));
    const [p] = environnementPerime(racine, process.env, 'v22.0.0');
    expect(p.remede).not.toContain('<version>');
    expect(p.remede).not.toContain('nvm install');
    expect(p.remede).toContain('nvm ls-remote');
  });
});

describe('L1057 r1 (m5) : au lancement d\'un run (nodeDAbord), le Node refusé avant tout npm ci', () => {
  it('Node hors de engines.node et node_modules en retard : npm ci n\'est pas joué, les deux sont dits', () => {
    const racine = tempDir(), joues: string[] = [];
    writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: 'x', engines: { node: '>=24' } }));
    writeFileSync(join(racine, 'package-lock.json'), verrou({ yaml: '2.9.0' }));
    installe(racine, 'yaml', '2.8.2');
    const r = remettreANiveau({ qui: 'q', racine, node: 'v22.22.3', nodeDAbord: true, lancer: (d) => { joues.push(d); return { code: 0, sortie: '' }; } });
    expect(joues).toEqual([]);
    expect(r.problemes.map((x) => x.probleme)).toEqual([
      './node_modules n\'est pas à jour de ./package-lock.json (1 écart(s) : yaml 2.8.2 installé, 2.9.0 au lockfile)',
      'le Node du PATH de la porte est v22.22.3, package.json (engines.node) demande >=24',
    ]);
  });

  it('Node dans engines.node : npm ci joué comme avant', () => {
    const racine = tempDir(), joues: string[] = [];
    writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: 'x', engines: { node: '>=24' } }));
    writeFileSync(join(racine, 'package-lock.json'), verrou({ yaml: '2.9.0' }));
    installe(racine, 'yaml', '2.8.2');
    remettreANiveau({ qui: 'q', racine, node: 'v24.1.0', nodeDAbord: true, lancer: (d) => { joues.push(d); installe(d, 'yaml', '2.9.0'); return { code: 0, sortie: '' }; } });
    expect(joues).toEqual([racine]);
  });
});
