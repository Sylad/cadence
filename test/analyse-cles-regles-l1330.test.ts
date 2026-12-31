// L1330, relecture du 31-12 (sha 50d537e9e) : une règle nommée « total » ou « lignes » (le SARIF accepte tout ruleId) était prise pour la mesure finale
// d'une clé « fichier|règle[|total] » ; le chemin lu était vide, et un fichier seulement renommé, sa violation déplacée dans la base, était refusé.
// Voisin de la même cause : une règle qui contient « | » était lue comme un bout du chemin.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { jugerOutil, LECTEURS, main } from '../scripts/analyse.mjs';
import { cheminDeCle, serialiser, type Mesure } from '../scripts/qualite.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const TEXTE = 'class A {}\n';
const sarif = (...resultats: [string, string, ('ruleId' | 'rule')?][]) => JSON.stringify({
  runs: [{ results: resultats.map(([uri, id, sous]) => ({
    ...(sous === 'rule' ? { rule: { id } } : { ruleId: id }), locations: [{ physicalLocation: { artifactLocation: { uri } } }],
  })) }],
});

/** Les rapports d'un fichier `f` qui viole la règle `r`, par format qui laisse la règle libre (cpd : la sienne est fixe). */
const RAPPORTS: Record<string, (f: string, r: string) => string> = {
  sarif: (f, r) => sarif([f, r]),
  'sarif (rule.id)': (f, r) => sarif([f, r, 'rule']),
  'pmd-xml': (f, r) => `<pmd><file name="${f}"><violation rule="${r}"></violation></file></pmd>`,
  'checkstyle-xml': (f, r) => `<checkstyle><file name="${f}"><error source="com.x.${r}Check"/></file></checkstyle>`,
  'spotbugs-xml': (f, r) => `<BugCollection><BugInstance type="${r}"><SourceLine sourcepath="${f}"/></BugInstance></BugCollection>`,
  'eslint-json': (f, r) => JSON.stringify([{ filePath: f, messages: [{ ruleId: r, message: 'x' }] }]),
  'cpd-xml': (f) => `<pmd-cpd><duplication lines="12"><file path="${f}"/></duplication></pmd-cpd>`,
};
const mesurer = (racine: string, format: string, fichier: string, regle: string): Mesure => {
  const lecteur = format.split(' ')[0]!;
  const chemin = lecteur === 'eslint-json' ? join(racine, fichier) : fichier;
  return LECTEURS[lecteur]!(RAPPORTS[format]!(chemin, regle), racine, '.', 0);
};

/** `a` au départ, renommé `b` sans changer son contenu ; `ecrite` : la base du lot, `courante` : la mesure. */
function juger(o: { format: string; regle: string; a: string; b: string; mode: 'verifier' | 'ecrire' | 'migrer'; copie?: boolean }) {
  const dir = tempDir();
  const outil = { name: 'scan', baseline: 'b.json', dir: '.', format: o.format.split(' ')[0]!, command: 'true', configs: [] };
  const depart = mesurer(dir, o.format, o.a, o.regle);
  const courante = { ...(o.copie ? depart : {}), ...mesurer(dir, o.format, o.b, o.regle) };
  writeFileSync(join(dir, o.b), TEXTE);
  if (o.copie) writeFileSync(join(dir, o.a), TEXTE);
  writeFileSync(join(dir, outil.baseline), serialiser(o.mode === 'migrer' ? depart : courante));
  const ref = { nom: 'main', base: {}, config: () => serialiser(depart), analyse: [outil], existe: (f: string) => f === o.a, contenu: (f: string) => (f === o.a ? TEXTE : null) };
  const r = jugerOutil(dir, outil, o.mode, courante, ref);
  return { ...r, courante, ecrite: () => JSON.parse(readFileSync(join(dir, outil.baseline), 'utf8')) as Mesure };
}

const libres = Object.keys(RAPPORTS).filter((f) => f !== 'cpd-xml');
const CAS = [
  ...libres.flatMap((format) => ['total', 'lignes'].map((regle) => ({ format, regle, a: 'a.cs', b: 'b.cs' }))),
  // la règle contient « | » : elle ne fait pas partie du chemin
  ...['x|y', 'x|total', 'total|lignes'].map((regle) => ({ format: 'sarif', regle, a: 'a.cs', b: 'b.cs' })),
  // le chemin contient « | » : la règle « total » ne doit pas le couper, ni la règle « x|y » s'y ajouter
  ...['total', 'R', 'x|y'].map((regle) => ({ format: 'sarif', regle, a: 'p|a.cs', b: 'p|b.cs' })),
  { format: 'eslint-json', regle: 'total', a: 'p|a.js', b: 'p|b.js' },
  { format: 'cpd-xml', regle: 'duplication', a: 'p|A.java', b: 'p|B.java' },
];

