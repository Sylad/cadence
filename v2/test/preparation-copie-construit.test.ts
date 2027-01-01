// Relecture de L1377, défaut 4 : quand porte.gate.install construit quelque chose depuis les sources (prepare ou postinstall de npm, un script qui compile,
// un « pip install . »), une correction du source la fait rejouer. Sans cela la porte jugeait le dist/ d'avant la correction.
// Quand ce fichier tourne : la porte rapide d'un lot qui touche le module, la suite entière de la porte de fin, et la CI, avant l'arrivée sur main.
import { describe, expect, it } from 'vitest';
import { depot } from './run-outils.js';
import { ecrire, lire, preparer, valide, type Run } from './preparation-outils.js';

/** Un dépôt sur la même copie : `code` est le source, `fichiers` ce qui l'installe. */
function projet(install: string, fichiers: Record<string, string>) {
  const d = depot();
  ecrire(d, '.gitignore', 'node_modules\ndist\n.venv\njournal\n'); ecrire(d, 'code', 'faux\n');
  ecrire(d, 'cadence.yaml', `porte:\n  gate: { install: '${install}' }\n`);
  for (const [f, t] of Object.entries(fichiers)) ecrire(d, f, t);
  valide(d);
  const e = { repo: d, worktree: d } as Run;
  return { d, e, corrige: () => { ecrire(d, 'code', 'juste\n'); valide(d); return preparer(e); } };
}
const paquet = (scripts: Record<string, string>) => ({
  'package.json': JSON.stringify({ name: 'x', version: '1.0.0', scripts }),
  'package-lock.json': '{"name":"x","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"x","version":"1.0.0"}}}',
});
const COPIE_PIP = 'mkdir -p .venv/lib/python3/site-packages/x-1.dist-info && cp code .venv/lib/python3/site-packages/x.py && '
  + 'printf "{\\"url\\": \\"file://%s\\", \\"dir_info\\": {}}" "$PWD" > .venv/lib/python3/site-packages/x-1.dist-info/direct_url.json';

describe('porte.gate.install qui construit depuis les sources (L1377)', () => {
  it.each([
    ['prepare de npm', 'npm ci', paquet({ prepare: 'mkdir -p dist && cp code dist/code' }), 'dist/code'],
    ['postinstall de npm, qui écrit dans node_modules', 'npm ci', paquet({ postinstall: 'mkdir -p node_modules && cp code node_modules/genere' }), 'node_modules/genere'],
    ['un script qui compile', 'sh construit.sh', { 'construit.sh': 'mkdir -p dist && cp code dist/code\n' }, 'dist/code'],
    ['« pip install . », une copie du source dans la venv', 'sh pip.sh', { 'pip.sh': COPIE_PIP }, '.venv/lib/python3/site-packages/x.py'],
  ])('%s : le source corrigé est reconstruit avant la porte suivante', (_, install, fichiers, construit) => {
    const p = projet(install, fichiers);
    expect(preparer(p.e)).toContain('environnement préparé');
    expect(lire(p.d, construit)).toBe('faux\n');
    expect(p.corrige()).toContain('environnement préparé');
    expect(lire(p.d, construit)).toBe('juste\n');
  });

  it('même arbre (un commit vide, un rebase sans changement) : pas rejouée', () => {
    const p = projet('sh construit.sh', { 'construit.sh': 'mkdir -p dist && cp code dist/code\n' });
    preparer(p.e); valide(p.d);
    expect(preparer(p.e)).toBe('');
  });

  it.each([
    ['ses dépendances seules', 'mkdir -p node_modules/.bin && touch node_modules/.bin/o', {}],
    ['un journal à la racine', 'echo jouee >> journal', {}],
    ['npm sans script de cycle de vie', 'npm ci', paquet({ test: 'true' })],
    ['npm ci --ignore-scripts', 'npm ci --ignore-scripts', paquet({ prepare: 'false' })],
  ])('une commande qui n\'écrit que %s n\'est pas rejouée par un source corrigé', (_, install, fichiers) => {
    const p = projet(install, fichiers);
    expect(preparer(p.e)).toContain('environnement préparé');
    expect(p.corrige()).toBe('');
  });
});
