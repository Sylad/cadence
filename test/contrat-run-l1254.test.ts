// L1254 (D-108, réduit par D-112) : le contrat du lot sans session. Une lecture qui ne refuse jamais (contrat réduit, ⚠), citations vérifiées, pièces
// manquantes dites, écriture commitée (un contrat déjà commité est gardé), rien de tronqué, contrôle de fin (preuves, demande et points figés).
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  avecContrat, contratAvantIntegration, contratDeCorrection, controleContrat, ecrireContrat, fichierContrat, lectureDe, lireContrat, nonCitees, normaliser,
  piecesManquantes, sourceDite, textesSources, verifierCitations, type Instantane, type Point,
} from '../scripts/contrat-run.mjs';
import { tempDir } from './helpers.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
function depot(): string {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main'); writeFileSync(join(r, 'a.txt'), 'un\ndeux\ntrois\n'); git(r, 'add', '.'); git(r, 'commit', '-qm', 'base');
  return r;
}
const pt = (citation: string, o: Partial<Point> = {}): Point => ({ texte: `exiger ${citation}`, source: 'demande', ou: '', citation, ...o });
const lu = (points: Point[], o: { demande?: string; alertes?: string[] } = {}) => ({ lot: 'L9', demande: o.demande ?? 'la demande', points: points.map((p) => ({ citation_verifiee: true, ...p })), alertes: o.alertes ?? [], cout: 0.5 });
/** `lireContrat` avec un faux lecteur : `rend` est ce que la lecture rend (ou lève) ; `appels` compte les lectures. */
function lire(repo: string, demande: string, rend: () => { echec: string | null; resultat: string; cout: number }, o: { pieces?: string[]; appels?: unknown[] } = {}) {
  return lireContrat({ repo, lot: 'L9', demande, pieces: o.pieces ?? [], modele: 'm', env: {}, lecteur: (args) => { o.appels?.push(args); return { stdout: '', code: 0 }; } },
    { creer: () => { throw new Error('exécuteur réel'); }, lire: rend, lienHote: /^X$/ })!;
}
const reponse = (points: Point[], pieces_absentes: unknown[] = []) => () => ({ echec: null, resultat: JSON.stringify({ points, pieces_absentes }), cout: 0.25 });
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

  // Revue (défaut 2) et second avis (défaut 1) : deux pièces de même nom de fichier.
  it('sourceDite : deux pièces de même nom → chacune la sienne ; le nom seul, ambigu, n\'en choisit aucune', () => {
    const pieces = ['/r/docs/specs/a/fiche.yaml', '/r/docs/specs/b/fiche.yaml'];
    expect(pieces.map((p) => sourceDite(p, '/r', pieces))).toEqual(['docs/specs/a/fiche.yaml', 'docs/specs/b/fiche.yaml']);
    expect(sourceDite('b/fiche.yaml', '/r', pieces)).toBe('docs/specs/b/fiche.yaml');
    expect(sourceDite('specs/a/fiche.yaml', '/r', pieces)).toBe('docs/specs/a/fiche.yaml');
    expect(sourceDite('fiche.yaml', '/r', pieces)).toBe('fiche.yaml'); // ambigu : gardé tel quel, la citation sera dite introuvable
    expect(sourceDite('c/fiche.yaml', '/r', pieces)).toBe('c/fiche.yaml');
    expect(sourceDite('/r/docs/specs/a/fiche.yaml', '/r', ['/r/docs/specs/ba/fiche.yaml'])).toBe('/r/docs/specs/a/fiche.yaml');
    expect(sourceDite('a/fiche.yaml', '/r', ['/r/docs/specs/ba/fiche.yaml'])).toBe('a/fiche.yaml'); // « ba/ » ne finit pas par « /a/ »
  });

  it('textesSources : deux pièces de même nom gardent chacune leur texte ; la citation de chacune est trouvée dans la sienne', () => {
    const r = tempDir();
    for (const [d, t] of [['a', 'Le titre est bleu.'], ['b', 'Le pied est gris.']]) { mkdirSync(join(r, d)); writeFileSync(join(r, d, 'fiche.yaml'), t); }
    const pieces = [join(r, 'a', 'fiche.yaml'), join(r, 'b', 'fiche.yaml')];
    const s = textesSources(r, 'demande', '', pieces);
    expect([s.get('a/fiche.yaml'), s.get('b/fiche.yaml')]).toEqual(['Le titre est bleu.', 'Le pied est gris.']);
    const v = verifierCitations([pt('titre est bleu', { source: 'a/fiche.yaml' }), pt('pied est gris', { source: 'b/fiche.yaml' }), pt('pied est gris', { source: 'a/fiche.yaml' })], s);
    expect(v.map((p) => p.citation_verifiee)).toEqual([true, true, false]);
  });

  it('piecesManquantes (cas générique du relevé : maquette citée, pas donnée) : dite ; donnée, présente au dépôt ou citation inventée : rien', () => {
    const repo = depot();
    const a = { repo, demande: 'Suis la maquette ecran-accueil.png pour la page. Lis a.txt.', plan: '', pieces: ['/x/autre/spec.pdf'] };
    const cite = { document: 'ecran-accueil.png', citation: 'Suis la maquette ecran-accueil.png' };
    expect(piecesManquantes([cite], a)).toEqual([cite]);
    expect(piecesManquantes([cite], { ...a, pieces: ['/x/ecran-accueil.png'] })).toEqual([]);
    expect(piecesManquantes([{ document: 'a.txt', citation: 'Lis a.txt' }], a)).toEqual([]); // dans le dépôt
    expect(piecesManquantes([{ document: 'charte.pdf', citation: 'suis la charte' }], a)).toEqual([]); // citation absente du texte : inventée, rien à dire
  });

  // Second avis (défaut 2) : un document cité qui existe sur le disque HORS du dépôt et n'est pas donné avec --piece : la session ne le lira pas.
  it('piecesManquantes : un fichier qui existe hors du dépôt n\'est pas donné (absolu ou par ../) ; le même, donné avec --piece : rien', () => {
    const repo = depot(), hors = join(tempDir(), 'README.md'); writeFileSync(hors, 'doc');
    const a = (document: string, pieces: string[] = []) => piecesManquantes([{ document, citation: `Suis ${document}` }], { repo, demande: `Suis ${document} pour le format.`, pieces });
    expect(a(hors)).toHaveLength(1);
    expect(relative(repo, hors).startsWith('..')).toBe(true);
    expect(a(relative(repo, hors))).toHaveLength(1);
    expect(a(hors, [hors])).toEqual([]);
    expect(a(join(repo, 'a.txt'))).toEqual([]); // absolu, dans le dépôt
    writeFileSync(join(repo, 'brouillon.md'), 'doc');
    expect(a('brouillon.md')).toHaveLength(1); // dans le dossier mais pas commité : absent du worktree du run
    expect(a('./a.txt')).toEqual([]);
  });

  // Second avis (défaut 2) : la maquette des clients demandée, celle des lots jointe ; même nom de fichier.
  it('piecesManquantes : une pièce de même nom mais d\'un autre dossier ne remplace pas le document cité', () => {
    const repo = depot(), cite = { document: 'clients/maquette-charge-1440.png', citation: 'Suis clients/maquette-charge-1440.png' };
    const a = (pieces: string[]) => ({ repo, demande: 'Suis clients/maquette-charge-1440.png', pieces });
    expect(piecesManquantes([cite], a(['/x/panneau-lots/maquette-charge-1440.png']))).toEqual([cite]);
    expect(piecesManquantes([cite], a(['/x/panneau-clients/maquette-charge-1440.png']))).toEqual([cite]); // « panneau-clients/ » n'est pas « clients/ »
    expect(piecesManquantes([cite], a(['/x/clients/maquette-charge-1440.png']))).toEqual([]);
    expect(piecesManquantes([{ ...cite, document: './clients/maquette-charge-1440.png' }], a(['/x/clients/maquette-charge-1440.png']))).toEqual([]);
    expect(piecesManquantes([{ ...cite, document: 'maquette-charge-1440.png' }], a(['/x/panneau-lots/maquette-charge-1440.png']))).toEqual([]); // nom seul : donné
    expect(piecesManquantes([cite], a([]))).toEqual([cite]);
  });

  it('nonCitees : les phrases de la demande qu\'aucun point ne cite, dites au lead', () => {
    const d = 'Ajoute un export CSV des vols. Le séparateur est le point-virgule.\nOK.';
    expect(nonCitees(d, [pt('export CSV des vols')])).toEqual(['Le séparateur est le point-virgule.']);
  });

  // Revue (défaut 1) : la limite du modèle, une surcharge, un délai, une réponse illisible ou vide ne refusent jamais le run.
  it.each([
    ['limite Opus (is_error, subtype success)', () => ({ echec: 'session s : erreur (« You\'ve hit your Opus limit · resets Fri 10am (Europe/Paris) »), code 1', resultat: 'You\'ve hit your Opus limit', cout: 0.1 }), 'Opus limit · resets Fri 10am', 0.1],
    ['délai : aucun result', () => ({ echec: 'sortie illisible (délai de 600 s dépassé)', resultat: '', cout: 0 }), 'délai de 600 s dépassé', 0],
    ['réponse vide', () => ({ echec: null, resultat: '  ', cout: 0.2 }), 'réponse vide', 0.2],
    ['réponse sans JSON', () => ({ echec: null, resultat: 'Je ne peux pas.', cout: 0.2 }), 'aucun objet JSON', 0.2],
    ['aucun point', () => ({ echec: null, resultat: '{"points":[]}', cout: 0.2 }), 'aucun point lu', 0.2],
    ['l\'exécuteur lève', () => { throw new Error('spawn claude ENOENT'); }, 'spawn claude ENOENT', 0],
  ])('lireContrat, lecture en échec (%s) : contrat réduit à la demande et aux pièces mot pour mot, une ligne ⚠, coût gardé', (_, rend, raison, cout) => {
    const repo = depot(), piece = join(repo, 'a.txt'), demande = 'Ajoute un export CSV.\nLe séparateur est le point-virgule, sauf pour les montants.';
    const r = lire(repo, demande, rend, { pieces: [piece] });
    expect(r.points).toEqual([
      { texte: 'Tenir tout ce que demande la demande', source: 'demande', ou: '', citation: demande },
      { texte: 'Tenir tout ce que demande cette pièce, lue en entier', source: 'a.txt', ou: '', citation: '' }]);
    expect(r.alertes).toHaveLength(1);
    expect(r.alertes[0]).toContain('contrat réduit à la demande et aux pièces, mot pour mot : lecture en échec (');
    expect(r.alertes[0]).toContain(raison);
    expect(r).toMatchObject({ demande, cout });
  });

  it('lireContrat : un contrat lisible déjà commité dans le dépôt → aucune lecture (coût 0) ; illisible : relu', () => {
    const repo = depot(), appels: unknown[] = [];
    mkdirSync(dirname(join(repo, fichierContrat('L9'))), { recursive: true });
    writeFileSync(join(repo, fichierContrat('L9')), '{"points":[{"n":1}]}'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'contrat');
    expect(lire(repo, 'Une demande assez longue.', reponse([pt('Une demande assez longue.')]), { appels })).toMatchObject({ cout: 0, alertes: [expect.stringContaining('déjà commité dans le dépôt, pas de lecture')] });
    expect(appels).toEqual([]);
    for (const illisible of ['{ cassé', '{"points":[]}']) { writeFileSync(join(repo, fichierContrat('L9')), illisible); git(repo, 'commit', '-qam', 'cassé'); } // vide : rien à tenir, relu
    expect(lire(repo, 'Une demande assez longue.', reponse([pt('Une demande assez longue.')]), { appels })).toMatchObject({ cout: 0.25, alertes: [] });
    expect(appels).toHaveLength(1);
  });

  it('lireContrat : sans lot ou sans lecteur, null', () => {
    const o = { creer: () => { throw new Error('exécuteur réel'); }, lire: () => ({ echec: null, resultat: '', cout: 0 }), lienHote: /^X$/ };
    expect(lireContrat({ repo: '/x', demande: 'd', pieces: [], modele: 'm', lecteur: () => ({ stdout: '', code: 0 }) }, o)).toBeNull();
    expect(lireContrat({ repo: '/x', lot: 'L9', demande: 'd', pieces: [], modele: 'm', lecteur: null }, o)).toBeNull();
    expect(lireContrat({ repo: '/x', lot: 'L9', demande: 'd', pieces: [], modele: 'm', exec: () => {} }, o)).toBeNull(); // exécuteur de session injecté, pas de lecteur
  });
});

