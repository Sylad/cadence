import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fusionnerBudgets, serialiser, type Budget } from '../scripts/fusion-budget.mjs';
import { lireResolveurs, resolveurDe } from '../src/lead/moteur-conflits.js';
import { tempDir } from './helpers.js';

// Revue 1 de L1104 (M3) : v2/budget.json relevé par deux lots du même jour entre en conflit au report ; scripts/fusion-budget.mjs, déclaré par la
// clé conflicts de cadence.yaml, le fusionne à trois (ancêtre, branche courante, commit reporté) — ou refuse quand la fusion demande le lead (L951).

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(RACINE, 'scripts', 'fusion-budget.mjs');
const base = (): Budget => ({
  noyau: { total: 30, modules: { racine: 10, run: 20 } },
  mesure: { total: 50, modules: { bench: 30, sequence: 20 } },
  hausses: [{ lot: 'L1', module: 'run', budget: 20 }],
});
/** `b` avec le module relevé par le lot (budget, total du groupe, hausse). */
function releve(b: Budget, groupe: 'noyau' | 'mesure', module: string, budget: number, lot: string): Budget {
  const g = b[groupe] as { total: number; modules: Record<string, number> };
  const modules = { ...g.modules, [module]: budget };
  return { ...b, [groupe]: { total: Object.values(modules).reduce((a, x) => a + x, 0), modules }, hausses: [...b.hausses, { lot, module, budget }] };
}