describe('L1330 : la règle d\'une clé d\'analyse, quel que soit son nom, garde au fichier renommé le crédit de sa source', () => {
  it.each(CAS)('$format, règle « $regle », $a → $b : la porte, --ecrire et --migrer passent', (cas) => {
    for (const mode of ['verifier', 'ecrire', 'migrer'] as const) {
      const r = juger({ ...cas, mode });
      expect(r.code, `${mode} : ${r.texte}`).toBe(0);
      expect(r.ecrite()).toEqual(r.courante);
    }
  });

  it.each(CAS)('$format, règle « $regle » : une copie qui laisse $a reste refusée, les noms rendus tels quels', (cas) => {
    const r = juger({ ...cas, mode: 'migrer', copie: true });
    expect(r.code, r.texte).toBe(1);
    expect(r.texte).toContain(`  ${cas.b}|${cas.regle}`);
    expect([...r.texte].filter((c) => c < ' ' && c !== '\n')).toEqual([]);
  });

  it('une clé jscpd d\'un fichier nommé « total » ou « lignes » garde son chemin, avec ou sans sa mesure', () => {
    for (const f of ['total', 'lignes']) expect([cheminDeCle(`jscpd|${f}`), cheminDeCle(`jscpd|${f}|lignes`)]).toEqual([f, f]);
  });

  it('une source liée dont le crédit ne suffit pas est nommée avec son « | »', () => {
    const dir = tempDir();
    const outil = { name: 'scan', baseline: 'b.json', dir: '.', format: 'sarif', command: 'true', configs: [] };
    const depart = mesurer(dir, 'sarif', 'p|a.cs', 'x|y');
    writeFileSync(join(dir, 'p|b.cs'), TEXTE);
    writeFileSync(join(dir, outil.baseline), serialiser(depart));
    const ref = { nom: 'main', base: {}, config: () => serialiser(depart), analyse: [outil], existe: (f: string) => f === 'p|a.cs', contenu: (f: string) => (f === 'p|a.cs' ? TEXTE : null) };
    const r = jugerOutil(dir, outil, 'migrer', LECTEURS.sarif!(sarif(['p|b.cs', 'x|y'], ['p|b.cs', 'x|y']), dir, '.', 0), ref);
    expect(r.code, r.texte).toBe(1);
    expect(r.texte).toContain('  p|b.cs|x|y : 0 → 2 — fichier neuf : au-delà de ce que sa source a perdu (source la plus proche : p|a.cs)');
  });
});

describe('L1330 : le scénario de la relecture, par la commande et un vrai dépôt', () => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
  const cadence = async (cwd: string, ...argv: string[]) => {
    const l: string[] = [];
    const code = await main(argv, { cwd, out: (x) => l.push(x), err: (x) => l.push(x) });
    return { code, sortie: l.join('\n') };
  };
  // le faux analyseur : une violation de la règle par fichier .cs de src/
  const outil = (regle: string) => `import { readdirSync } from 'node:fs';
console.log(JSON.stringify({ runs: [{ results: readdirSync('src').map((f) => ({ ruleId: ${JSON.stringify(regle)}, locations: [{ physicalLocation: { artifactLocation: { uri: 'src/' + f } } }] })) }] }));
`;

  it.each(['total', 'lignes', 'x|y'])('a.cs renommé b.cs sans changer son contenu, sa violation de règle « %s » déplacée dans la base : code 0', async (regle) => {
    const r = tempDir();
    git(r, 'init', '-q', '-b', 'main');
    mkdirSync(join(r, 'src'));
    writeFileSync(join(r, 'outil.mjs'), outil(regle));
    writeFileSync(join(r, 'cadence.yaml'), 'analyse:\n  - { name: scan, command: node outil.mjs, format: sarif }\n');
    writeFileSync(join(r, 'src/a.cs'), TEXTE);
    expect((await cadence(r, '--init')).code).toBe(0);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base'); git(r, 'checkout', '-qb', 'lot');
    renameSync(join(r, 'src/a.cs'), join(r, 'src/b.cs'));
    writeFileSync(join(r, '.cadence/analyse/scan.json'), serialiser({ [`src/b.cs|${regle}`]: 1 }));
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'renomme');
    const porte = await cadence(r, '--contre', 'main');
    expect(porte.code, porte.sortie).toBe(0);
  });
});