describe('écriture et contrôle du contrat (L1254)', () => {
  it('ecrireContrat : écrit et commite le contrat (demande, points, alertes), dit chaque point et chaque ⚠ au lead', () => {
    const repo = depot(), out: string[] = [];
    const c = ecrireContrat(repo, lu([pt('un', { citation_verifiee: false }), pt('deux')], { alertes: ['document cité et pas donné : « m.png »'] }), (l) => out.push(l));
    expect(git(repo, 'log', '-1', '--format=%s')).toBe('chore(L9): contrat du lot (L1254)');
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(out[0]).toMatch(/^contrat du lot L9 \(\.cadence\/contrats\/L9\.json, commit [0-9a-f]+\) : 2 point\(s\) ; lecture : 0\.50 \$$/);
    expect(out.slice(1)).toEqual(['  1. [demande] « un » — exiger un  ⚠ citation introuvable dans sa source', '  2. [demande] « deux » — exiger deux', '  ⚠ document cité et pas donné : « m.png »']);
    expect(instantane(c)).toEqual({ demande: 'la demande', points: [{ n: 1, ...pt('un') }, { n: 2, ...pt('deux') }] });
    expect(JSON.parse(readFileSync(join(repo, fichierContrat('L9')), 'utf8'))).toMatchObject({ lot: 'L9', demande: 'la demande', alertes: ['document cité et pas donné : « m.png »'] });
    expect(c!.texte).toContain('Contrat du lot L9');
    expect(c!.texte).toContain('⚠ document cité et pas donné : « m.png »');
    expect(c!.texte).toContain('<demande>\nla demande\n</demande>');
  });

  // D-87, donnée périmée : la lecture date d'avant le worktree ; un contrat déjà au commit de départ (relance, ou arrivé pendant la lecture) est gardé.
  it('ecrireContrat : un contrat déjà commité est gardé tel quel — ni écriture, ni commit, ni point ajouté ; l\'instantané est le sien', () => {
    const repo = depot();
    ecrireContrat(repo, lu([pt('un')]), () => {});
    ecrireRendus(repo, 'L9', { 1: { fait: true, preuve: 'a.txt:2' } });
    const tete = git(repo, 'rev-parse', 'HEAD'), texte = readFileSync(join(repo, fichierContrat('L9')), 'utf8'), out: string[] = [];
    const c = ecrireContrat(repo, lu([pt('Un'), pt('trois')], { alertes: ['neuve'] }), (l) => out.push(l));
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(tete);
    expect(readFileSync(join(repo, fichierContrat('L9')), 'utf8')).toBe(texte);
    expect(out).toEqual(['contrat du lot L9 (.cadence/contrats/L9.json, déjà commité, gardé tel quel) : 1 point(s) ; lecture : 0.50 $', '  1. [demande] « un » — exiger un']);
    expect(instantane(c)).toEqual({ demande: 'la demande', points: [{ n: 1, ...pt('un') }] });
    expect(c!.texte).toContain('(rendu : fait, a.txt:2)');
  });

  it('ecrireContrat : un contrat illisible au commit de départ est réécrit, et dit', () => {
    const repo = depot();
    mkdirSync(dirname(join(repo, fichierContrat('L9'))), { recursive: true });
    writeFileSync(join(repo, fichierContrat('L9')), '{ cassé'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'cassé');
    const out: string[] = [], c = ecrireContrat(repo, lu([pt('un')]), (l) => out.push(l));
    expect(out.at(-1)).toMatch(/^ {2}⚠ contrat illisible au commit de départ \(JSON illisible .*\) : réécrit$/);
    expect(controleContrat(repo, 'L9', instantane(c)).manques.map((m) => m.pourquoi)).toEqual(['sans rendu']);
  });

  // Second avis (défaut 3) : une exigence longue dont la fin change le sens ; coupée à 160 ou 200 caractères, la passe de correction perdait « sauf les mineurs ».
  it('rien de tronqué : texte, citation, demande et preuve entiers pour le lead, la passe de correction et le contrôle de fin', () => {
    const repo = depot(), long = `Le formulaire d'inscription demande ${'le nom, le prénom, la date de naissance, '.repeat(8)}à tous les visiteurs, sauf les mineurs`;
    const out: string[] = [], c = ecrireContrat(repo, lu([pt(long, { texte: `Exiger : ${long}` })], { demande: `${long}.` }), (l) => out.push(l));
    expect(long.length).toBeGreaterThan(300);
    const e = { etat: '', detail: '', worktree: repo, lot: 'L9', contrat: instantane(c) }, correction = contratDeCorrection(e);
    expect(correction).toContain(`1. [demande] « ${long} » — Exiger : ${long}`);
    expect(correction).toContain(`<demande>\n${long}.\n</demande>`);
    expect(avecContrat(e, 'p', 'revue de la boucle')).toBe(`p${correction}`);
    expect(out[1]).toBe(`  1. [demande] « ${long} » — Exiger : ${long}`);
    const preuve = `${'dossier/'.repeat(20)}absent.test.ts`;
    ecrireRendus(repo, 'L9', { 1: { fait: true, preuve } });
    expect(controleContrat(repo, 'L9', instantane(c)).detail).toContain(`- point 1 (« Exiger : ${long} ») : preuve introuvable au commit du run (${preuve})`);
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

  it('la demande du contrat changée ou retirée par la session : refusé, même tout rendu', () => {
    const repo = depot(), c = ecrireContrat(repo, lu([pt('un')]), () => {});
    const k = ecrireRendus(repo, 'L9', { 1: { fait: true, preuve: 'a.txt' } });
    expect(controleContrat(repo, 'L9', instantane(c)).ok).toBe(true);
    for (const demande of ['la demande, en plus court', undefined]) {
      writeFileSync(join(repo, fichierContrat('L9')), JSON.stringify({ ...k, demande })); git(repo, 'commit', '-qam', 'demande');
      expect(controleContrat(repo, 'L9', instantane(c)).manques).toEqual([{ n: 0, texte: 'la demande', pourquoi: '« demande » changée ou retirée depuis le lancement' }]);
    }
  });

  it('contrat retiré ou illisible au commit du run : chaque point est sans rendu', () => {
    const repo = depot(), c = ecrireContrat(repo, lu([pt('un')]), () => {});
    writeFileSync(join(repo, fichierContrat('L9')), '{ pas du json'); git(repo, 'commit', '-qam', 'cassé');
    expect(controleContrat(repo, 'L9', instantane(c)).manques[0].pourquoi).toMatch(/^contrat JSON illisible/);
    writeFileSync(join(repo, fichierContrat('L9')), '{"demande":"la demande","points":[]}'); git(repo, 'commit', '-qam', 'vidé');
    expect(controleContrat(repo, 'L9', instantane(c)).manques).toEqual([{ n: 1, texte: 'exiger un', pourquoi: 'contrat « points » absent ou vide' }]);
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
