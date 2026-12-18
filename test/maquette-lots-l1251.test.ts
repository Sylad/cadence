import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { idsInText } from '../src/ref/coverage.js';
import { isMaquetteLot, maquetteSansLots, slugsCites } from '../src/ref/maquette-close.js';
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

function cli(repo: string, refs: string, argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-18', XDG_DATA_HOME: refs }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-18T10:00:00') }) as number;
  } catch (e) {
    err.push((e as Error).message);
    code = 1;
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/**
 * Un dépôt au plan commité : L1 lot de maquette (screen: page) qui cite l'écran maq#ecran-1, puis un lot par titre de `construction`
 * (L2, L3…). L'inventaire de « maq » est écrit sous le dossier des documents (hors dépôt) quand `inv` n'est pas null.
 */
function depot(construction: string[], inv: unknown = inventaire(), opts: { maquette?: string[]; fichier?: string; titre?: string } = {}) {
  const repo = gitRepo();
  const data = tempDir();
  const refs = join(data, 'cadence', 'references');
  const c = (argv: string[]) => cli(repo, data, argv);
  c(['init', '--project', 'demo']);
  c(['add', opts.titre ?? 'Maquette de maq#ecran-1 (5 changements)', ...(opts.maquette ?? ['--visible', '--screen', 'page'])]);
  for (const t of construction) c(['add', t]);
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

  it('un lot existant élargi qui cite plusieurs zones les couvre toutes, et les zones citées par la maquette elle-même comptent', () => {
    const d = depot(['Construire maq#composant-1, maq#composant-2 et maq#composant-3']);
    d.c(['note', 'L2', 'élargi : maq#composant-4']);
    d.c(['note', 'L1', 'construit ici : maq#composant-5']);
    expect(d.c(['done', 'L1']).code).toBe(0);
  });
});

describe('L1251 — zone oubliée', () => {
  it('vécu pro : 5 changements, 2 construits — refusé, les 3 oubliés listés avec leur zone, le plan inchangé', () => {
    const d = depot(['Construire maq#composant-1', 'Construire maq#composant-2']);
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('L1 : lot de maquette, 3 écart(s) sans lot de construction ni exclusion écrite');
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
    expect(r.err).toContain('4 écart(s)');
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
    expect(r.err).toMatch(/^avertissement : L1 : lot de maquette, 4 écart\(s\)/m);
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
    const a = depot([], inventaire(), { maquette: [] });
    expect(a.c(['done', 'L1']).code).toBe(0);
    const b = depot([], null, { titre: 'Maquette sans document (issue #96, D-99)' });
    const r = b.c(['done', 'L1']);
    expect(r.err).not.toContain('lot de maquette');
    expect(r.code).toBe(0);
  });

  it('le document cité sans inventaire : refusé, on ne clôt pas une maquette qu\'on ne peut pas juger', () => {
    const d = depot([], null);
    const r = d.c(['done', 'L1']);
    expect(r.code).not.toBe(0);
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
