import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BancInvalide } from '../src/bench/banc.js';
import { chargerSequence } from '../src/sequence/sequence.js';
import { passageSequencesEnParallele } from '../src/sequence/parallele.js';
import { runId } from '../src/sequence/passage.js';
import { dossierTemp } from './temp.js';
import { solutionDeReference } from '../../scripts/temoins-calibrage.mjs';

const SEQ = `projet: ol-companion
source: SRC
base: e91b65c
install: npm ci
tests: npm test
suite_projet: { vitest_json: npx vitest run --outputFile=<sortie>/r.json, build: npm run build }
etapes:
  - { k: 1, lot: L1, demande: e1/demande.md, pieces: [docs/spec.pdf], references_depot: [docs/norme.md], taille: retouche }
  - { k: 2, lot: L2, demande: e2/demande.md, pieces: [], taille: fonction }
`;
const SEC = `caches:
  1: { fichiers: [e1.test.ts], commande: npx vitest e1 }
  2: { fichiers: [e2.test.ts], commande: npx vitest e2 }
regression:
  a_partir_de: 2
  fichiers: [reg.test.ts]
  commande: npx vitest reg
`;

const ECRAN = '# Mesure\n\n## Écran\n\nnpm run start:local (API locale, jamais la prod), captures 1440 et 390 px\n';
/** L1089 : la source en dépôt git, deux commits ; dans les textes, BASE et SOLUTION valent leurs sha (base: e91b65c devient la vraie base). */
function source(dir: string): { base: string; solution: string } {
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('commit', '-q', '--allow-empty', '-m', 'base'); const base = git('rev-parse', 'HEAD');
  writeFileSync(join(dir, 'solution.txt'), 'le vrai lot'); git('add', '.'); git('commit', '-q', '-m', 'solution'); git('branch', 'solution'); return { base, solution: git('rev-parse', 'HEAD') };
}
const SOL = `${SEC}reference: SOLUTION\n`;
function racine(seq = SEQ, sec = SEC, mesure?: string): string {
  const r = dossierTemp('seq-');
  mkdirSync(join(r, 'src'));
  if (sec.includes('reference:')) { const g = source(join(r, 'src')); seq = seq.replace('e91b65c', g.base); sec = sec.replaceAll('SOLUTION', g.solution).replaceAll('BASE', g.base); }
  seq = seq.replace('SRC', join(r, 'src'));
  const d = join(r, 'sequences', 's1');
  const s = join(r, 'secrets', 'sequences', 's1');
  for (const x of ['docs', 'e1', 'e2']) mkdirSync(join(d, x), { recursive: true });
  mkdirSync(s, { recursive: true });
  for (const f of ['e1/demande.md', 'e2/demande.md', 'docs/spec.pdf']) writeFileSync(join(d, f), 'x');
  for (const f of ['e1.test.ts', 'e2.test.ts', 'reg.test.ts']) writeFileSync(join(s, f), 'x');
  writeFileSync(join(d, 'sequence.yaml'), seq);
  writeFileSync(join(s, 'sequence-secrets.yaml'), sec);
  if (mesure !== undefined) writeFileSync(join(s, 'mesure.md'), mesure);
  return r;
}
const refus = (seq: string, motif: RegExp, sec = SEC, mesure?: string) => {
  const r = racine(seq, sec, mesure);
  expect(() => chargerSequence(r, 's1')).toThrow(BancInvalide);
  expect(() => chargerSequence(r, 's1')).toThrow(motif);
};

