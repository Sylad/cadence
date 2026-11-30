import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOrchestrateConfig } from '../src/config.js';
import { acceptCommands, isAcceptList, acceptRoot, acceptText, planAcceptRuns } from '../src/orchestrate/accept.js';

// @ts-expect-error gabarit .mjs livré tel quel, sans déclaration de types
import { acceptationOnly } from '../templates/acceptation-runner.mjs';
import { tempDir } from './helpers.js';

describe('liste de lanceurs : commandes et racines', () => {
  it('une chaîne reste une commande, une liste en garde l’ordre, absente = aucune', () => {
    expect(acceptCommands('npx vitest')).toEqual(['npx vitest']);
    expect(acceptCommands(['a', 'b'])).toEqual(['a', 'b']);
    expect(acceptCommands(undefined)).toEqual([]);
  });

  it('la racine d’une commande est le dossier de son cd initial, sinon le dépôt', () => {
    expect(acceptRoot('cd frontend && npx vitest run')).toBe('frontend');
    expect(acceptRoot('  cd ./backend/ && npx jest')).toBe('backend');
    expect(acceptRoot('cd "apps/web ui" && npx vitest')).toBe('apps/web ui');
    expect(acceptRoot("cd 'api' && x")).toBe('api');
    expect(acceptRoot('npx vitest run -c v.config.ts')).toBe('');
    expect(acceptRoot('echo cd frontend && x')).toBe('');
    expect(acceptRoot('cd .. && x')).toBe('');
  });

  it('une commande sans fichier sous sa racine n’est pas lancée, un fichier sous aucune racine est un orphelin', () => {
    const cmds = ['cd frontend && a', 'cd backend && b'];
    expect(planAcceptRuns(cmds, ['frontend/x.test.ts'])).toEqual({ runs: [{ command: 'cd frontend && a', root: 'frontend' }], orphans: [] });
    expect(planAcceptRuns(cmds, ['frontend/x.test.ts', 'docs/y.test.ts', 'frontendish/z.test.ts'])).toEqual({ runs: [{ command: 'cd frontend && a', root: 'frontend' }], orphans: ['docs/y.test.ts', 'frontendish/z.test.ts'] });
    expect(planAcceptRuns(['a'], ['frontend/x.test.ts', 'y.test.ts'])).toEqual({ runs: [{ command: 'a', root: '' }], orphans: [] });
  });

  it('une chaîne seule garde le dépôt pour racine, même avec un cd initial (comportement d’avant la liste)', () => {
    expect(planAcceptRuns(['cd frontend && a'], ['frontend/x.test.ts', 'y.test.ts'], true)).toEqual({ runs: [{ command: 'cd frontend && a', root: '' }], orphans: [] });
    expect(planAcceptRuns(['cd frontend && a'], ['y.test.ts'])).toEqual({ runs: [], orphans: ['y.test.ts'] });
  });

  it('le brief donne toutes les commandes et leur racine', () => {
    const t = acceptText({ fiche: 'f', maquette: 'm', acceptation: 'a.json', command: ['cd frontend && vt', 'cd backend && jest'] });
    expect(t).toContain('`cd frontend && vt`');
    expect(t).toContain('`cd backend && jest`');
    expect(t).toMatch(/only the files listed under its root/);
    expect(acceptText({ fiche: 'f', maquette: 'm', acceptation: 'a.json', command: 'vt' })).not.toMatch(/only the files listed under its root/);
  });
});

describe('liste de lanceurs : cadence.yaml', () => {
  const read = (yaml: string) => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), yaml);
    return readOrchestrateConfig(join(dir, 'cadence.yaml'));
  };
  it('lit une liste de commandes, rognées', () => {
    expect(read('orchestrate:\n  accept:\n    - cd frontend && npx vitest run \n    - cd backend && npx jest\n').accept).toEqual(['cd frontend && npx vitest run', 'cd backend && npx jest']);
  });
  it('une chaîne reste une chaîne', () => {
    expect(read('orchestrate:\n  accept: npx vitest\n').accept).toBe('npx vitest');
  });
  it('refuse une liste vide ou un élément vide ou qui n’est pas une chaîne', () => {
    expect(() => read('orchestrate:\n  accept: []\n')).toThrow(/accept : commande non vide/);
    expect(() => read('orchestrate:\n  accept: [a, " "]\n')).toThrow(/accept : commande non vide/);
    expect(() => read('orchestrate:\n  accept: [a, 3]\n')).toThrow(/accept : commande non vide/);
  });
});

describe('liste de lanceurs : gabarit acceptation-runner.mjs', () => {
  const projet = () => {
    const root = tempDir();
    mkdirSync(join(root, 'docs/specs/p'), { recursive: true });
    const json = join(root, 'docs/specs/p/acceptation-L1.json');
    writeFileSync(json, JSON.stringify({ lot: 'L1', fiche: 'f', fichiers: ['frontend/src/a.test.ts', 'backend/src/b.test.ts', 'backend/src/c.test.ts', 'e2e/d.test.ts'], vert: false }));
    return json;
  };
  it('ne rend que les fichiers sous la racine du lanceur, relatifs à elle', () => {
    expect(acceptationOnly(projet(), 'backend')).toEqual(['src/b.test.ts', 'src/c.test.ts']);
    expect(acceptationOnly(projet(), './frontend/')).toEqual(['src/a.test.ts']);
  });
  it('sans racine : tous les fichiers, comme avant ; la racine vient de CADENCE_ACCEPTATION_ROOT', () => {
    expect(acceptationOnly(projet())).toHaveLength(4);
    process.env.CADENCE_ACCEPTATION_ROOT = 'backend';
    try {
      expect(acceptationOnly(projet())).toEqual(['src/b.test.ts', 'src/c.test.ts']);
    } finally {
      delete process.env.CADENCE_ACCEPTATION_ROOT;
    }
  });
});

describe('liste de lanceurs : brief et cycle décident par la même fonction', () => {
  const cas: [string, string | string[], boolean][] = [
    ['une chaîne', 'cd frontend && vt', false],
    ['une liste de 1 élément', ['cd frontend && vt'], true],
    ['une liste de 2 éléments', ['cd frontend && vt', 'cd backend && jest'], true],
  ];
  it.each(cas)('%s : isAcceptList, planAcceptRuns et le brief concordent', (_nom, accept, liste) => {
    expect(isAcceptList(accept)).toBe(liste);
    const plan = planAcceptRuns(acceptCommands(accept), ['frontend/a.test.ts'], !isAcceptList(accept));
    expect(plan.runs[0].root).toBe(liste ? 'frontend' : '');
    const brief = acceptText({ fiche: 'f', maquette: 'm', acceptation: 'a.json', command: accept });
    expect(/only the files listed under its root/.test(brief)).toBe(liste);
  });
});

