import { describe, expect, it } from 'vitest';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { computeCoverage, idsInText } from '../src/ref/coverage.js';
import { cheminsCites, isMaquetteLot, maquetteSansLots, slugsCites } from '../src/ref/maquette-close.js';
import { git } from './session-harness.js';
import { gitRepo, tempDir } from './helpers.js';

// L1251 (issue #96, D-99) : un lot de maquette ne se ferme plus sans un lot de construction pour chaque zone ou changement
// qu'il montre. Vécu pro (noms génériques) : une maquette de 5 changements, 2 construits, l'oubli vu 1,5 jour après.

type Obj = Record<string, any>;
const SHA = 'a'.repeat(64);
const z = (n: number) => ({ x: 10 * n, y: 20, l: 100, h: 40 });
const ecran: Obj = { type: 'ecran', id: 'maq#ecran-1', source: { page: 1, zone: z(0) }, confiance: 'lu', largeur_reference: 1440, zones: [{ nom: 'tout', x: 0, y: 0, l: 1440, h: 900, pct: { x: 0, y: 0, l: 100, h: 100 } }] };
/** Les 5 changements de la maquette : 5 composants de l'écran maq#ecran-1. */
const changements: Obj[] = [1, 2, 3, 4, 5].map((n) => ({
  type: 'composant', id: `maq#composant-${n}`, source: { page: 1, zone: z(n) }, confiance: 'lu', role: 'bouton',
  position: { x: 10 * n, y: 20 }, taille: { l: 100, h: 40 }, contenu: `Changement ${n}`, ecran: 'maq#ecran-1',
}));
const inventaire = (extra: Obj = {}): Obj => ({ version: 1, genre: 'inventaire', document: { slug: 'maq', sha256: SHA }, elements: [ecran, ...changements], ...extra });

function cli(repo: string, refs: string, argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-18', XDG_DATA_HOME: refs, ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-18T10:00:00') }) as number;
  } catch (e) {
    err.push((e as Error).message);
    code = 1;
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/**
 * Un dépôt au plan commité : L1 lot de maquette (screen: page) qui cite l'écran maq#ecran-1, puis un lot par titre de `construction`
 * (L2, L3…), puis — revue du 18-12 : la maquette ne construit rien, pas même l'écran qu'elle cite — le lot de construction de l'écran
 * (le dernier, sauf `sansEcran`). L'inventaire de « maq » est écrit sous le dossier des documents (hors dépôt) quand `inv` n'est pas null.
 */
function depot(construction: string[], inv: unknown = inventaire(), opts: { maquette?: string[]; fichier?: string; titre?: string; sansEcran?: boolean } = {}) {
  const repo = gitRepo();
  const data = tempDir();
  const refs = join(data, 'cadence', 'references');
  const c = (argv: string[]) => cli(repo, data, argv);
  c(['init', '--project', 'demo']);
  c(['add', opts.titre ?? 'Maquette de maq#ecran-1 (5 changements)', ...(opts.maquette ?? ['--visible', '--screen', 'page'])]);
  for (const t of [...construction, ...(opts.sansEcran ? [] : ['Construire l\'écran maq#ecran-1'])]) c(['add', t]);
  c(['start', 'L1']);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  if (inv !== null) {
    const file = join(refs, 'maq', opts.fichier ?? 'inventaire.json');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, typeof inv === 'string' ? inv : JSON.stringify(inv));
  }
  const statut = (id: string) => Plan.load(join(repo, '.cadence/raf.yaml')).lot(id).status;
  return { repo, data, refs, c, statut, file: join(refs, 'maq', opts.fichier ?? 'inventaire.json') };
}

describe('L1251 — zone construite', () => {
  it('chaque changement a son lot de construction (à faire ou fait) : la maquette se ferme', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    const r = d.c(['done', 'L1']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(d.statut('L1')).toBe('done');
  });

  it('un lot existant élargi qui cite plusieurs zones les couvre toutes ; une zone citée par la maquette seule n\'est pas construite', () => {
    const d = depot(['Construire maq#composant-1, maq#composant-2 et maq#composant-3']);
    d.c(['note', 'L2', 'élargi : maq#composant-4']);
    d.c(['note', 'L1', 'construit ici : maq#composant-5']);
    const r = d.c(['done', 'L1']);
    expect(r.err).toContain('1 écart(s)');
    expect(r.err).toContain('✗ maq#composant-5 (composant p.1 zone 50,20,100,40 « Changement 5 ») : aucun lot de construction (cité par L1 seul, la maquette), aucune exclusion écrite');
    d.c(['note', 'L2', 'élargi encore : maq#composant-5']);
    expect(d.c(['done', 'L1']).code).toBe(0);
  });
});

