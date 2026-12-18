// L1254 (D-108) : le contrat du lot, ses fonctions sans session. Appariement des deux lectures, citations vérifiées, pièces manquantes, phrases que
// personne ne cite, fusion à la relance, écriture commitée dans le worktree, contrôle de fin (preuves commitées, points figés, numéros uniques).
import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  apparier, avecContrat, contratAvantIntegration, controleContrat, ecrireContrat, fichierContrat, fusionner, lectureDe, nonCitees, normaliser,
  piecesManquantes, sourceDite, verifierCitations, type Instantane, type Point,
} from '../scripts/contrat-run.mjs';
import { tempDir } from './helpers.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
function depot(): string {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main'); writeFileSync(join(r, 'a.txt'), 'un\ndeux\ntrois\n'); git(r, 'add', '.'); git(r, 'commit', '-qm', 'base');
  return r;
}
const pt = (citation: string, o: Partial<Point> = {}): Point => ({ texte: `exiger ${citation}`, source: 'demande', ou: '', citation, ...o });
const lu = (points: Point[], lot = 'L9') => ({ lot, points: points.map((p) => ({ ...p, lectures: ['A', 'B'], citation_verifiee: true })), non_citees: [], cout: 0.5 });
const instantane = (c: { instantane: Instantane } | null) => c!.instantane;
function ecrireRendus(repo: string, lot: string, rendus: Record<number, unknown>, commit = true) {
  const f = join(repo, fichierContrat(lot)), c = JSON.parse(readFileSync(f, 'utf8'));
  for (const p of c.points) if (p.n in rendus) p.rendu = rendus[p.n];
  writeFileSync(f, JSON.stringify(c, null, 2));
  if (commit) git(repo, 'commit', '-qm', 'rendus', '--', fichierContrat(lot));
  return c;
}