describe('séquence', () => {
  it('charge une séquence valide', () => {
    const r = racine();
    const s = chargerSequence(r, 's1');
    expect(s).toMatchObject({ id: 's1', projet: 'ol-companion', base: 'e91b65c', tests: 'npm test' });
    expect(s.secrets).toBe(join(r, 'secrets', 'sequences', 's1'));
    expect(s.etapes.map((e) => [e.k, e.taille])).toEqual([[1, 'retouche'], [2, 'fonction']]);
    expect(s.etapes[0].demande).toBe(join(s.dir, 'e1/demande.md'));
    expect(s.etapes.map((e) => e.references_depot)).toEqual([['docs/norme.md'], []]);
    expect(s.suite_projet).toEqual({ vitest_json: 'npx vitest run --outputFile=<sortie>/r.json', build: 'npm run build', portee: 'Suite mesurée : tout le dépôt' });
    const avecCd = chargerSequence(racine(SEQ.replace('vitest_json: npx', 'vitest_json: cd frontend && npx')), 's1').suite_projet.portee;
    expect(avecCd).toBe('Suite mesurée : frontend uniquement (le reste du dépôt est vu par le juge final)');
    expect(chargerSequence(racine(SEQ.replace('build: npm run build', 'build: npm run build, portee: "Suite mesurée : frontend uniquement (API et SLD vus par le juge final)"')), 's1')
      .suite_projet.portee).toBe('Suite mesurée : frontend uniquement (API et SLD vus par le juge final)');
    expect(s.etapes[0].pieces).toEqual([join(s.dir, 'docs/spec.pdf')]);
    expect(s.caches[2]).toEqual({ fichiers: [join(s.secrets, 'e2.test.ts')], commande: 'npx vitest e2' });
    expect(s.regression).toEqual({ a_partir_de: 2, fichiers: [join(s.secrets, 'reg.test.ts')], commande: 'npx vitest reg' });
  });
  it('refuse une séquence sans base', () => refus(SEQ.replace('base: e91b65c\n', ''), /base/));
  it('refuse une taille inconnue', () => refus(SEQ.replace('fonction', 'grosse'), /taille/));
  it('refuse une pièce absente', () => refus(SEQ.replace('docs/spec.pdf', 'docs/nope.pdf'), /pièce.*nope\.pdf/));
  it('refuse des étapes non numérotées 1..n', () => refus(SEQ.replace('k: 2', 'k: 3'), /étape.*1\.\.2/));
  it('refuse une demande absente', () => refus(SEQ.replace('e2/demande.md', 'zz/demande.md'), /demande.*zz\/demande\.md/));
  it('refuse une séquence sans étapes', () => refus(SEQ.replace(/etapes:[\s\S]*/, 'etapes: []\n'), /etapes/));
  it('refuse un test caché absent ou une étape sans cache', () => {
    refus(SEQ, /caché.*absent\.ts/, SEC.replace('[e1.test.ts]', '[absent.ts]'));
    refus(SEQ, /caches.*2/, SEC.replace(/  2: .*\n/, ''));
  });
  it('refuse des fichiers cachés vides, une clé de cache en trop', () => {
    refus(SEQ, /vide/, SEC.replace('[e1.test.ts]', '[]'));
    refus(SEQ, /clé « 3 »/, SEC.replace('regression:', '  3: { fichiers: [e1.test.ts], commande: x }\nregression:'));
  });
  it('refuse un chemin caché hors du dossier des secrets', () => {
    refus(SEQ, /sort du dossier des secrets/, SEC.replace('[e1.test.ts]', '[../autre.ts]'));
    refus(SEQ, /sort du dossier des secrets/, SEC.replace('[reg.test.ts]', '[/etc/hostname]'));
  });
  it('refuse un chemin public hors du dossier de la séquence', () => {
    refus(SEQ.replace('e1/demande.md', '../e1/demande.md'), /demande.*sort du dossier/);
    refus(SEQ.replace('docs/spec.pdf', '/etc/hostname'), /pièce.*sort du dossier/);
    refus(SEQ.replace('docs/spec.pdf', '../../../secrets/sequences/s1/e1.test.ts'), /pièce.*sort du dossier/);
  });
  it('refuse une source absente, un yaml absent ou invalide', () => {
    refus(SEQ.replace('SRC', '/nope/xx'), /source/);
    refus('a: [', /YAML invalide.*sequence\.yaml/);
    refus(SEQ, /YAML invalide.*sequence-secrets\.yaml/, 'a: [');
    expect(() => chargerSequence(racine(), 'zz')).toThrow(/sequence\.yaml absent/);
  });
  it('refuse une demande hors de son dossier d\'étape, une référence hors du dépôt, une suite_projet sans <sortie>', () => {
    refus(SEQ.replace('e1/demande.md', 'docs/spec.pdf'), /demande\.md/);
    refus(SEQ.replace('e1/demande.md', 'demande.md'), /dossier de l'étape/);
    refus(SEQ.replace('[docs/norme.md]', '[../x.md]'), /référence.*hors du dépôt/);
    refus(SEQ.replace('[docs/norme.md]', '[/etc/hostname]'), /référence.*hors du dépôt/);
    refus(SEQ.replace('<sortie>/r.json', 'r.json'), /suite_projet/);
    refus(SEQ.replace(', build: npm run build', ''), /suite_projet/);
  });
  it('R35 : sorties attendues facultatives, par étape, dans les secrets ; aplaties dans l\'ordre des étapes', () => {
    expect(chargerSequence(racine(), 's1').sorties).toEqual([]);
    const s = chargerSequence(racine(SEQ, `${SOL}sorties:\n  2: [légende du globe en D/A quand D/A est choisi, "réponse /api/x : champ y"]\n  1: [cartouche à 3 h]\n`, ECRAN), 's1');
    expect(s.sorties).toEqual([{ k: 1, sortie: 'cartouche à 3 h' }, { k: 2, sortie: 'légende du globe en D/A quand D/A est choisi' }, { k: 2, sortie: 'réponse /api/x : champ y' }]);
  });
  it('R35 : refuse des sorties mal formées (étape inconnue, liste vide, texte vide, pas une liste)', () => {
    refus(SEQ, /sorties.*clé « 3 »/, `${SEC}sorties:\n  3: [a]\n`);
    refus(SEQ, /sorties 1/, `${SEC}sorties:\n  1: []\n`);
    refus(SEQ, /sorties 1/, `${SEC}sorties:\n  1: ["a", ""]\n`);
    refus(SEQ, /sorties 2/, `${SEC}sorties:\n  2: a\n`);
    refus(SEQ, /sorties/, `${SEC}sorties: [a]\n`);
    // m5 : clé présente mais nulle ou d'un mauvais type
    for (const v of ['', '~', '3', 'a', 'true']) refus(SEQ, /« sorties » doit associer/, `${SEC}sorties: ${v}\n`, ECRAN);
  });
  it('B1 : des sorties déclarées exigent dans les secrets un mesure.md avec une section « Écran » (lancer l\'app sans toucher la prod)', () => {
    const so = `${SOL}sorties:\n  1: [cartouche à 3 h]\n`;
    refus(SEQ, /mesure\.md.*Écran/, so);
    refus(SEQ, /mesure\.md.*Écran/, so, '# Mesure\n\nÉcran : npm start\n'); // pas un titre
    expect(chargerSequence(racine(SEQ, so, '## Section Écran locale\nx'), 's1').sorties).toHaveLength(1);
    expect(chargerSequence(racine(), 's1').sorties).toEqual([]); // sans sorties : mesure.md facultatif
  });
  it('L1089 : des sorties déclarées exigent la solution de référence (témoin « oui »), un commit de la source qui descend strictement de la base', () => {
    const so = (ref: string) => `${SEC}${ref}sorties:\n  1: [cartouche à 3 h]\n`;
    const r = racine(SEQ, so('reference: SOLUTION\n'), ECRAN), s = chargerSequence(r, 's1');
    expect(s.reference).toMatch(/^[0-9a-f]{40}$/);
    expect(chargerSequence(racine(), 's1').reference).toBeUndefined(); // sans sorties : rien à calibrer
    refus(SEQ, /« reference » de sequence-secrets\.yaml.*L1089\) : manquant/, so('reference: SOLUTION\n').replace('reference: SOLUTION\n', '') + '# reference:\n', ECRAN);
    refus(SEQ, /« reference ».*« zzz » n'est pas un commit de /, so('reference: zzz\n'), ECRAN);
    refus(SEQ, /« reference ».*est la base elle-même/, so('reference: BASE\n'), ECRAN); // deux témoins identiques ne calibrent rien
    refus(SEQ, /« reference ».*est la base elle-même/, so('reference: solution~1\n'), ECRAN); // autre écriture, même commit : comparés en sha complet
    const d = dossierTemp('src-'), g = source(d); // base en sha court, référence en sha complet du même commit : refusée
    expect(solutionDeReference(d, g.base.slice(0, 7), g.base)).toEqual({ refus: `${g.base} est la base elle-même` });
    expect(solutionDeReference(d, g.base.slice(0, 7), 'solution')).toEqual({ sha: g.solution, base: g.base }); // revue L1089 : la base validée, en sha
    expect(solutionDeReference(d, 'zzz', 'solution')).toEqual({ refus: `la base « zzz » n'est pas un commit de ${d}` });

  });
  it('L1089 : une branche donnée pour référence est résolue en sha au chargement ; avancée ensuite, elle ne change pas le témoin chargé', () => {
    const r = racine(SEQ, `${SEC}reference: solution\nsorties:\n  1: [cartouche à 3 h]\n`.replace('reference: solution', 'reference: solution\n# BASE'), ECRAN);
    const s = chargerSequence(r, 's1'), git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: join(r, 'src'), encoding: 'utf8' }).trim();
    expect(s.reference).toBe(git('rev-parse', 'solution'));
    git('checkout', '-q', 'solution'); git('commit', '-q', '--allow-empty', '-m', 'plus tard');
    expect(s.reference).not.toBe(git('rev-parse', 'solution')); // la donnée chargée ne suit pas la branche
    expect(chargerSequence(r, 's1').reference).toBe(git('rev-parse', 'solution')); // un nouveau chargement, si
  });
  it('L1089 : une référence qui ne descend pas de la base est refusée (autre branche)', () => {
    const r = racine(SEQ, `${SEC}reference: SOLUTION\nsorties:\n  1: [cartouche à 3 h]\n`, ECRAN);
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: join(r, 'src'), encoding: 'utf8' }).trim();
    git('checkout', '-q', '--orphan', 'ailleurs'); git('commit', '-q', '--allow-empty', '-m', 'sans lien');
    writeFileSync(join(r, 'secrets', 'sequences', 's1', 'sequence-secrets.yaml'), `${SEC}reference: ailleurs\nsorties:\n  1: [cartouche à 3 h]\n`);
    expect(() => chargerSequence(r, 's1')).toThrow(/« reference ».* ne descend pas de la base/);
  });
  it('L1089 (D-87, deux entrées, même résultat) : un commit vide ou un aller-retour a l\'arbre de la base, donc deux témoins identiques : refusé au chargement', () => {
    const r = racine(SEQ, `${SEC}reference: solution\nsorties:\n  1: [cartouche à 3 h]\n`, ECRAN), src = join(r, 'src');
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: src, encoding: 'utf8' }).trim();
    const base = git('rev-parse', 'solution~1');
    git('checkout', '-q', '-b', 'vide', base); git('commit', '-q', '--allow-empty', '-m', 'rien');
    expect(solutionDeReference(src, base, 'vide')).toEqual({ refus: `${git('rev-parse', 'vide')} a le même arbre que la base : les deux témoins seraient la même copie` });
    git('checkout', '-q', '-b', 'aller-retour', base); writeFileSync(join(src, 'f.txt'), 'x'); git('add', '.'); git('commit', '-q', '-m', 'aller');
    git('rm', '-q', 'f.txt'); git('commit', '-q', '-m', 'retour');
    expect(solutionDeReference(src, base, 'aller-retour')).toMatchObject({ refus: expect.stringMatching(/a le même arbre que la base/) });
    expect(solutionDeReference(src, base, 'aller-retour~1')).toMatchObject({ sha: git('rev-parse', 'aller-retour~1') }); // l'aller seul change l'arbre
    writeFileSync(join(r, 'secrets', 'sequences', 's1', 'sequence-secrets.yaml'), `${SEC}reference: vide\nsorties:\n  1: [cartouche à 3 h]\n`);
    expect(() => chargerSequence(r, 's1')).toThrow(/« reference ».* a le même arbre que la base/); // avant tout bras
  });
  it('L1089 (D-87, message vrai) : une panne de git (source qui n\'est plus un dépôt) est dite comme telle, jamais « n\'est pas un commit »', () => {
    const d = dossierTemp('pas-depot-');
    const r = solutionDeReference(d, 'e91b65c', 'solution') as { refus: string };
    expect(r.refus).toMatch(new RegExp(`^git rev-parse dans ${d} en échec : fatal: not a git repository`));
    expect(r.refus).not.toMatch(/n'est pas un commit/);
    expect(solutionDeReference(join(d, 'absent'), 'e91b65c', 'solution')).toMatchObject({ refus: expect.stringMatching(/^git rev-parse dans .*absent en échec : /) });
  });
  it('L1089 (D-87, donnée périmée) : la référence épinglée par le parent prime sur la branche du fichier, qui a avancé depuis', () => {
    const r = racine(SEQ, `${SEC}reference: solution\nsorties:\n  1: [cartouche à 3 h]\n`, ECRAN);
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: join(r, 'src'), encoding: 'utf8' }).trim();
    const avant = chargerSequence(r, 's1').reference!;
    git('checkout', '-q', 'solution'); writeFileSync(join(r, 'src', 'plus.txt'), 'plus tard'); git('add', '.'); git('commit', '-q', '-m', 'plus tard');
    expect(chargerSequence(r, 's1', { reference: avant }).reference).toBe(avant);
    expect(() => chargerSequence(r, 's1', { reference: 'zzz' })).toThrow(/« zzz » n'est pas un commit/); // épinglée, elle est vérifiée comme celle du fichier
  });
  it('L1089 (D-87, séquence concurrente) : en parallèle, chaque répétition reçoit la référence résolue par le parent, même si la branche avance entre deux départs', async () => {
    const r = racine(SEQ, `${SEC}reference: solution\nsorties:\n  1: [cartouche à 3 h]\n`, ECRAN), src = join(r, 'src');
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: src, encoding: 'utf8' }).trim();
    writeFileSync(join(r, 'brief.md'), 'b'); writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\n`);
    const resolue = git('rev-parse', 'solution'), vus = join(r, 'taches.jsonl'), enfant = join(r, 'enfant.mjs');
    // l'enfant note sa tâche puis fait avancer la branche : le départ suivant la voit déjà déplacée
    writeFileSync(enfant, `import fs from 'node:fs'; import cp from 'node:child_process';