describe('L1251 — zone oubliée', () => {
  it('vécu pro : 5 changements, 2 construits — refusé, les 3 oubliés listés avec leur zone, le plan inchangé', () => {
    const d = depot(['Construire maq#composant-1', 'Construire maq#composant-2']);
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('L1 : lot de maquette (screen: page), 3 écart(s) sans lot de construction ni exclusion écrite — le lot n\'est pas clos :');
    for (const n of [3, 4, 5]) expect(r.err).toContain(`✗ maq#composant-${n} (composant p.1 zone ${10 * n},20,100,40 « Changement ${n} ») : aucun lot, aucune exclusion écrite`);
    for (const n of [1, 2]) expect(r.err).not.toContain(`maq#composant-${n} (`);
    expect(r.err).toContain(`exclusions: [{ id, raison }]) dans ${d.file}`);
    expect(r.err).toContain('--force pour passer outre');
    expect(d.statut('L1')).toBe('doing');
  });

  it('séquence : refusé, puis les lots manquants ajoutés — le second raf done relit le plan et l\'inventaire, clos', () => {
    const d = depot(['Construire maq#composant-1', 'Construire maq#composant-2']);
    expect(d.c(['done', 'L1']).code).not.toBe(0);
    d.c(['add', 'Construire maq#composant-3 et maq#composant-4']);
    expect(d.c(['done', 'L1']).err).toContain('1 écart(s)');
    d.c(['add', 'Construire maq#composant-5']);
    expect(d.c(['done', 'L1']).code).toBe(0);
  });

  it('un lot abandonné ne construit rien ; un lot dont la fiche justifie la zone non prise non plus', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    d.c(['drop', 'L3', '--reason', 'plus tard']);
    mkdirSync(join(d.repo, 'docs/specs/l4'), { recursive: true });
    writeFileSync(join(d.repo, 'docs/specs/l4/fiche.yaml'), 'sujet:\n  id: l4\n  lot: L4\n  perimetre:\n    hors_perimetre:\n      - "maq#composant-3 : service absent"\n');
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('✗ maq#composant-2 (composant p.1 zone 20,20,100,40 « Changement 2 ») : aucun lot, aucune exclusion écrite');
    expect(r.err).toContain('✗ maq#composant-3 (composant p.1 zone 30,20,100,40 « Changement 3 ») : justifié non pris par la fiche de L4 : service absent, sans exclusion écrite');
  });

  it('la lecture seule (lectures/a.json) sert d\'inventaire quand la double lecture manque', () => {
    const d = depot(['Construire maq#composant-1'], inventaire({ genre: 'lecture' }), { fichier: 'lectures/a.json' });
    const r = d.c(['done', 'L1']);
    expect(r.err).toContain('L1 : lot de maquette (screen: page), 4 écart(s)');
    expect(r.err).toContain(d.file);
  });

  it('donnée périmée : un lot abandonné par une autre session après le contrôle fait refuser l\'écriture, jamais une maquette close sur un plan changé', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    const path = join(d.repo, '.cadence/raf.yaml');
    const mien = Plan.load(path);
    expect(maquetteSansLots({ root: d.repo, configPath: join(d.repo, 'cadence.yaml'), plan: mien, lot: 'L1', env: { XDG_DATA_HOME: d.data } }).lignes).toEqual([]);
    const autre = Plan.load(path);
    autre.setStatus('L4', 'dropped', '2026-12-18'); // L4 construit maq#composant-3
    autre.save();
    mien.setStatus('L1', 'done', '2026-12-18', { force: true });
    expect(() => mien.save()).toThrow();
    expect(d.statut('L1')).toBe('doing');
    expect(d.c(['done', 'L1']).err).toContain('✗ maq#composant-3 (');
  });

  it('donnée périmée : un inventaire relu après une nouvelle lecture du document — l\'élément ajouté est exigé au raf done suivant', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    const sixieme = { ...changements[0], id: 'maq#composant-6', contenu: 'Changement 6' };
    writeFileSync(d.file, JSON.stringify(inventaire({ elements: [ecran, ...changements, sixieme] })));
    expect(d.c(['done', 'L1']).err).toContain('✗ maq#composant-6');
  });
});