describe('lectures du contrat (L1254)', () => {
  it('normaliser : casse, espaces, guillemets et ponctuation de bord ne distinguent pas deux citations ; les mots, si', () => {
    expect(normaliser('  « Le  Bouton »  doit être VERT. ')).toBe(normaliser('le bouton doit être vert'));
    expect(normaliser('l’export')).toBe(normaliser("l'export"));
    expect(normaliser('le bouton doit être vert')).not.toBe(normaliser('le bouton doit être rouge'));
    expect(normaliser('ne pas supprimer')).not.toBe(normaliser('supprimer'));
  });

  it('lectureDe : le JSON entre la première et la dernière accolade, champs manquants en chaînes vides ; illisible : lève', () => {
    const l = lectureDe('Voici :\n{"points":[{"texte":"t","source":"demande","citation":"c"}, 3]}\nfin');
    expect(l.points).toEqual([{ texte: 't', source: 'demande', ou: '', citation: 'c' }]);
    expect(l.pieces_absentes).toEqual([]);
    expect(() => lectureDe('pas de json')).toThrow('aucun objet JSON');
    expect(() => lectureDe('{"point":[]}')).toThrow('« points » absent');
  });

  it('apparier : par source et citation, en multiensemble ; un point d\'une seule lecture est gardé et marqué', () => {
    const a = [pt('A1'), pt('commun'), pt('commun'), pt('seul A')];
    const b = [pt(' Commun.'), pt('A1'), pt('seul B')];
    const r = apparier(a, b);
    expect(r.map((p) => [p.citation, p.lectures])).toEqual([
      ['A1', ['A', 'B']], ['commun', ['A', 'B']], ['commun', ['A']], ['seul A', ['A']], ['seul B', ['B']],
    ]); // deux « commun » chez A, un chez B : le second reste d'une seule lecture
    expect(apparier([pt('x', { source: 'plan' })], [pt('x')]).map((p) => p.lectures)).toEqual([['A'], ['B']]); // même citation, source différente
  });

  it('verifierCitations : une citation absente de sa source est dite (hallucination) ; pièce binaire : non vérifiable', () => {
    const sources = new Map<string, string | null>([['demande', 'Le bouton doit être vert. Exporter en CSV.'], ['plan', ''], ['img.png', null]]);
    const r = verifierCitations([pt('bouton doit être VERT'), pt('exporter en PDF'), pt('x', { source: 'img.png' }), pt('y', { source: 'inconnue.md' }), pt('')], sources);
    expect(r.map((p) => p.citation_verifiee)).toEqual([true, false, null, false, false]);
  });

  it('sourceDite : la pièce par son chemin relatif au dépôt, quelle que soit la forme rendue par la lecture', () => {
    const pieces = ['/d/repo/docs/maquette.pdf', '/ailleurs/spec.md'];
    expect(sourceDite('/d/repo/docs/maquette.pdf', '/d/repo', pieces)).toBe('docs/maquette.pdf');
    expect(sourceDite('maquette.pdf', '/d/repo', pieces)).toBe('docs/maquette.pdf');
    expect(sourceDite('spec.md', '/d/repo', pieces)).toBe('/ailleurs/spec.md');
    expect(sourceDite('Demande', '/d/repo', pieces)).toBe('demande');
  });

  it('piecesManquantes (cas générique du relevé : maquette citée, pas donnée) : refus ; donnée, présente au dépôt ou citation inventée : rien', () => {
    const repo = depot();
    const a = { repo, demande: 'Suis la maquette ecran-accueil.png pour la page. Lis a.txt.', plan: '', pieces: ['/x/autre/spec.pdf'] };
    const cite = { document: 'ecran-accueil.png', citation: 'Suis la maquette ecran-accueil.png' };
    expect(piecesManquantes([cite, { ...cite }], a)).toEqual([cite]); // deux lectures, un seul refus
    expect(piecesManquantes([cite], { ...a, pieces: ['/x/ecran-accueil.png'] })).toEqual([]);
    expect(piecesManquantes([{ document: 'a.txt', citation: 'Lis a.txt' }], a)).toEqual([]); // dans le dépôt
    expect(piecesManquantes([{ document: 'charte.pdf', citation: 'suis la charte' }], a)).toEqual([]); // citation absente du texte : inventée, pas un refus
  });

  it('nonCitees : les phrases de la demande qu\'aucun point ne cite, dites au lead', () => {
    const d = 'Ajoute un export CSV des vols. Le séparateur est le point-virgule.\nOK.';
    expect(nonCitees(d, [pt('export CSV des vols')])).toEqual(['Le séparateur est le point-virgule.']);
  });

  it('fusionner : un contrat existant garde ses numéros et rendus ; une citation relue n\'est pas doublée ; un point neuf prend le numéro suivant', () => {
    const ancien = [{ ...pt('a'), n: 1, rendu: { fait: true, preuve: 'a.txt' } }, { ...pt('b'), n: 3, rendu: null }];
    const r = fusionner(ancien, [pt('B.'), pt('c'), pt('a'), pt('a')]);
    expect(r.points.map((p) => [p.n, p.citation])).toEqual([[1, 'a'], [3, 'b'], [4, 'c'], [5, 'a']]); // « a » deux fois lu : le second est neuf
    expect(r.points[0].rendu).toEqual({ fait: true, preuve: 'a.txt' });
    expect(r.neufs).toBe(2);
    expect(fusionner(undefined, [pt('x')]).points).toEqual([{ n: 1, ...pt('x'), rendu: null }]);
  });
});