const f = process.argv.at(-1); fs.appendFileSync(${JSON.stringify(vus)}, fs.readFileSync(f, 'utf8') + '\\n');
const o = { cwd: ${JSON.stringify(src)} }; cp.execSync('git checkout -q solution && date +%s%N > n.txt && git add n.txt && git -c user.email=t@t -c user.name=t commit -qm n', o);`);
    const echecs: string[] = [];
    await passageSequencesEnParallele({ racine: r, id: 's1', ref: 'A', cand: 'C', juge: 'opus', exec: () => ({ stdout: '', code: 1 }), maintenant: new Date(), empreinte: 'e', home: r,
      out: () => {}, pret: () => null }, 2, { lanceur: ['node', enfant], paralleles: 1 }, undefined, (m) => echecs.push(m));
    const taches = readFileSync(vus, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { epingle?: { reference?: string; baseTemoin?: string } });
    expect(taches.map((t) => t.epingle?.reference)).toEqual([resolue, resolue]);
    expect(taches.map((t) => t.epingle?.baseTemoin)).toEqual([git('rev-parse', `${resolue}~1`), git('rev-parse', `${resolue}~1`)]); // la base aussi (revue L1089)
    expect(git('rev-parse', 'solution')).not.toBe(resolue); // la branche a bien avancé deux fois
    expect(echecs).toHaveLength(2); // l'enfant factice n'écrit pas de résultat
  });
  it('revue L1089 (second avis) : la base donnée par son nom est résolue en sha au chargement ; avancée jusqu\'à la solution, le témoin « sans changement » ne bouge pas', () => {
    const r = racine(SEQ.replace('base: e91b65c', 'base: depart'), `${SEC}reference: solution\nsorties:\n  1: [cartouche à 3 h]\n`, ECRAN);
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: join(r, 'src'), encoding: 'utf8' }).trim();
    const base = git('rev-parse', 'solution~1'); git('branch', 'depart', base);
    const s = chargerSequence(r, 's1');
    expect([s.base, s.baseTemoin, s.reference]).toEqual(['depart', base, git('rev-parse', 'solution')]);
    git('branch', '-f', 'depart', 'solution'); // la branche de base avance jusqu'à la solution pendant les bras
    expect(() => chargerSequence(r, 's1')).toThrow(/est la base elle-même/); // relue par son nom, la base serait la solution
    expect(chargerSequence(r, 's1', { reference: s.reference, baseTemoin: s.baseTemoin })).toMatchObject({ reference: s.reference, baseTemoin: base }); // épinglée : la base validée
  });
  it('revue L1089 (second avis) : deux passages en parallèle dans la même minute ne partagent pas un résultat ; un enfant sans résultat n\'hérite pas de celui d\'avant', async () => {
    const r = racine(); writeFileSync(join(r, 'brief.md'), 'b');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\n`);
    const o = { racine: r, id: 's1', ref: 'A', cand: 'C', juge: 'opus', exec: () => ({ stdout: '', code: 1 }), maintenant: new Date('2026-12-12T15:00:00Z'), empreinte: 'e', home: r,
      out: () => {}, pret: () => null };
    const taches = join(r, 'runs', runId(o), 's1', 'taches'); mkdirSync(taches, { recursive: true });
    writeFileSync(join(taches, 'r1.tache.json.joue.json'), JSON.stringify({ r: { run: 'ancien', sequence: 's1' } })); // laissé par le passage d'avant
    const enfant = join(r, 'muet.mjs'); writeFileSync(enfant, 'process.exit(0);\n'); // s'arrête avant d'écrire
    const apres: unknown[] = [], echecs: string[] = [];
    await passageSequencesEnParallele(o, 1, { lanceur: ['node', enfant], paralleles: 1 }, (x) => apres.push(x), (m) => echecs.push(m));
    expect(apres).toEqual([]);
    expect(echecs).toEqual(['processus de la répétition arrêté sans résultat (code 0)']);
    const ecrit = join(r, 'ecrit.mjs'); // l'enfant qui écrit : son résultat est lu
    writeFileSync(ecrit, `import fs from 'node:fs'; fs.writeFileSync(process.argv.at(-1) + '.joue.json', JSON.stringify({ r: { run: 'neuf', sequence: 's1' } }));\n`);
    await passageSequencesEnParallele(o, 1, { lanceur: ['node', ecrit], paralleles: 1 }, (x) => apres.push(x), (m) => echecs.push(m));
    expect(apres).toEqual([{ run: 'neuf', sequence: 's1' }]);
  });
  it('seconde revue L1089 (second avis, réponse en retard) : l\'enfant détaché d\'un parent tué écrit après le départ du lancement suivant, dans la même minute — son résultat n\'est pas pris', async () => {
    const r = racine(); writeFileSync(join(r, 'brief.md'), 'b');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\n`);
    const o = { racine: r, id: 's1', ref: 'A', cand: 'C', juge: 'opus', exec: () => ({ stdout: '', code: 1 }), maintenant: new Date('2026-12-12T15:00:00Z'), empreinte: 'e', home: r,
      out: () => {}, pret: () => null };
    const vus = join(r, 'taches-vues.txt'), apres: unknown[] = [], echecs: string[] = [];
    // 1er lancement : l'enfant (celui du parent tué) note où il écrira, et n'a pas encore fini
    const ancien = join(r, 'ancien.mjs'); writeFileSync(ancien, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(vus)}, process.argv.at(-1));\n`);
    await passageSequencesEnParallele(o, 1, { lanceur: ['node', ancien], paralleles: 1 }, (x) => apres.push(x), (m) => echecs.push(m));
    // 2e lancement, même minute : pendant que son enfant tourne, l'ancien écrit enfin son résultat ; le nouvel enfant, lui, s'arrête sans résultat
    const neuf = join(r, 'neuf.mjs');
    writeFileSync(neuf, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(vus)}, '\\n' + process.argv.at(-1));