describe('L1251 — exclusion écrite', () => {
  it('les zones non construites exclues avec leur raison : la maquette se ferme', () => {
    const exclusions = [3, 4, 5].map((n) => ({ id: `maq#composant-${n}`, raison: 'hors de cette livraison, demande du client' }));
    const d = depot(['Construire maq#composant-1', 'Construire maq#composant-2'], inventaire({ exclusions }));
    expect(d.c(['done', 'L1']).code).toBe(0);
  });

  it('une exclusion sans raison, ou sur un id inconnu, ne vaut pas exclusion : refusé avec la ligne de l\'exclusion', () => {
    const exclusions = [{ id: 'maq#composant-3', raison: ' ' }, { id: 'maq#composant-9', raison: 'x' }, { id: 'maq#composant-4', raison: 'plus tard' }, { id: 'maq#composant-5', raison: 'plus tard' }];
    const d = depot(['Construire maq#composant-1', 'Construire maq#composant-2'], inventaire({ exclusions }));
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`${d.file} : exclusions[0].raison : la raison de l'exclusion de maq#composant-3 est obligatoire`);
    expect(r.err).toContain(`${d.file} : exclusions[1].id : maq#composant-9 ne désigne aucun élément de l'inventaire`);
    expect(r.err).toContain('✗ maq#composant-3 (');
    expect(r.err).not.toContain('✗ maq#composant-4 (');
  });

  it('--force : clos, l\'écart dit en avertissement', () => {
    const d = depot(['Construire maq#composant-1']);
    const r = d.c(['done', 'L1', '--force']);
    expect(r.code).toBe(0);
    expect(r.err).toMatch(/^avertissement : L1 : lot de maquette \(screen: page\), 4 écart\(s\)/m);
    expect(d.statut('L1')).toBe('done');
  });
});

describe('L1251 — ce qui est un lot de maquette, ce qui est son document', () => {
  it('screen: page, spec: true ou une fiche à ecran.maquette ; pas un lot visible ordinaire', () => {
    expect(isMaquetteLot({ id: 'L1', screen: 'page' }, [])).toBe(true);
    expect(isMaquetteLot({ id: 'L1', spec: true }, [])).toBe(true);
    expect(isMaquetteLot({ id: 'L1', screen: 'component' }, [])).toBe(false);
    expect(isMaquetteLot({ id: 'L1' }, [{ doc: { ecran: { lot: 'L1', maquette: 'docs/specs/x/maquette.html' } } }])).toBe(true);
    expect(isMaquetteLot({ id: 'L1' }, [{ doc: { ecran: { lot: 'L12', maquette: 'docs/specs/x/maquette.html' } } }])).toBe(false);
    expect(isMaquetteLot({ id: 'L1' }, [{ doc: { ecran: { lot: 'L1', maquette: ' ' } } }])).toBe(false);
  });

  it('un lot qui n\'est pas de maquette, ou une maquette qui ne cite aucun document, n\'est pas gardé', () => {
    const a = depot([], inventaire(), { maquette: [], sansEcran: true });
    expect(a.c(['done', 'L1']).code).toBe(0);
    const b = depot([], null, { titre: 'Maquette sans document (issue #96, D-99)', sansEcran: true });
    const r = b.c(['done', 'L1']);
    expect(r.err).not.toContain('lot de maquette');
    expect(r.code).toBe(0);
  });

  it('le document cité sans inventaire : refusé, on ne clôt pas une maquette qu\'on ne peut pas juger', () => {
    const d = depot([], null);
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('cadence ref analyse <document.pdf> --slug maq');
    expect(r.err).toContain(`✗ maq : aucun inventaire (${join(d.refs, 'maq', 'inventaire.json')} ni lectures/a.json)`);
    expect(d.statut('L1')).toBe('doing');
  });

  it('un inventaire illisible ou invalide : refusé avec la cause, rien d\'écrit', () => {
    const d = depot([], '{ pas du json');
    expect(d.c(['done', 'L1']).err).toContain('n\'est pas du JSON lisible');
    writeFileSync(d.file, JSON.stringify({ version: 1 }));
    expect(d.c(['done', 'L1']).err).toContain('n\'est ni un inventaire ni une lecture valide');
    expect(d.statut('L1')).toBe('doing');
    expect(readFileSync(join(d.repo, '.cadence/raf.yaml'), 'utf8')).not.toContain('finished');
  });

  it('deux textes proches ne citent pas le même élément : Maq#…, maq#…-1a, maq#…-10 ne sont pas maq#composant-1', () => {
    expect(idsInText('Maq#composant-1')).toEqual([]);
    expect(idsInText('maq#composant-1a maq#composant-1_b')).toEqual([]);
    expect(idsInText('maq#composant-10')).toEqual(['maq#composant-10']);
    expect(idsInText('(maq#composant-1), « maq#composant-2 ». maq#composant-3-bis')).toEqual(['maq#composant-1', 'maq#composant-2', 'maq#composant-3']);
    expect(idsInText('autre-maq#composant-1')).toEqual(['autre-maq#composant-1']);
    expect(slugsCites({ title: 'x maq#ecran-1 autre#texte-2 maq#composant-1', notes: [] })).toEqual(['maq', 'autre']);
  });

  it('un lot qui cite maq#composant-10 ne construit pas maq#composant-1 ; un lot d\'un autre document au même numéro non plus', () => {
    const d = depot(['Construire maq#composant-10, maq#composant-2', 'Construire autre#composant-1', ...[3, 4, 5].map((n) => `Construire maq#composant-${n}`)]);
    const r = d.c(['done', 'L1']);
    expect(r.err).toContain('1 écart(s)');
    expect(r.err).toContain('✗ maq#composant-1 (');
  });
});

