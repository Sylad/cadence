// L1190 (16-12, « une revue UX aurait dû voir ça ») : ux-reviewer et qa-reviewer regardent l'app aux largeurs de `ux.widths` (cadence.yaml), 390, 1440 et
// 1920 par défaut, au lieu de 1440 et 390 seuls ; à la plus grande, la figure principale d'un panneau couvre au moins 50 % de son conteneur, sinon
// constat majeur. Bords : une faute de frappe sous `ux:` ne retombe pas en silence sur les défauts, une largeur répétée ou écrite en texte est refusée,
// l'ordre de la liste ne change rien ; la mesure porte sur ce qui est dessiné (un <svg> à 100 % qui dessine 20 %) et distingue 100×30 de 30×100.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readUxWidths } from '../src/config/ux-keys.js';
import { validateConfig } from '../src/config/config-set.js';
import { tempDir } from './helpers.js';

const root = join(__dirname, '..');
const lire = (f: string) => readFileSync(join(root, f), 'utf8');
const plat = (s: string) => s.replace(/\s+/g, ' ');

/** Un cadence.yaml de contenu `yaml` dans un dossier neuf ; rend son chemin et son dossier. */
function config(yaml: string) {
  const dir = tempDir();
  const file = join(dir, 'cadence.yaml');
  writeFileSync(file, yaml);
  return { file, dir };
}

