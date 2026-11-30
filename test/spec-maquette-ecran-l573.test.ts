import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFiche } from '../src/spec.js';
import { completeIndex } from '../src/orchestrate/maquette-ecran.js';

import { git } from './orchestrate-harness.js';
import { gitRepo } from './helpers.js';
import { ecrit } from './spec-helpers.js';
import { parse, stringify } from 'yaml';

// L573 (issue #34) : une fiche qui déclare `ecran.maquette` (l'index) ET `ecran.maquette_ecran` (la page qui dessine les états) :
// ce qui est dessiné dans la page mais absent de l'index est complété par le programme, sans faire échouer trois passes.

const DOSSIER = 'docs/specs/prochain-match';
const PAGE = `${DOSSIER}/ecran/page.html`;

interface Cas {
  /** testid dessinés dans la page maquette_ecran (par défaut tous les champs de la fiche). */
  testids?: string[];
  etats?: string[];
  /** captures posées à côté de la page (par défaut : celles qui manquent du dossier de la fiche, `sansCapture`). */
  captures?: string[];
  sansTestid?: string;
  sansSection?: string;
  sansCapture?: string[];
  page?: string;
}

/** Une session spec qui a écrit la page maquette_ecran en plus de l'index : la page dessine ce que l'index n'a pas. */
function depot(o: Cas = {}) {
  const dir = gitRepo();
  const page = o.page ?? PAGE;
  const fiche = ecrit(dir, {
    sansTestid: o.sansTestid,
    sansSection: o.sansSection,
    sansCapture: o.sansCapture,
    fiche: (d) => {
      d.ecran.maquette_ecran = page;
    },
  });
  const doc = parse(readFileSync(join(dir, fiche), 'utf8')) as any;
  const ids: string[] = o.testids ?? doc.champs.map((c: any) => c.id);
  const etats: string[] = o.etats ?? doc.etats;
  const pageDir = join(dir, page, '..');
  mkdirSync(pageDir, { recursive: true });
  writeFileSync(join(dir, page), [...ids.map((i) => `<p data-testid="${i}">${i}</p>`), ...etats.map((e) => `<section id="etat-${e}"></section>`)].join('\n'));
  const files = [page];
  for (const e of etats) for (const w of [1440, 390]) {
    const nom = `maquette-${e}-${w}.png`;
    if (!(o.captures ?? o.sansCapture ?? []).includes(nom)) continue;
    writeFileSync(join(pageDir, nom), `page ${e} ${w}`);
    files.push(`${DOSSIER}/ecran/${nom}`);
  }
  git(dir, 'add', '--', ...files);
  git(dir, 'commit', '-q', '-m', 'feat(L1): page maquette_ecran', '--', ...files);
  return { dir, fiche };
}

const index = (dir: string) => readFileSync(join(dir, DOSSIER, 'maquette.html'), 'utf8');

describe('index de la maquette complété depuis maquette_ecran (L573, issue #34)', () => {

  it('les captures maquette-<état>-<largeur>.png de la page sont copiées dans le dossier de la fiche, sans écraser une capture déjà là', () => {
    const { dir, fiche } = depot({ sansCapture: ['maquette-erreur-1440.png', 'maquette-erreur-390.png'], captures: ['maquette-erreur-1440.png', 'maquette-erreur-390.png', 'maquette-vide-1440.png'] });
    const déjà = readFileSync(join(dir, DOSSIER, 'maquette-vide-1440.png'), 'utf8');
    const faits = completeIndex(dir, fiche);
    expect(faits).toEqual(expect.arrayContaining([`${DOSSIER}/maquette-erreur-1440.png`, `${DOSSIER}/maquette-erreur-390.png`]));
    expect(faits).not.toContain(`${DOSSIER}/maquette-vide-1440.png`);
    expect(readFileSync(join(dir, DOSSIER, 'maquette-erreur-390.png'), 'utf8')).toBe('page erreur 390');
    expect(readFileSync(join(dir, DOSSIER, 'maquette-vide-1440.png'), 'utf8')).toBe(déjà);
  });

  it('rejoué : le second appel n\'écrit rien (idempotent)', () => {
    const { dir, fiche } = depot({ sansTestid: 'score', sansSection: 'erreur' });
    completeIndex(dir, fiche);
    const avant = index(dir);
    expect(completeIndex(dir, fiche)).toEqual([]);
    expect(index(dir)).toBe(avant);
  });

  it('une fiche sans maquette_ecran : rien n\'est touché', () => {
    const dir = gitRepo();
    const fiche = ecrit(dir, { sansTestid: 'score' });
    expect(completeIndex(dir, fiche)).toEqual([]);
    expect(index(dir)).not.toContain('data-testid="score"');
  });

  it('maquette_ecran identique à l\'index, absente du dépôt ou hors du dépôt : rien n\'est touché ni ne plante', () => {
    for (const page of [`${DOSSIER}/maquette.html`, `${DOSSIER}/inexistante.html`, '../../hors.html', '/etc/hostname']) {
      const dir = gitRepo();
      const fiche = ecrit(dir, { sansTestid: 'score', fiche: (d) => (d.ecran.maquette_ecran = page) });
      expect(completeIndex(dir, fiche)).toEqual([]);
      expect(index(dir)).not.toContain('data-testid="score"');
    }
  });

  it('fiche illisible ou absente, index absent : aucun plantage, rien d\'écrit', () => {
    const dir = gitRepo();
    expect(completeIndex(dir, `${DOSSIER}/fiche.yaml`)).toEqual([]);
    mkdirSync(join(dir, DOSSIER), { recursive: true });
    writeFileSync(join(dir, DOSSIER, 'fiche.yaml'), ': : [');
    expect(completeIndex(dir, `${DOSSIER}/fiche.yaml`)).toEqual([]);
  });

  it('l\'id d\'un champ est cherché tel quel dans la page : « score » ne se contente pas de « score-final »', () => {
    const { dir, fiche } = depot({ sansTestid: 'score', testids: ['equipe-domicile'] });
    writeFileSync(join(dir, PAGE), `${readFileSync(join(dir, PAGE), 'utf8')}\n<p data-testid="score-final"></p>`);
    expect(completeIndex(dir, fiche)).toEqual([]);
  });

  it('le libellé du champ est échappé dans l\'entrée ajoutée', () => {
    const { dir, fiche } = depot({ sansTestid: 'score' });
    const f = parse(readFileSync(join(dir, fiche), 'utf8')) as any;
    f.champs.find((c: any) => c.id === 'score').libelle = 'A <b> & "c"';
    writeFileSync(join(dir, fiche), stringify(f));
    completeIndex(dir, fiche);
    expect(index(dir)).toContain('<p data-testid="score">A &lt;b&gt; &amp; &quot;c&quot;</p>');
  });
});

describe('le constat nomme maquette_ecran (L573)', () => {

  it('checkFiche accepte maquette_ecran (texte) et refuse une valeur qui n\'est pas un texte', () => {
    const doc = parse(readFileSync(join(__dirname, '..', 'templates', 'fiche.yaml'), 'utf8')) as any;
    expect(checkFiche(doc)).toEqual([]);
    doc.ecran.maquette_ecran = 'docs/specs/mon-ecran/ecran.html';
    expect(checkFiche(doc)).toEqual([]);
    doc.ecran.maquette_ecran = 42;
    expect(checkFiche(doc).join('\n')).toContain('ecran.maquette_ecran : texte attendu');
  });
});