// Revue du 18-12 (second avis Codex, non conforme) : chaque défaut rejoué par son scénario.
// Donnée réelle : templates/inventaire.json du dépôt (document « exemple », 11 éléments, un de chaque type), celle des preuves de la revue.
const MODELE = join(__dirname, '..', 'templates', 'inventaire.json');
const modele = (): Obj => JSON.parse(readFileSync(MODELE, 'utf8'));

/** Un dépôt dont L1 est une maquette `--spec` au titre donné ; templates/inventaire.json du projet y est copié (au même chemin). */
function depotModele(titre: string, maquette: string[] = ['--spec']) {
  const repo = gitRepo();
  const data = tempDir();
  const c = (argv: string[]) => cli(repo, data, argv);
  mkdirSync(join(repo, 'templates'));
  copyFileSync(MODELE, join(repo, 'templates', 'inventaire.json'));
  c(['init', '--project', 'demo']);
  c(['add', titre, ...maquette]);
  c(['start', 'L1']);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  return { repo, data, c, statut: (id: string) => Plan.load(join(repo, '.cadence/raf.yaml')).lot(id).status };
}

describe('L1251, revue — défaut 1 : l\'inventaire cité par son chemin, sans aucun id', () => {
  it('scénario de la revue : « Maquette sans code selon templates/inventaire.json », onze éléments sans lot — refusé', () => {
    const d = depotModele('Maquette sans code selon templates/inventaire.json');
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('L1 : lot de maquette (spec: true), 11 écart(s) sans lot de construction ni exclusion écrite');
    expect(r.err).toContain('✗ exemple#silence-1 (silence p.2 « Que voit l\'utilisateur quand le serveur ne répond pas ? ») : aucun lot, aucune exclusion écrite');
    expect(r.err).toContain(`dans ${join(d.repo, 'templates', 'inventaire.json')}`);
    expect(d.statut('L1')).toBe('doing');
  });

  it('un lot par élément, puis clos ; le chemin et un id du même document ne jugent le fichier qu\'une fois', () => {
    const d = depotModele('Maquette de exemple#ecran-1 selon templates/inventaire.json');
    const r = d.c(['done', 'L1']);
    expect(r.err).toContain('11 écart(s)');
    expect(r.err).not.toContain('aucun inventaire');
    d.c(['add', `Construire ${modele().elements.map((e: Obj) => e.id).join(', ')}`]);
    expect(d.c(['done', 'L1']).code).toBe(0);
  });

  it('formes voisines du chemin : code en ligne, ./, parenthèses et point final, chemin absolu, note du lead, objectif', () => {
    for (const titre of ['Maquette selon `templates/inventaire.json`', 'Maquette (voir ./templates/inventaire.json).', 'Maquette, inventaire : « templates/inventaire.json », sans code']) {
      expect(depotModele(titre).c(['done', 'L1']).err, titre).toContain('11 écart(s)');
    }
    const abs = depotModele('Maquette sans code');
    abs.c(['note', 'L1', `inventaire : ${join(abs.repo, 'templates', 'inventaire.json')}`]);
    expect(abs.c(['done', 'L1']).err).toContain('11 écart(s)');
    expect(cheminsCites({ title: 'x', goal: 'selon docs/a/inventaire.json, puis b.json', notes: [] })).toEqual(['docs/a/inventaire.json', 'b.json']);
    expect(cheminsCites({ title: 'inventaire.jsonl inventaire.json5 xinventaire.json.bak', notes: [] })).toEqual([]);
    expect(cheminsCites({ title: 'x', notes: [{ date: '2026-12-18', text: '[revue] mineur : templates/inventaire.json' }] })).toEqual([]);
  });

  it('une lecture sous un autre nom est reconnue à son champ genre ; un autre JSON cité (package.json, absent, illisible) n\'est pas un inventaire', () => {
    const d = depotModele('Maquette selon docs/lecture-exemple.json, package.json, tsconfig.json et absent.json');
    mkdirSync(join(d.repo, 'docs'), { recursive: true });
    writeFileSync(join(d.repo, 'package.json'), '{ "name": "demo" }');
    writeFileSync(join(d.repo, 'tsconfig.json'), '{ // commentaire\n}');
    const libre = d.c(['done', 'L1']);
    expect(libre.err).not.toContain('lot de maquette');
    expect(libre.code).toBe(0);
    const e = depotModele('Maquette selon docs/lecture-exemple.json, package.json, tsconfig.json et absent.json');
    mkdirSync(join(e.repo, 'docs'), { recursive: true });
    writeFileSync(join(e.repo, 'package.json'), '{ "name": "demo" }');
    writeFileSync(join(e.repo, 'tsconfig.json'), '{ // commentaire\n}');
    writeFileSync(join(e.repo, 'docs', 'lecture-exemple.json'), JSON.stringify({ ...modele(), genre: 'lecture' }));
    const r = e.c(['done', 'L1']);
    expect(r.err).toContain('11 écart(s)');
    expect(r.err).not.toMatch(/package\.json|tsconfig\.json|absent\.json/);
  });

  it('un inventaire.json cité qui n\'existe pas, ou illisible : refusé, on ne clôt pas une maquette qu\'on ne peut pas juger', () => {
    const d = depotModele('Maquette selon docs/inventaire.json');
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`✗ docs/inventaire.json : fichier introuvable (${join(d.repo, 'docs', 'inventaire.json')})`);
    mkdirSync(join(d.repo, 'docs'));
    writeFileSync(join(d.repo, 'docs', 'inventaire.json'), '{ pas du json');
    expect(d.c(['done', 'L1']).err).toContain('n\'est pas du JSON lisible');
    expect(d.statut('L1')).toBe('doing');
  });

  it('un lot qui n\'est pas de maquette cite le chemin sans être gardé', () => {
    const d = depotModele('Mettre à jour templates/inventaire.json', []);
    expect(d.c(['done', 'L1']).code).toBe(0);
  });
});