describe('fusionnerBudgets', () => {
  it('deux lots relèvent deux modules différents : les deux budgets, les totaux recalculés, les deux hausses (celles de la branche d\'abord)', () => {
    const ours = releve(base(), 'mesure', 'bench', 35, 'L2'), theirs = releve(base(), 'mesure', 'sequence', 27, 'L3');
    expect(fusionnerBudgets(base(), ours, theirs)).toEqual({
      noyau: { total: 30, modules: { racine: 10, run: 20 } },
      mesure: { total: 62, modules: { bench: 35, sequence: 27 } },
      hausses: [{ lot: 'L1', module: 'run', budget: 20 }, { lot: 'L2', module: 'bench', budget: 35 }, { lot: 'L3', module: 'sequence', budget: 27 }],
    });
  });

  it('deux groupes différents, et l\'ordre des côtés ne change que l\'ordre des hausses', () => {
    const a = releve(base(), 'noyau', 'racine', 12, 'L2'), b = releve(base(), 'mesure', 'bench', 31, 'L3');
    const ab = fusionnerBudgets(base(), a, b), ba = fusionnerBudgets(base(), b, a);
    expect(ab.noyau).toEqual({ total: 32, modules: { racine: 12, run: 20 } });
    expect(ab.mesure).toEqual({ total: 51, modules: { bench: 31, sequence: 20 } });
    expect({ ...ba, hausses: [] }).toEqual({ ...ab, hausses: [] });
    expect(ba.hausses.map((h) => h.lot)).toEqual(['L1', 'L3', 'L2']);
  });

  it('le même module relevé des deux côtés à deux valeurs : refusé, le module, les deux valeurs et la note du lead à écrire sont dits', () => {
    const ours = releve(base(), 'mesure', 'sequence', 25, 'L2'), theirs = releve(base(), 'mesure', 'sequence', 27, 'L3');
    expect(() => fusionnerBudgets(base(), ours, theirs)).toThrow('sequence relevé des deux côtés (20 → 25 sur la branche, 20 → 27 par le lot reporté) : le budget fusionné demande sa propre hausse : écrite par un lot (+150 au plus, avec sa raison, L1268) ou accordée par une note du lead « budget sequence <n> » (L951)');
  });

  it('L1268 : une hausse d\'office garde sa raison et sa version à la fusion et dans le fichier écrit', () => {
    const doffice = { lot: 'L3', module: 'sequence', budget: 27, raison: 'rejouer seul un test rouge', version: '3.3.0' };
    const ours = releve(base(), 'mesure', 'bench', 35, 'L2');
    const theirs = { ...releve(base(), 'mesure', 'sequence', 27, 'L3'), hausses: [...base().hausses, doffice] };
    const f = fusionnerBudgets(base(), ours, theirs);
    expect(f.hausses.at(-1)).toEqual(doffice);
    expect(serialiser(f)).toContain('{ "lot": "L3", "module": "sequence", "budget": 27, "raison": "rejouer seul un test rouge", "version": "3.3.0" }');
  });

  it('le même module relevé des deux côtés à la même valeur : gardé, les deux hausses', () => {
    const ours = releve(base(), 'mesure', 'sequence', 27, 'L2'), theirs = releve(base(), 'mesure', 'sequence', 27, 'L3');
    const f = fusionnerBudgets(base(), ours, theirs);
    expect(f.mesure).toEqual({ total: 57, modules: { bench: 30, sequence: 27 } });
    expect(f.hausses.slice(1)).toEqual([{ lot: 'L2', module: 'sequence', budget: 27 }, { lot: 'L3', module: 'sequence', budget: 27 }]);
  });

  it('un seul côté change : c\'est lui ; une hausse déjà des deux côtés n\'est pas doublée ; une hausse retirée par un côté le reste', () => {
    const ours = releve(base(), 'mesure', 'bench', 35, 'L2');
    expect(fusionnerBudgets(base(), ours, base())).toEqual(ours);
    expect(fusionnerBudgets(base(), base(), ours)).toEqual(ours);
    expect(fusionnerBudgets(base(), ours, ours)).toEqual(ours);
    const sans = { ...base(), hausses: [] };
    expect(fusionnerBudgets(base(), ours, sans).hausses).toEqual([{ lot: 'L2', module: 'bench', budget: 35 }]);
    expect(fusionnerBudgets(base(), sans, ours).hausses).toEqual([{ lot: 'L2', module: 'bench', budget: 35 }]);
  });

  it('un module ajouté par un côté, baissé par l\'autre : gardés ; un total faux d\'un côté est recalculé', () => {
    const ours: Budget = { ...base(), noyau: { total: 999, modules: { racine: 10, run: 20, neuf: 5 } } };
    const theirs: Budget = { ...base(), mesure: { total: 45, modules: { bench: 25, sequence: 20 } } };
    const f = fusionnerBudgets(base(), ours, theirs);
    expect(f.noyau).toEqual({ total: 35, modules: { racine: 10, run: 20, neuf: 5 } });
    expect(f.mesure).toEqual({ total: 45, modules: { bench: 25, sequence: 20 } });
  });

  it('serialiser rend le fichier du dépôt à l\'octet près', () => {
    const texte = readFileSync(join(RACINE, 'v2', 'budget.json'), 'utf8');
    expect(serialiser(JSON.parse(texte) as Budget)).toBe(texte);
  });
});