fs.writeFileSync(fs.readFileSync(${JSON.stringify(vus)}, 'utf8').split('\\n')[0] + '.joue.json', JSON.stringify({ r: { run: 'ancien', sequence: 's1' } }));\n`);
    await passageSequencesEnParallele(o, 1, { lanceur: ['node', neuf], paralleles: 1 }, (x) => apres.push(x), (m) => echecs.push(m));
    const [f1, f2] = readFileSync(vus, 'utf8').split('\n');
    expect(f1).not.toBe(f2); // chaque lancement a sa tâche, donc son résultat
    expect(existsSync(`${f1}.joue.json`)).toBe(true); // l'écriture tardive a bien eu lieu
    expect(apres).toEqual([]);
    expect(echecs).toEqual(['processus de la répétition arrêté sans résultat (code 0)', 'processus de la répétition arrêté sans résultat (code 0)']);
    // et le résultat du nouvel enfant, écrit à côté de SA tâche, est toujours lu
    const ecrit = join(r, 'ecrit2.mjs');
    writeFileSync(ecrit, `import fs from 'node:fs'; fs.writeFileSync(process.argv.at(-1) + '.joue.json', JSON.stringify({ r: { run: 'neuf', sequence: 's1' } }));\n`);
    await passageSequencesEnParallele(o, 1, { lanceur: ['node', ecrit], paralleles: 1 }, (x) => apres.push(x), (m) => echecs.push(m));
    expect(apres).toEqual([{ run: 'neuf', sequence: 's1' }]);
  });
  it('refuse une régression mal définie', () => {
    refus(SEQ, /regression/, SEC.replace(/regression:[\s\S]*/, ''));
    refus(SEQ, /a_partir_de/, SEC.replace('a_partir_de: 2', 'a_partir_de: 9'));
  });
});