describe('L1251, revue — défaut 2 : la maquette n\'est pas son propre lot de construction', () => {
  it('scénario de la revue : une note de la maquette qui énumère les lots à créer ne fait disparaître aucun écart', () => {
    const i = modele();
    const l = { id: 'L1', screen: 'page' as const, status: 'doing' as const, title: 'Maquette sans code exemple#ecran-1', notes: [] as { date: string; text: string }[] };
    const ecarts = () => computeCoverage(i, [l], undefined, { mode: 'prevu', maquette: 'L1' }).gaps.length;
    expect(ecarts()).toBe(11);
    l.notes.push({ date: '2026-12-18', text: `Lots de construction à créer pour ${i.elements.slice(1).map((e: Obj) => e.id).join(', ')}` });
    expect(ecarts()).toBe(11);
    // un autre lot, lui, construit ; ref coverage (mode fait, sans maquette) ne change pas : seul un lot fait compte
    const autre = { ...l, id: 'L2', status: 'todo' as const };
    expect(computeCoverage(i, [l, autre], undefined, { mode: 'prevu', maquette: 'L1' }).gaps.length).toBe(0);
    expect(computeCoverage(i, [l, autre]).gaps.length).toBe(11);
    expect(computeCoverage(i, [{ ...l, status: 'done' as const }]).gaps.length).toBe(0);
  });

  it('par la commande : la note posée, raf done reste refusé pour les 5 changements et l\'écran', () => {
    const d = depot([], inventaire(), { sansEcran: true });
    d.c(['note', 'L1', `Lots de construction à créer pour ${changements.map((e) => e.id).join(', ')}`]);
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('6 écart(s)');
    expect(r.err).toContain('✗ maq#ecran-1 (ecran p.1 zone 0,20,100,40) : aucun lot de construction (cité par L1 seul, la maquette), aucune exclusion écrite');
    expect(d.statut('L1')).toBe('doing');
  });

  it('deux lots voisins : L1 maquette et L11 qui cite les mêmes ids — L11 construit, L1 non', () => {
    const d = depot(Array.from({ length: 9 }, (_, n) => `Autre lot ${n}`), inventaire(), { sansEcran: true });
    d.c(['add', `Construire ${[ecran, ...changements].map((e) => e.id).join(', ')}`]); // L11
    expect(d.c(['done', 'L1']).code).toBe(0);
  });

  it('lots créés puis abandonnés après la clôture : raf drop le dit, pour la maquette close seulement et les éléments laissés sans lot', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    const avant = d.c(['drop', 'L2']); // maq#composant-1 : L2 seul, mais la maquette n'est pas close — raf done jugera
    expect(avant.err).toBe('');
    expect(d.c(['done', 'L1']).err).toContain('✗ maq#composant-1 (');
    d.c(['add', 'Construire maq#composant-1, de nouveau']); // L8
    expect(d.c(['done', 'L1']).code).toBe(0);
    const double = d.c(['drop', 'L8']);
    expect(double.code).toBe(0);
    expect(double.err).toContain('avertissement : L8 abandonné : maq#composant-1 n\'a plus de lot de construction ni d\'exclusion écrite, et sa maquette L1 est close');
    expect(double.err).toContain('raf add "… maq#composant-1"');
    expect(double.err).toContain(`dans ${d.file}`);
    d.c(['add', 'Second lot de maq#composant-3']); // L9
    expect(d.c(['drop', 'L4']).err).toBe(''); // maq#composant-3 garde L9
    expect(d.statut('L8')).toBe('dropped');
  });
});