describe('L1190 : ux.widths de cadence.yaml', () => {
  it('sans fichier, sans clé, ux nul ou sans widths : 390, 1440 et 1920', () => {
    expect(readUxWidths(join(tempDir(), 'cadence.yaml'))).toEqual([390, 1440, 1920]);
    for (const y of ['docs: {}\n', 'ux:\n', 'ux: {}\n', 'ux:\n  widths:\n']) expect(readUxWidths(config(y).file), y).toEqual([390, 1440, 1920]);
  });

  it('une liste déclarée remplace les défauts, triée croissante (la dernière est la plus grande) ; l’ordre écrit ne change rien', () => {
    expect(readUxWidths(config('ux:\n  widths: [2560, 390, 1440]\n').file)).toEqual([390, 1440, 2560]);
    expect(readUxWidths(config('ux:\n  widths: [390, 1440, 2560]\n').file)).toEqual([390, 1440, 2560]);
    expect(readUxWidths(config('ux:\n  widths: [1920]\n').file)).toEqual([1920]);
    expect(readUxWidths(config('ux:\n  widths: [320, 7680]\n').file)).toEqual([320, 7680]);
  });

  it('deux appels rendent deux listes indépendantes : modifier l’une ne touche ni l’autre ni les défauts', () => {
    const f = config('docs: {}\n').file;
    const a = readUxWidths(f);
    a.push(9999);
    expect(readUxWidths(f)).toEqual([390, 1440, 1920]);
  });

  it.each([
    ['ux: [390, 1440]\n', /ux doit être un objet/],
    ['ux: ""\n', /ux doit être un objet/],
    ['ux:\n  width: [390]\n', /ux\.width inconnu \(attendu : widths\)/],
    ['ux:\n  widths: [390]\n  hauteur: 844\n', /ux\.hauteur inconnu/],
    ['ux:\n  widths: []\n', /ux\.widths doit être une liste non vide/],
    ['ux:\n  widths: 1440\n', /ux\.widths doit être une liste non vide/],
    ['ux:\n  widths: [390, "1440"]\n', /« 1440 » n'est pas une largeur entière de 320 à 7680 px/],
    ['ux:\n  widths: [390, 1440px]\n', /« 1440px » n'est pas une largeur entière/],
    ['ux:\n  widths: [390, 1440.5]\n', /« 1440\.5 » n'est pas une largeur entière/],
    ['ux:\n  widths: [319]\n', /« 319 »/],
    ['ux:\n  widths: [7681]\n', /« 7681 »/],
    ['ux:\n  widths: [390, true]\n', /« true »/],
    ['ux:\n  widths: [390, 1440, 390]\n', /ux\.widths : 390 est répétée/],
  ])('refus nommé : %s', (yaml, erreur) => {
    const { file, dir } = config(yaml);
    expect(() => readUxWidths(file)).toThrow(erreur);
    expect(() => validateConfig(file, dir)).toThrow(erreur);
    expect(() => readUxWidths(file)).toThrow(file);
  });

  it('validateConfig (cadence config set) accepte une liste bien formée', () => {
    const { file, dir } = config('ux:\n  widths: [390, 1440, 2560]\n');
    expect(() => validateConfig(file, dir)).not.toThrow();
  });
});

describe('L1190 : les agents lisent ux.widths et mesurent la surface utile', () => {
  const agents = { 'ux-reviewer': lire('agents/ux-reviewer.md'), 'qa-reviewer': lire('agents/qa-reviewer.md') };

  it.each(Object.entries(agents))('%s : une section Widths qui lit ux.widths, défaut 390, 1440 et 1920, hauteurs et valeur fausse', (_, texte) => {
    const t = plat(texte);
    expect(texte).toMatch(/^## Widths$/m);
    expect(t).toContain("at the widths of `ux.widths` in the project's `cadence.yaml` (L1190)");
    expect(t).toContain('Without the key, the widths are **390, 1440 and 1920 px**.');
    expect(t).toContain('The viewport height, in px, is 844 below a width of 768, 900 up to 1440, and 1080 above.');
    expect(t).toMatch(/A value that is not a list of whole widths from 320 to 7680 px, without repeats, is not guessed/);
    // Plus aucune consigne « aux deux largeurs » 1440 et 390.
    expect(texte).not.toMatch(/\*\*1440 px\*\*\s+and\s+\*\*390 px\*\*/);
    expect(t).not.toMatch(/at 1440 and at 390|two widths|both widths|holds at both/);
  });

  it('ux-reviewer : mode maquette, conformité, méthode et sondes passent par chaque largeur ; la grille garde 375, 768, 1024 et 1440', () => {
    const ux = agents['ux-reviewer'];
    expect(ux).toContain('each state is the section `#etat-<état>` — at **each width** (section Widths)');
    expect(ux).toContain('state by state (the states of the sheet), at **each width** (section Widths)');
    expect(plat(ux)).toContain('equivalent) at **each width** (section Widths), in its main states');
    expect(ux).toContain('cadence sondes <page url> --largeur <width> --hauteur <height>');
    expect(ux).toContain('cadence sondes <page url> --barres --largeur <width> --hauteur <height>');
    expect(ux).toContain('Points, at widths **375, 768, 1024 and 1440 px**:');
    // Les captures de la maquette peuvent manquer à une largeur neuve : le relecteur les prend, hors du dépôt.
    expect(plat(ux)).toContain('missing at one of these widths is taken by you, from `maquette.html`, outside the repository');
  });

  it('ux-reviewer : la surface utile — plus grande largeur, 50 %, majeur, ce qui est dessiné, rapports largeur et hauteur, ligne de checklist', () => {
    const ux = agents['ux-reviewer'];
    const s = plat(ux.slice(ux.indexOf('## Useful surface'), ux.indexOf('## Classic scrollbars')));
    expect(ux.indexOf('## Useful surface')).toBeGreaterThan(0);
    for (const clause of [
      'In every mode, at the **largest width**, measure the main figure of each panel against its container',
      'the chart, map, diagram or table the panel exists to show; with several, the largest',
      '**measure what is drawn, not the element.**',
      'map the `getBBox()` of its content to the screen with `getScreenCTM()`',
      'Clip the figure box to the container box',
      'a figure at 100 % of the width and 30 % of the height is not a figure at 30 % of the width and 100 % of the height',
      '**below 50 %** is a **major** finding',
      '`surface utile <largeur> — <panneau> : figure <w>×<h> px dans <W>×<H> px, <r> %`',
      'goes in `nonVerifie`, never ticked',
    ]) expect(s, clause).toContain(clause);
    // La revue maquette et la conformité la portent dans leur balayage.
    expect(plat(ux)).toContain('the useful surface at the largest width (section below)');
    expect(plat(ux)).toContain('reflow, and the useful surface at the largest width (section below)');
  });

  it('qa-reviewer : la surface utile est un défaut majeur, pas une ligne d’usage renvoyée ; une page vue à chaque largeur', () => {
    const qa = plat(agents['qa-reviewer']);
    expect(qa).toContain('useful surface, at the largest width: the main figure of a panel (chart, map, diagram, table) covers at least 50 %');
    expect(qa).toContain('Below 50 %, it is a *defect* ranked *major* (L1190)');
    expect(qa).toContain('a main figure below 50 % of its panel at the largest width), *minor* (noise)');
    expect(qa).toContain('A page counts as checked when every width was measured');
    expect(qa).toContain('`--largeur <width> --hauteur <height>` for each width of the section Widths');
  });

  it('docs : config.md documente ux.widths, skills.md et concepts.md citent les largeurs lues', () => {
    const conf = lire('docs/config.md');
    expect(conf).toMatch(/^## Review widths: `ux\.widths`$/m);
    expect(plat(conf)).toContain('Without the key, the widths are 390, 1440 and 1920 px');
    expect(lire('docs/skills.md')).toContain('(config.md#review-widths-uxwidths)');
    expect(plat(lire('docs/skills.md'))).toContain('**Useful surface (L1190):**');
    expect(lire('docs/concepts.md')).toContain('captured at the widths of `ux.widths` (default 390, 1440, 1920 px)');
  });
});

// Revue de L1190 (16-12) : chaque défaut a son scénario.
describe('L1190 revue : les défauts de la première passe', () => {
  const ux = lire('agents/ux-reviewer.md');
  const qa = lire('agents/qa-reviewer.md');
  const agents: [string, string][] = [['ux-reviewer', ux], ['qa-reviewer', qa]];

  it('majeur — qa-reviewer : le profil dans un tiroir fermé au chargement est ouvert avant la mesure, sinon « Not verified »', () => {
    const t = plat(qa);
    expect(t).toContain('Open the panel first: a drawer, a tab, an accordion or a « show » button closed at load is opened with its control');
    expect(t).toContain('A panel you cannot open, or that only a control that writes opens, goes under « Not verified » with its name');
    expect(t).toContain('a page read at rest shows no figure and checks nothing');
    // Ouvrir n'est plus seulement permis (« may be used ») : la mesure se fait panneau ouvert, par un contrôle qui ne change que la vue.
    expect(t).toContain('and the figure is measured open, in each state where the panel shows');
    expect(t).toContain('(one that only changes the view, as « states behind controls » below says)');
  });

  it.each(agents)('Codex — %s : la mesure ne dépend pas du défilement (boîtes entières, jamais rognées à la fenêtre)', (_, texte) => {
    const t = plat(texte);
    expect(t).not.toContain('Take its `getBoundingClientRect()`, clipped to the viewport');
    expect(t).toContain('Take both boxes whole with `getBoundingClientRect()`, never clipped to the viewport: the ratio does not change with the scroll position');
    expect(t).toContain('a 400 px panel with a 100 px title above a 300 px chart is 75 %, shown whole or half below the fold');
    expect(t).toContain('the nearest box that frames the figure (drawer, card, tab panel, dialog, layout region); without one, the main area of the page without header and side bar, counted from the top of the figure and at most the viewport height less the header');
    expect(t).toContain('For a `<canvas>` or an `<img>`, take the drawn extent on the capture when the drawing does not fill');
  });

  it.each(agents)('mineur — %s : une clé inconnue sous ux: (ux.width) est dite, avec les largeurs non revues', (_, texte) => {
    const t = plat(texte);
    expect(t).toContain('Another key under `ux:` (a typo such as `width`) is such a value too, even beside a valid `widths`');
    expect(t).toContain('`ux.width inconnu : 2560 non revue`');
  });

  it('mineur — ux-reviewer : une capture actuel-* absente à une largeur (1920) est prise par le relecteur, sinon dite en nonVerifie', () => {
    const t = plat(ux);
    expect(t).toContain('A capture `actuel-<état>-<largeur>.png` missing at one of these widths');
    expect(t).toContain('is taken by you from the running app when it answers, outside the repository; otherwise write the width in `nonVerifie`');
    expect(t).toContain('never a fault of the author of the mockup');
    // L'ancienne règle, impossible à tenir à 1920, ne charge plus l'auteur de la maquette.
    expect(t).not.toContain('when it is missing the author of the mockup says why under `nonVerifie`');
  });
});