describe('écriture et contrôle du contrat (L1254)', () => {
  it('ecrireContrat : écrit et commite le contrat, dit chaque point au lead ; relancé sans changement, ni écriture ni commit', () => {
    const repo = depot(), out: string[] = [];
    const c = ecrireContrat(repo, { ...lu([pt('un'), pt('deux')]), points: [{ ...pt('un'), lectures: ['A'], citation_verifiee: false }, { ...pt('deux'), lectures: ['A', 'B'], citation_verifiee: true }] }, (l) => out.push(l));
    expect(git(repo, 'log', '-1', '--format=%s')).toBe('chore(L9): contrat du lot (L1254)');
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(out[0]).toMatch(/^contrat du lot L9 \(\.cadence\/contrats\/L9\.json, commit [0-9a-f]+\) : 2 point\(s\) ; lectures : 2, 0\.50 \$$/);
    expect(out[1]).toBe('  1. [demande] « un » — exiger un  ⚠ une seule lecture (A), citation introuvable dans sa source');
    expect(instantane(c)).toEqual([{ n: 1, ...pt('un') }, { n: 2, ...pt('deux') }]);
    expect(c!.texte).toContain('Contrat du lot L9');
    const tete = git(repo, 'rev-parse', 'HEAD');
    ecrireContrat(repo, { ...lu([pt('un'), pt('deux')]), points: JSON.parse(readFileSync(join(repo, fichierContrat('L9')), 'utf8')).points }, () => {});
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(tete);
  });

  it('ecrireContrat à la relance : le contrat commité garde ses rendus, les points neufs s\'ajoutent', () => {
    const repo = depot();
    ecrireContrat(repo, lu([pt('un')]), () => {});
    ecrireRendus(repo, 'L9', { 1: { fait: true, preuve: 'a.txt:2' } });
    const out: string[] = [], c = ecrireContrat(repo, lu([pt('Un'), pt('trois')]), (l) => out.push(l));
    const f = JSON.parse(readFileSync(join(repo, fichierContrat('L9')), 'utf8'));
    expect(f.points.map((p: Point) => [p.n, p.citation, p.rendu])).toEqual([[1, 'un', { fait: true, preuve: 'a.txt:2' }], [2, 'trois', null]]);
    expect(out[0]).toContain('2 point(s), dont 1 neuf(s) (contrat existant gardé)');
    expect(instantane(c).map((p) => p.n)).toEqual([1, 2]);
  });

  it('ecrireContrat : un commit refusé (hook) lève en disant ce qui reste et comment le retirer', () => {
    const repo = depot();
    writeFileSync(join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho refusé par le hook >&2\nexit 1\n'); chmodSync(join(repo, '.git', 'hooks', 'pre-commit'), 0o755);
    expect(() => ecrireContrat(repo, lu([pt('un')]), () => {})).toThrow(/son commit est refusé \(refusé par le hook\) ; aucune session lancée ; le worktree .* et la branche main restent : git worktree remove --force/);
  });

  it('cas D-48 : 8 points, 2 rendus → refus, les 6 autres nommés', () => {
    const repo = depot(), c = ecrireContrat(repo, lu([1, 2, 3, 4, 5, 6, 7, 8].map((i) => pt(`exigence ${i}`))), () => {});
    ecrireRendus(repo, 'L9', { 1: { fait: true, preuve: 'a.txt:1' }, 2: { fait: false, raison: 'hors lot, accord du lead' } });
    const r = controleContrat(repo, 'L9', instantane(c));
    expect(r.ok).toBe(false);
    expect(r.manques.map((m) => m.n)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(r.detail.split('\n')[0]).toBe('contrat incomplet (L1254) : 6 point(s) sur 8 sans rendu valable dans .cadence/contrats/L9.json :');
    expect(r.detail).toContain('- point 3 (« exiger exigence 3 ») : sans rendu');
  });

  it('chaque point rendu, preuve commitée : complet', () => {
    const repo = depot(), c = ecrireContrat(repo, lu([pt('un'), pt('deux'), pt('trois')]), () => {});
    ecrireRendus(repo, 'L9', { 1: { fait: true, preuve: 'a.txt' }, 2: { fait: true, preuve: 'a.txt:2-3' }, 3: { fait: false, raison: 'refusé par Sylvain' } });
    expect(controleContrat(repo, 'L9', instantane(c))).toMatchObject({ ok: true, manques: [] });
  });

  it.each([
    ['« conforme » sans preuve (cas générique du relevé)', { fait: true, preuve: 'conforme' }, 'preuve introuvable au commit du run (conforme)'],
    ['fait sans preuve', { fait: true }, 'fait sans preuve'],
    ['preuve : un fichier absent', { fait: true, preuve: 'test/inexistant.test.ts:3' }, 'preuve introuvable au commit du run (test/inexistant.test.ts)'],
    ['preuve : un dossier', { fait: true, preuve: '.cadence' }, 'preuve introuvable au commit du run (.cadence)'],
    ['preuve : une ligne hors du fichier', { fait: true, preuve: 'a.txt:4' }, "preuve hors du fichier (a.txt n'a pas de ligne 4)"],
    ['preuve : ligne 0', { fait: true, preuve: 'a.txt:0' }, "preuve hors du fichier (a.txt n'a pas de ligne 0)"],
    ['non fait sans raison', { fait: false, raison: '  ' }, 'non fait sans raison'],
    ['rendu mal formé', { fait: 'oui' }, 'rendu mal formé (fait : true ou false)'],
  ])('rendu refusé : %s', (_, rendu, pourquoi) => {
    const repo = depot(), c = ecrireContrat(repo, lu([pt('un')]), () => {});
    ecrireRendus(repo, 'L9', { 1: rendu });
    expect(controleContrat(repo, 'L9', instantane(c)).manques).toEqual([{ n: 1, texte: 'exiger un', pourquoi }]);
  });

  it('preuve non commitée, rendu non commité : refusés (seul le commit du run compte)', () => {
    const repo = depot(), c = ecrireContrat(repo, lu([pt('un'), pt('deux')]), () => {});
    writeFileSync(join(repo, 'neuf.test.ts'), 'x');
    ecrireRendus(repo, 'L9', { 1: { fait: true, preuve: 'neuf.test.ts' } });
    ecrireRendus(repo, 'L9', { 2: { fait: false, raison: 'pas le temps' } }, false);
    expect(controleContrat(repo, 'L9', instantane(c)).manques.map((m) => m.pourquoi)).toEqual(['preuve introuvable au commit du run (neuf.test.ts)', 'sans rendu']);
  });

  it('un point réécrit, retiré, ou un numéro en double (deux runs du lot) : refusés, même avec un rendu', () => {
    const repo = depot(), c = ecrireContrat(repo, lu([pt('un'), pt('deux'), pt('trois')]), () => {});
    const f = join(repo, fichierContrat('L9')), k = JSON.parse(readFileSync(f, 'utf8'));
    const fait = { fait: true, preuve: 'a.txt' };
    k.points = [{ ...k.points[0], texte: 'exiger moins', rendu: fait }, { ...k.points[2], rendu: fait }, { ...k.points[2], citation: 'autre', rendu: fait }];
    writeFileSync(f, JSON.stringify(k)); git(repo, 'commit', '-qam', 'réécrit');
    expect(controleContrat(repo, 'L9', instantane(c)).manques.map((m) => [m.n, m.pourquoi])).toEqual([
      [1, 'texte, source, ou ou citation changés depuis le lancement'], [2, 'retiré du contrat'],
      [3, 'texte, source, ou ou citation changés depuis le lancement'], [3, 'numéro en double (2 points)'],
    ]);
  });

  it('contrat retiré ou illisible au commit du run : chaque point est sans rendu', () => {
    const repo = depot(), c = ecrireContrat(repo, lu([pt('un')]), () => {});
    writeFileSync(join(repo, fichierContrat('L9')), '{ pas du json'); git(repo, 'commit', '-qam', 'cassé');
    expect(controleContrat(repo, 'L9', instantane(c)).manques[0].pourquoi).toMatch(/^contrat JSON illisible/);
    git(repo, 'rm', '-q', fichierContrat('L9')); git(repo, 'commit', '-qm', 'retiré');
    expect(controleContrat(repo, 'L9', instantane(c)).manques[0].pourquoi).toBe('contrat absent du commit du run');
  });

  it('avecContrat et contratAvantIntegration : sans contrat, rien ne change', () => {
    const e = { etat: 'en-cours', detail: '', worktree: '/nulle/part', lot: 'L9' };
    expect(avecContrat(e, 'p', 'revue de la boucle')).toBe('p');
    const p = { session: () => true, question: () => null, fin: () => 'fin', out: () => {} };
    expect(contratAvantIntegration(e, p, 'suite')).toBe('suite');
  });
});