describe('L1251, revue — l\'avis d\'abandon ne parle qu\'à raf drop', () => {
  it('raf start d\'un lot dont la fiche justifie non pris un élément d\'une maquette close de force : aucun « abandonné » ; raf drop, oui', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    mkdirSync(join(d.repo, 'docs/specs/l4'), { recursive: true });
    writeFileSync(join(d.repo, 'docs/specs/l4/fiche.yaml'), 'sujet:\n  id: l4\n  lot: L4\n  perimetre:\n    hors_perimetre:\n      - "maq#composant-3 : service absent"\n');
    expect(d.c(['done', 'L1', '--force']).code).toBe(0);
    expect(d.c(['start', 'L4']).err).not.toContain('abandonné');
    expect(d.c(['drop', 'L4']).err).toContain('avertissement : L4 abandonné : maq#composant-3 n\'a plus');
  });
});

describe('L1251, revue — défaut 3 : --force ne dit plus « le lot n\'est pas clos »', () => {
  it('scénario de la revue : l\'avertissement dit le lot clos malgré l\'écart, le refus dit qu\'il ne l\'est pas', () => {
    const d = depot([], null, { titre: 'Maquette demo#ecran-1', maquette: ['--spec'], sansEcran: true });
    const refus = d.c(['done', 'L1']);
    expect(refus.err).toContain('le lot n\'est pas clos');
    expect(d.statut('L1')).toBe('doing');
    const r = d.c(['done', 'L1', '--force']);
    expect(r.out).toContain('L1 → done');
    expect(r.err).toMatch(/^avertissement : L1 : lot de maquette \(spec: true\), 1 ligne\(s\) à corriger avant de pouvoir le juger — clos quand même \(--force\) :/m);
    expect(r.err).not.toContain('n\'est pas clos');
    expect(r.err).not.toContain('relancer raf done');
    expect(d.statut('L1')).toBe('done');
  });
});