describe('scripts/fusion-budget.mjs dans un cherry-pick en conflit', () => {
  const g = (cwd: string, ...a: string[]): string =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  /** Un dépôt où main et la branche `lot` relèvent chacun budget.json depuis `base()` ; le cherry-pick du lot sur main est arrêté sur le conflit. */
  function enConflit(ours: Budget, theirs: Budget): string {
    const d = tempDir();
    const ecrire = (b: Budget, m: string): void => { writeFileSync(join(d, 'budget.json'), serialiser(b)); g(d, 'add', '-A'); g(d, 'commit', '-qm', m); };
    g(d, 'init', '-q', '-b', 'main');
    ecrire(base(), 'base');
    g(d, 'checkout', '-q', '-b', 'lot');
    ecrire(theirs, 'lot');
    g(d, 'checkout', '-q', 'main');
    ecrire(ours, 'main');
    expect(spawnSync('git', ['cherry-pick', 'lot'], { cwd: d }).status).toBe(1);
    return d;
  }
  const jouer = (d: string, ...a: string[]) => spawnSync(process.execPath, [SCRIPT, ...a], { cwd: d, encoding: 'utf8' });

  it('modules différents : le fichier fusionné est écrit, code 0', () => {
    const ours = releve(base(), 'mesure', 'bench', 35, 'L2'), theirs = releve(base(), 'mesure', 'sequence', 27, 'L3');
    const d = enConflit(ours, theirs);
    const r = jouer(d, 'budget.json');
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(d, 'budget.json'), 'utf8')).toBe(serialiser(fusionnerBudgets(base(), ours, theirs)));
  });

  it('même module : code 1, la cause sur stderr, le fichier laissé avec ses marques (le moteur abandonne le report)', () => {
    const d = enConflit(releve(base(), 'mesure', 'sequence', 25, 'L2'), releve(base(), 'mesure', 'sequence', 27, 'L3'));
    const avant = readFileSync(join(d, 'budget.json'), 'utf8');
    const r = jouer(d, 'budget.json');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('sequence relevé des deux côtés');
    expect(readFileSync(join(d, 'budget.json'), 'utf8')).toBe(avant);
    expect(avant).toContain('<<<<<<< ');
  });

  it('hors conflit (pas de version dans l\'index), ou sans fichier : code 2, rien d\'écrit', () => {
    const d = tempDir();
    g(d, 'init', '-q', '-b', 'main');
    writeFileSync(join(d, 'budget.json'), serialiser(base()));
    g(d, 'add', '-A');
    g(d, 'commit', '-qm', 'base');
    const r = jouer(d, 'budget.json');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('budget.json n\'est pas en conflit');
    expect(readFileSync(join(d, 'budget.json'), 'utf8')).toBe(serialiser(base()));
    expect(jouer(d).status).toBe(2);
  });

  it('une version qui n\'est pas du JSON : code 1, le côté nommé', () => {
    const d = enConflit(releve(base(), 'mesure', 'bench', 35, 'L2'), releve(base(), 'mesure', 'sequence', 27, 'L3'));
    // l'index du côté reporté remplacé par un texte illisible
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: d, input: '{ pas du json', encoding: 'utf8' }).trim();
    execFileSync('git', ['update-index', '--index-info'], { cwd: d, input: `100644 ${blob} 3\tbudget.json\n` });
    const r = jouer(d, 'budget.json');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('version du commit reporté (:3:) illisible');
  });
});

describe('la clé conflicts du dépôt', () => {
  it('déclare le script pour v2/budget.json, et pour lui seul', () => {
    const r = lireResolveurs(join(RACINE, 'cadence.yaml'));
    expect(resolveurDe(r, 'v2/budget.json')?.command).toBe('node scripts/fusion-budget.mjs');
    expect(resolveurDe(r, 'v2/budget.json.bak')).toBeUndefined();
    expect(resolveurDe(r, 'budget.json')).toBeUndefined();
  });

  it('lireResolveurs : chaque refus de forme', () => {
    const f = join(tempDir(), 'cadence.yaml');
    const lire = (yaml: string): unknown => { writeFileSync(f, yaml); return lireResolveurs(f); };
    expect(lire('autre: 1\n')).toEqual([]);
    expect(lire('conflicts:\n  - { paths: "a/**", command: " x y " }\n')).toEqual([{ paths: ['a/**'], command: 'x y' }]);
    expect(() => lire('conflicts: oui\n')).toThrow('conflicts : liste attendue');
    expect(() => lire('conflicts: [3]\n')).toThrow('conflicts[0] : objet attendu');
    expect(() => lire('conflicts: [{ paths: [a], command: x, cases: [y] }]\n')).toThrow('conflicts[0].cases inconnu');
    expect(() => lire('conflicts: [{ command: x }]\n')).toThrow('conflicts[0].paths : au moins un motif');
    expect(() => lire('conflicts: [{ paths: [a] }]\n')).toThrow('conflicts[0].command : une commande non vide attendue');
    expect(() => lire('conflicts: [{ paths: [a], command: "  " }]\n')).toThrow('conflicts[0].command');
  });
});