// Relecture du 19-12 (sous-agent neuf, sept défauts montrés par une commande) : chaque scénario rejoué tel que la relecture l'a joué.
// Données : l'inventaire « maq » ci-dessus et templates/inventaire.json du dépôt ; les formes de chemin sont celles de ses commandes.
describe('L1251, relecture — un lot de construction lui-même screen: page (D1)', () => {
  it('jugé comme une maquette, le refus le dit et donne l\'issue ; --force le clôt, sans la ligne', () => {
    const d = depot([2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    d.c(['add', 'Construire la page maq#ecran-1 avec maq#composant-1', '--visible', '--screen', 'page']); // L7
    expect(d.c(['done', 'L1']).code).toBe(0);
    d.c(['start', 'L7']);
    const r = d.c(['done', 'L7']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('✗ maq#composant-1 (');
    expect(r.err).toContain('→ si L7 construit lui-même maq#composant-1 : le plan ne distingue pas ce lot d\'une maquette (screen: page) — raf done L7 --force le clôt malgré l\'écart');
    const f = d.c(['done', 'L7', '--force']); // la commande conseillée, jouée
    expect(f.code).toBe(0);
    expect(f.err).not.toContain('construit lui-même');
    expect(d.statut('L7')).toBe('done');
  });

  it('une maquette dont l\'écart n\'est cité par personne ne reçoit pas cette ligne', () => {
    const d = depot(['Construire maq#composant-1']);
    expect(d.c(['done', 'L1']).err).not.toContain('construit lui-même');
  });
});

describe('L1251, relecture — deux fichiers du même document (D4)', () => {
  const six = { ...changements[0], id: 'maq#composant-6', contenu: 'Changement 6' };
  const titres = ['Construire maq#composant-1, maq#composant-2, maq#composant-3, maq#composant-4 et maq#composant-5'];

  it('le brouillon cité par son chemin est complet, l\'inventaire du dossier des documents que l\'id désigne ne l\'est pas : jugé aussi', () => {
    const d = depot(titres, inventaire({ elements: [ecran, ...changements, six] }), { titre: 'Maquette de maq#ecran-1 et maq#composant-6 (brouillon : docs/maq/inventaire.json)' });
    mkdirSync(join(d.repo, 'docs/maq'), { recursive: true });
    writeFileSync(join(d.repo, 'docs/maq/inventaire.json'), JSON.stringify(inventaire()));
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('✗ maq#composant-6 (');
    expect(r.err).toContain('1 écart(s)');
  });

  it('le même fichier cité par son chemin et par un id n\'est jugé qu\'une fois', () => {
    const d = depot(titres, inventaire({ elements: [ecran, ...changements, six] }));
    d.c(['note', 'L1', `inventaire : ${d.file}`]);
    const r = d.c(['done', 'L1']);
    expect(r.err.match(/✗ maq#composant-6/g)).toHaveLength(1);
    expect(r.err).toContain('1 écart(s)');
  });
});

describe('L1251, relecture — le chemin mal découpé et le message qui accusait un lot manquant (D5)', () => {
  it('un chemin avec espace : pris en entier entre accents graves ; hors code, refusé pour ce qu\'il est — un chemin à corriger, pas un lot manquant', () => {
    const code = depotModele('Maquette selon `mes docs/inventaire.json`');
    mkdirSync(join(code.repo, 'mes docs'));
    copyFileSync(MODELE, join(code.repo, 'mes docs', 'inventaire.json'));
    expect(code.c(['done', 'L1']).err).toContain('11 écart(s)');
    const nu = depotModele('Maquette selon mes docs/inventaire.json');
    mkdirSync(join(nu.repo, 'mes docs'));
    copyFileSync(MODELE, join(nu.repo, 'mes docs', 'inventaire.json'));
    const r = nu.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('L1 : lot de maquette (spec: true), 1 ligne(s) à corriger avant de pouvoir le juger — le lot n\'est pas clos :');
    expect(r.err).toContain('un chemin avec espace s\'écrit entre accents graves');
    expect(r.err).not.toContain('sans lot de construction');
    expect(r.err).not.toContain('un lot de construction par élément');
    expect(r.err).toContain('→ corriger, puis relancer raf done (--force pour passer outre)');
  });

  it('une URL n\'est pas lue, et c\'est dit avec l\'URL entière ; une URL d\'un autre JSON n\'est pas un inventaire ; file:// est un chemin', () => {
    const r = depotModele('Maquette selon https://example.com/refs/inventaire.json').c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('✗ https://example.com/refs/inventaire.json : une URL n\'est pas lue — citer le chemin du fichier d\'inventaire');
    expect(r.err).not.toContain('introuvable');
    expect(depotModele('Maquette selon https://example.com/api/data.json').c(['done', 'L1']).code).toBe(0);
    const f = depotModele('Maquette sans code');
    f.c(['note', 'L1', `inventaire : file://${join(f.repo, 'templates', 'inventaire.json')}`]);
    expect(f.c(['done', 'L1']).err).toContain('11 écart(s)');
  });

  it('un chemin Windows est cité en entier ; INVENTAIRE.JSON est un inventaire', () => {
    expect(cheminsCites({ title: 'Maquette selon C:\\refs\\exemple\\inventaire.json', notes: [] })).toEqual(['C:\\refs\\exemple\\inventaire.json']);
    expect(depotModele('Maquette selon C:\\refs\\exemple\\inventaire.json').c(['done', 'L1']).err).toContain('✗ C:\\refs\\exemple\\inventaire.json : fichier introuvable');
    const d = depotModele('Maquette selon templates/INVENTAIRE.JSON');
    copyFileSync(MODELE, join(d.repo, 'templates', 'INVENTAIRE.JSON'));
    expect(d.c(['done', 'L1']).err).toContain('11 écart(s)');
    // sous ce nom, un fichier absent est refusé comme l'est inventaire.json : la casse ne fait pas passer la maquette sans contrôle
    expect(depotModele('Maquette selon docs/INVENTAIRE.JSON').c(['done', 'L1']).err).toContain('✗ docs/INVENTAIRE.JSON : fichier introuvable');
  });
});

describe('L1251, relecture — après la clôture, un titre qui ne cite plus l\'élément (D6)', () => {
  it('raf title le dit pour la maquette close ; rien si l\'id reste cité, rien si la maquette est encore ouverte', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    expect(d.c(['title', 'L3', 'Autre chose']).err).toBe(''); // maquette ouverte : raf done jugera
    d.c(['add', 'Construire maq#composant-2, de nouveau']); // L8
    expect(d.c(['done', 'L1']).code).toBe(0);
    const r = d.c(['title', 'L2', 'Autre chose']);
    expect(r.code).toBe(0);
    expect(r.err).toContain('avertissement : L2 ne cite plus maq#composant-1 : maq#composant-1 n\'a plus de lot de construction ni d\'exclusion écrite, et sa maquette L1 est close');
    expect(r.err).toContain('raf add "… maq#composant-1"');
    expect(d.c(['title', 'L4', 'Construire le bouton maq#composant-3']).err).toBe('');
    expect(d.c(['title', 'L8', 'Encore autre chose']).err).toContain('avertissement : L8 ne cite plus maq#composant-2 :'); // L3, retitré plus haut, ne le cite plus non plus
  });

  it('l\'inventaire devenu illisible après la clôture : raf drop dit qu\'on ne peut plus juger la maquette close', () => {
    const d = depot([1, 2, 3, 4, 5].map((n) => `Construire maq#composant-${n}`));
    expect(d.c(['done', 'L1']).code).toBe(0);
    writeFileSync(d.file, '{ pas du json');
    const r = d.c(['drop', 'L2']);
    expect(r.code).toBe(0);
    expect(r.err).toContain('avertissement : L2 abandonné : la maquette close L1 ne peut plus être jugée — maq : ');
  });
});

describe('L1251, relecture — règles écrites dans la doc, maintenant gardées (D7)', () => {
  it('le chemin sous ~/ et le chemin relatif au dossier des documents', () => {
    const d = depotModele('Maquette selon ~/refs-perso/inventaire.json');
    mkdirSync(join(d.data, 'refs-perso'));
    copyFileSync(MODELE, join(d.data, 'refs-perso', 'inventaire.json'));
    const r = cli(d.repo, d.data, ['done', 'L1'], { HOME: d.data });
    expect(r.err).toContain('11 écart(s)');
    expect(r.err).toContain(`dans ${join(d.data, 'refs-perso', 'inventaire.json')}`);
    const e = depotModele('Maquette selon exemple/inventaire.json');
    const refs = join(e.data, 'cadence', 'references', 'exemple');
    mkdirSync(refs, { recursive: true });
    copyFileSync(MODELE, join(refs, 'inventaire.json'));
    const s = e.c(['done', 'L1']);
    expect(s.err).toContain('11 écart(s)');
    expect(s.err).toContain(`dans ${join(refs, 'inventaire.json')}`);
  });

  it('genre: inventaire sous un autre nom est jugé ; le même fichier sans ce genre ne l\'est pas', () => {
    expect(modele().genre).toBe('inventaire');
    const d = depotModele('Maquette selon docs/doc-exemple.json');
    mkdirSync(join(d.repo, 'docs'));
    copyFileSync(MODELE, join(d.repo, 'docs', 'doc-exemple.json'));
    expect(d.c(['done', 'L1']).err).toContain('11 écart(s)');
    const e = depotModele('Maquette selon docs/doc-exemple.json');
    mkdirSync(join(e.repo, 'docs'));
    writeFileSync(join(e.repo, 'docs', 'doc-exemple.json'), JSON.stringify({ ...modele(), genre: 'brouillon' }));
    expect(e.c(['done', 'L1']).code).toBe(0);
  });

  it('par la commande : la fiche à ecran.maquette fait du lot une maquette, et le refus nomme la fiche', () => {
    const d = depot([], inventaire(), { maquette: [] });
    mkdirSync(join(d.repo, 'docs/specs/l1'), { recursive: true });
    writeFileSync(join(d.repo, 'docs/specs/l1/fiche.yaml'), 'ecran:\n  id: l1\n  lot: L1\n  maquette: docs/specs/l1/maquette.html\n');
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/L1 : lot de maquette \(fiche \S+ : ecran\.maquette\), 5 écart\(s\)/);
  });
});
