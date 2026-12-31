[← cadence](../README.md)

# `cadence ref`: reference documents (specs, norms, mock-ups)

A spec delivered as a PDF often keeps part of its information in images: screen mock-ups,
tables drawn as pictures, message templates, figures of a norm (WMO, ICAO…). `cadence ref`
turns such a document into files a session can read without losing the pictures. The whole
design is in
[`docs/etudes/superpowers/specs/2026-10-23-ref-documents-de-reference-design.md`](etudes/superpowers/specs/2026-10-23-ref-documents-de-reference-design.md)
(issue #14); this page describes what is delivered so far: **`cadence ref add`** (lot 1 of 10), **`cadence ref measure`** (lot 2 of 10) **`cadence ref check`** with the inventory schema (lot 3 of 10), **`cadence ref coverage`** (the coverage of the document by the lots of the plan), **`cadence ref eval`** (lot 4 of 10, with the synthetic corpus `cadence ref corpus`) **`cadence ref analyse`** (lot 5 of 10: the `reference-analyst` agent, one single reading) and **`cadence ref diff`** with the double reading (lot 6 of 10). **The series stops at lot 6**: the stopping point of the double reading (hypothesis H1) was not met, so lots 7 to 10 are dropped and the double reading stays an option, `--double` ([measurement and conclusion](mesures/ref-double-lecture-2026-10-25.md)).

## `cadence ref add <document.pdf> [--sections 3-5,9] [--slug name]`

Registers a PDF and builds, for it:

- **pages rendered at 200 dpi** (`pages/page-<n>.png`, `pdftoppm`);
- **positioned text** of every page (`pdftotext -bbox-layout`): each line with its box
  `x, y, l, h` in pixels of the rendered page (200 dpi);
- **embedded images** (`pdfimages`, `images/p<page>-<n>.png`) with their region in the same
  pixels (`pdftohtml -xml`);
- **the figure index**: one entry per caption at the start of a line (`Figure n`, `Fig. n`,
  `Table n`, `Tableau n`, `Planche n`). After a separator (`—`, `–`, `:`, `.`, `-`) the line is a
  caption whatever the case of the title (`Figure 1 — map of stations`); without one,
  `Figure 3 shows…`, `Figure 5, which…` and `Figure 5 (page 4) and…` cite the figure. One exception:
  a line made only of the number and one closed parenthesis (`Table IV.3 (in accordance with
  4.3.11)`, WMO-No. 49 vol. II) is a caption when no other line looks like the caption of that
  number; with another one, or open (`Table 11 (see Example…`), it cites. A separator
  followed by nothing (`figure 24.` ending a sentence) is not a caption either. A
  table-of-contents entry (dot leaders on its line or on the next one, or any line of a contents
  page: one where at least two lines, and more than half, have dot leaders or end with a possible
  page number) is neither a caption nor a citation, so a figure that only the contents list names
  comes out as « nothing cites it ». A trailing number alone never makes an entry:
  `Table 4.1. … presented in Chapter 4` among prose is a caption. When several lines look like the
  caption of one figure, those with a title are kept (`Figure 5 Jet speed` rather than a bare `Figure 5`), if any; among them
  the first on a page that holds an image wins, then the first with a separator, then the first. Each entry has its page, line, box, its images, and **the passages that cite it** (page,
  line, exact line; `nommee` when the text names the figure, `designee` for « as shown
  below » / « ci-dessous », attached to the nearest caption of the page). Plurals count one citation per figure
  (`Figures 2 and 3`, `Tables 4 to 6`, `Figs. 2.1 et 2.2`), and ranges are expanded figure by figure (`Figures 2–4` with an en dash glued to its bounds — a dash set off by spaces or an em dash, `Figures 2 and 3 — 10 stations`, `Figures 2 and 3—10 stations`, is prose and not a range —, `Figures 01–03` keeping the leading zeros of its bounds, `Figures 2, 4 to 6`, `Figures 1.1 to 1.3`, `Figures 1.B.1 to 1.B.3`, `Figures 3-1 to 3-3`, `Tables A1 to A3`; a range of which the bounds do not share their prefix, that decreases or that spans 50 numbers or more keeps its two bounds, and a bare second bound after a prefixed one (`Tables 4.8–10`, `A3–1`) is not a figure of its own; the figures in the middle of a range are cited when they have a caption, and are never an unresolved link when they have none, so `figures 11–20` leaves only `Figure 11` and `Figure 20` to resolve, and an explicit `Figure 15` further on the same line stays cited or unresolved on its own); a number keeps the letters of an annex numbering (`Figure 1.B.1`, `Table 12.B.3`). A figure preceded by the word `code` or `indicator` (`code figure 3`, `code figures 2 and 3`, `indicator figures 1 to 6, 8 and 9` — a value of a WMO code —, including when the word ends the previous line, or the last line of the previous page before its footer and the header of the next page, and the reference opens the next one) is not a citation and not an unresolved link; neither is an en-dash range (`figures 20–49`) in a sentence that already has a `code figure` (`code figure 17 shall have precedence over figures 20–49`). A header or footer is a line that, digits apart, opens or ends three pages or more. `code table` is not affected. Listed under **`unresolved`**
  (« lien non résolu »): a citation of a figure with no caption, a figure that nothing cites,
  and an image on a page that has no caption (`image sans légende`).

- **thumbnails of every page** (`thumbs/page-<n>.png`, 40 dpi) and the **pages without text**:
  a page with fewer than 20 characters of text is taken for scanned and reported
  (`pages sans texte : 30 (1-4, 6-31)`), so a scanned norm does not look indexed while its index
  is empty; the thumbnails tell which pages to render with `--sections`. (Both recipes come from
  the `norme-etude` skill of maritime-atlas: `refdoc.py index`.)

Without `--sections`, a document of 30 pages or fewer is rendered whole; a larger one only gets
its index (text and figures), no page is rendered. With `--sections`, the pages asked for are
rendered **plus the pages of the figures they name**, wherever they are in the document. Running
`add` again on the same document (same sha256) keeps the pages rendered before and adds the new
ones (pages and thumbnails already on disk are not rendered again); a slug taken by another document is refused (`--slug` picks another name).

A PDF that asks for a password, forbids copying, is damaged, is not a PDF or has no page is refused with the reason. Image
documents (PNG, JPG) are not read yet.

## `cadence ref measure <slug> <page> <zone> [--quoi couleurs|contraste|boites|texte] [--largeur 1440] [--json]`

Measures a zone of a **rendered** page of a document registered by `add` (a page `add` did not render
is refused with the command that renders it). The zone is `page` (the whole page), `x,y` (one
point) or `x,y,l,h` (a rectangle), in pixels of the rendered page (200 dpi: the unit of the boxes in
`document.json`). Every length in the answer is brought back to a **reference width** of 1440 px
(`--largeur`), the width of a screen, whatever the resolution of the page: the first line says the
factor. Without `--quoi`, the four measures; a point only has colours.

- **`couleurs`**: the exact colour of a point (`#c81e28`, `rgb(200, 30, 40)`); for a rectangle the
  mean (rounded) and the **dominant colours** with their share of the zone (grouped by 8 levels per
  channel, at most 5, none under 1 %).
- **`contraste`**: WCAG 2.2 contrast ratio between the zone's **background** (its dominant colour) and
  its **text**: every colour carried by at least 10 % of the non-background pixels is a text colour
  (an anti-aliased edge is spread over many shades and stays under that share), and the verdict is the
  one of the **least contrasted** text colour, never a mean of several (a red and a blue text do not
  make a purple that is not in the image). The one exception is a zone where no colour reaches that share (a gradient, text over a photo): the text is then the mean of the pixels furthest from the background, a colour that may not exist in the image, and the answer says so (`texte.moyenne: true` in JSON, a note on the `contraste` line). The three thresholds are read on the unrounded ratio: AA (4.5), AA large text and interface
  components (3), AAA (7). `#767676` on white gives 4.54, `#777777` 4.48. A zone of one colour has no
  contrast to measure.
- **`boites`**: the connected shapes that differ from the background (8 neighbours), the 20 largest first, and the
  bounding box of all the content; coordinates are those of the page, not of the zone. A pixel belongs to a shape from a distance of 24 (RGB, Euclidean) to the background, the threshold under which a zone is flat: a pale card (`#eeeeee` on white) is a shape.
  Shapes under 16 pixels are dust.
- **`texte`**: the words tesseract reads (English model, `--psm 6`) with their box and confidence, and the
  **estimated font size**: the median height of the words that have no descender and a letter as tall
  as a capital (`Hello`, `2026`, not `gap`) read with confidence ≥ 60, divided by 0.72 (the cap height
  of Helvetica / Arial in em). The size is the one of the reference width.

**Declared tolerance** (last line, and `tolerance` in `--json`): colours ±1/255 per channel (mean
rounded), boxes ±1 pixel of the page, i.e. ±⌈factor⌉ px at the reference width, font size ±5 % (the cap
height of a face is 0.70 to 0.73 em) plus one pixel of cap height, given with the measure
(`police : ≈ 28.2 px (±10 %, 4 mot(s) …)`). The image is read as it is: an alpha channel is composed over white.
Only 8-bit, non-interlaced PNG (what `pdftoppm` writes) is read; another kind is refused with the reason.

```
$ cadence ref measure norme 2 page --quoi contraste
norme p.2 · zone 0,0,1700,2200 px de la page · ramené à 1440 px (×0.85)
contraste : 4.54:1 (texte #767676 sur fond #ffffff) · AA ✓ · AA grand texte et composants ✓ · AAA ✗
tolérance : couleurs ±1/255 par canal, boîtes ±1 px, police ±5 % plus un pixel de hauteur de capitale
```

`--json` prints one object (`document`, `page`, `zone`, `echelle`, `tolerance`, then `couleurs`,
`contraste`, `boites`, `texte` as asked). Exit codes: 0 done, 2 refusal (tool, unknown document,
page absent or not rendered, invalid zone or option).

## `cadence ref check <inventaire.json | lecture.json>`

Validates an **inventory** (`genre: "inventaire"`) or a **reading** (`genre: "lecture"`): the JSON file in which the
reference analysis lists what the document shows. The model to copy is
[`templates/inventaire.json`](../templates/inventaire.json) (one element of each of the eleven types, slug `exemple`).
`check` validates the **form**, never the truth of a measure; it calls no system tool (it works with an empty `PATH`), does not read
`references.dir` and writes no file.

```
$ cadence ref check inventaire.json
✗ elements[3].libelle : champ du type texte manquant ou invalide
✗ elements[5].ecran : exemple#texte-1 ne désigne aucun élément de type ecran
2 écart(s)
$ cadence ref check templates/inventaire.json
inventaire valide : 11 éléments (ecran: 1, composant: 1, etat: 1, texte: 1, jeton: 1, table: 1, gabarit: 1, schema: 1, lien: 1, statut: 1, silence: 1)
```

Exit codes: **0** valid (summary on the standard output; « lecture valide » for a reading), **1** deviations (one
`✗ <path> : <reason>` line per deviation then `N écart(s)`, **on the standard output**), **2** wrong call (not exactly one
argument) or unreadable file (absent, a folder, empty, not JSON, UTF-8 BOM included): the reason goes to the error output. A
duplicated JSON key is not detected (the last one wins, as with `JSON.parse`). An unknown key, at the root or in an element, is ignored.

**Root**: `version` (1), `genre`, `document` `{ slug (kebab-case), sha256 (64 lowercase hex) }`, `elements` (non-empty array), and, in an
expected inventory, `pages` (the number of pages of the document, an integer ≥ 1; not checked here, read by `ref eval` for the tokens per page).

**Every element**: `type` (`ecran`, `composant`, `etat`, `texte`, `jeton`, `table`, `gabarit`, `schema`, `lien`, `statut`, `silence`);
`id` = `<slug of document>#<type>-<n>` (n ≥ 1, no leading zero; the slug is compared as it is, even invalid, and two elements never share an id);
`source` `{ page ≥ 1, zone { x, y, l, h } }` in pixels of the page rendered at 200 dpi (x, y ≥ 0, l, h ≥ 1; the zone is optional only for a `silence`);
`citations` (optional) `[{ page, ligne, extrait }]`; `confiance` (`mesure`, `lu`, `incertain`); `cause` (non-empty, **only** on an
`incertain` element); `ocr` (optional boolean; in a reading an `ocr: true` element is never `lu`).

| Type | Own keys |
|---|---|
| `ecran` | `largeur_reference` (integer > 0, 1440 in the model), `zones` (non-empty) `[{ nom, x, y, l, h, pct { x, y, l, h } }]`: pixels at that width, `pct` numbers from 0 to 100 |
| `composant` | `role` (from the list of roles below), `position { x, y }` (≥ 0), `taille { l, h }` (≥ 1), `contenu` (text, may be empty), `ecran` (id of an `ecran`) |
| `etat` | `nom` (non-empty, open list), `cible` (id of a `composant` or an `ecran`) |
| `texte` | `libelle` (non-empty, no leading or trailing blank), `role` (from the list of roles below) |
| `jeton` | `categorie` (`couleur`, `taille_police`, `espacement`, `rayon`, `opacite`), `valeur` (non-empty string or finite number), `point` (`{ x, y }` or a zone `{ x, y, l, h }`; required when `confiance` is `mesure`), `contraste` (optional) `{ texte, fond, ratio 1 to 21 }` |
| `table` | `colonnes` (non-empty array of texts), `lignes` (non-empty, each row has as many text cells as columns) |
| `gabarit` | `nom`, `champs` (non-empty, ordered) `[{ nom, obligatoire (boolean), format, min?, max? }]`, `min ≤ max` |
| `schema` | `noeuds` (non-empty) `[{ id, libelle }]` (unique ids), `flux` `[{ de, vers, libelle, direction }]` (`de`, `vers` = node ids; `direction` = `de_vers` or `bidirectionnel`) |
| `lien` | `figure`, `passage { page, ligne, extrait }`, `constat` (`confirme`, `precise`, `contredit`); `precise` adds `lecture_ambigue`, `interpretation`, `raison`; `contredit` adds `enonces` (exactly two texts) and carries no `interpretation` |
| `statut` | `libelle`, `couvre` (non-empty array of ids of any type, itself included) |
| `silence` | `question` (non-empty, ends with `?`) |

**Roles** (`role` of a `texte` and of a `composant`): a **closed list**, because the role takes part in the identity of a component and
in the verdict on a text in `ref eval`. A role outside the list is a deviation of the schema (`« label » n'est pas un rôle de la
liste : …`), never a reading error counted later. The list is in `ROLES` of `src/ref/check.ts` and in the `roles` key of
[`templates/inventaire.json`](../templates/inventaire.json) (one line of definition per role; a test keeps both identical):

| Role | Definition |
|---|---|
| `titre` | title of a document, a page or a section |
| `titre-panneau` | title of a panel or a window of an interface |
| `paragraphe` | sentence or block of running text |
| `legende` | text that names a figure, a table or a colour scale (« Figure 1 — … ») |
| `etiquette-figure` | word or value written inside a figure (arrow, axis, curve, threshold) |
| `exigence` | statement of one requirement in a list of requirements |
| `ligne` | line of a record or a form, with no other function |
| `message_erreur` | message that reports an error or a refusal to the user |
| `unite` | unit attached to a value (kt, hPa, m) |
| `info_bulle` | short text shown on hover or focus of an element |
| `bouton` | control one acts on (`composant`), or its label (`texte`) |
| `champ` | area where a value is typed (`composant`), or its label (`texte`) |
| `case_a_cocher` | two-state control, ticked or not, independent of the others |
| `selecteur` | control that picks one value in a closed list (drop-down, radio buttons) |
| `onglet` | entry of a bar that switches between views of the same level |
| `menu` | list of actions or destinations that opens from a control |
| `liste` | sequence of items of the same kind shown one under the other |
| `panneau` | interface area that groups controls (`composant`) |
| `carte` | map or chart display area (`composant`) |
| `icone` | pictogram with no text that stands for an action or an object |
| `badge` | pill or mark that qualifies an element (status, counter) |

References (`ecran`, `cible`, `couvre`, flux nodes) are resolved on the whole list of ids, wherever the element is. Every slug and id
deviation (R6/R9) is listed, none masks another; elsewhere a deviation can hide others (a non-object element only reports its
`type`, an invalid `confiance` skips the `cause` check, an invalid `elements` validates no element). The key names of `ecran` and the values of `direction` are a format shared with the later lots
(they are hypotheses of the sheet `docs/specs/ref-inventaire-schema/fiche.yaml`).

### Where the files go

Outside the repository: `references.dir` of `cadence.yaml` (relative to that file, absolute, or under `~`, which stands for `$HOME`; the key `references` also holds `run` for `cadence run`,
see [config](config.md#references-cadence-ref-and-cadence-run)), by default
`$XDG_DATA_HOME/cadence/references` (`~/.local/share/cadence/references`). A `references.dir`
inside a Git repository is refused: the documents may be private. One folder per document:

```
<references.dir>/<slug>/document.json   source, sha256, pages (lines, boxes), images, figures, unresolved
<references.dir>/<slug>/pages/          page-<n>.png, 200 dpi
<references.dir>/<slug>/images/         p<page>-<n>.png
<references.dir>/<slug>/thumbs/         page-<n>.png, 40 dpi, every page
```

### System tools

`cadence ref` calls poppler (`pdftoppm`, `pdftotext`, `pdfimages`, `pdfinfo`, `pdftohtml`),
ImageMagick (`magick`, or `convert` for version 6) and tesseract. They are looked up in the
`PATH` before the document is read; each one missing is named with its install command and the
command exits **2**, writing nothing and installing nothing:

```
ref : outil absent du PATH, à installer (rien n'est installé d'office) :
  magick ou convert : sudo apt install imagemagick
```

(`poppler-utils`, `imagemagick`, `tesseract-ocr`.) `add` does not call ImageMagick or tesseract, `measure` calls tesseract (and only for the text); both check all the tools at the first call, as the design asks.
ImageMagick is not called by either: `measure` decodes the rendered PNG pages itself. The rest of cadence depends on none of them.

A poppler tool that fails while `add` reads the document (`pdftotext`, `pdftoppm`, `pdfimages`, `pdftohtml`: non-zero exit, output too large, disk full)
is a refusal too, naming the tool, the document and the reason: `ref : pdftotext a échoué sur doc.pdf (disque plein)`. The folder of a new document is not left behind (an existing document keeps its `document.json`; `pdftohtml` is read before anything is written).

Exit codes: 0 done, 2 refusal (tool, file, option, slug, folder, tool failure).

## `cadence ref eval <attendu> <lecture> [--json]`

Scores a reading against the inventory that is known to be true (the evaluation of the design, §« Mesure »). `attendu` is an
inventory (`genre: "inventaire"`), `lecture` a reading or an inventory of the same document; both go through the checks of
`ref check` first. Two folders work too (a file against a folder, or the reverse, is refused with exit 2 and the accepted combinations: two files, or two folders): `attendu` holds `<cas>/attendu.json` (what `ref corpus` writes) and `lecture`
`<cas>/lecture.json`; a case without a reading counts as read with nothing (recall 0) and is named under `sans lecture`.

An element read is matched to an expected one **by type and identity**, never by id or zone (two independent readings number
their elements their own way; blanks inside a text do not count, and the case does not either, except for a `texte`, which is verbatim: `120 KT` is not `120 kt`): `texte` and `statut` by `libelle`, `composant` by
`role` and `contenu`, `etat` by `nom` and the identity of its target, `jeton` by `categorie` and `valeur` (a colour is compared as
written), `table` by `colonnes`, `gabarit` by `nom`, `schema` by the labels of its nodes, `lien` by `figure`, `silence` by
`question`, `ecran` (one per document). An expected element is matched once. The matched element is **juste** if it also says the
same thing: the `role` of a `texte`, the `lignes` of a `table`, the `champs` of a `gabarit` (name, mandatory, format, bounds, in
order), the `flux` of a `schema`, the `constat` of a `lien` (the interpretation of a `precise` is not compared), the elements
covered by a `statut`, the `largeur_reference` of an `ecran`.

- **rappel** = juste / expected, **précision** = juste / read, both by type and overall;
- **faux lu** = read elements marked `lu` or `mesure` (« sûrs ») that are not juste, over the sûrs: an invented element, a wrong
  cell, a `lien` that confirms what the figure contradicts. An `incertain` element is never a faux lu (it lowers the precision);
- **pièges**: an expected element carries `piege: "<name>"`; a piège is found when all its elements are juste (`✓ nom : 1/1`);
- **tokens par page**: the `usage: { tokens }` of the reading divided by the `pages` of the expected inventory (a root key of the
  expected file, see the model), for the cases that have both; without `usage`, « non mesurés » (`null` in `--json`), never a zero.
  A case whose expected inventory has **no `pages`** is left out of the figure, tokens and pages alike, and the output says so:
  `tokens par page : N cas sans `pages` exclus (names)` (`tokens.exclus` in `--json`).

The output is the totals, then one line per type present (in the order of the eleven types), then the pièges (`✓` all found, `✗`
some missing) and, last, the cases without a reading. This one is a reading of the corpus that confirms a link the figure makes
precise, misreads a table cell, an opacity and a state, drops one line of the scan and counts 4,200 tokens for the one case that
reports `usage`:

```
$ cadence ref eval tmp/corpus-ref lectures/
7 cas · 47 éléments attendus · 46 lus
rappel : 89.4 % (42/47) · précision : 91.3 % (42/46)
faux lu : 9.3 % (4/43 sûrs)
tokens par page : 4200 (4200 sur 1 pages)
par type :
  ecran      rappel 100 % (2/2) · précision 100 % (2/2) · faux lu 0/2
  composant  rappel 100 % (5/5) · précision 100 % (5/5) · faux lu 0/5
  etat       rappel 50 % (1/2) · précision 50 % (1/2) · faux lu 1/2
  texte      rappel 96.7 % (29/30) · précision 100 % (29/29) · faux lu 0/26
  jeton      rappel 50 % (1/2) · précision 50 % (1/2) · faux lu 1/2
  table      rappel 0 % (0/1) · précision 0 % (0/1) · faux lu 1/1
  gabarit    rappel 100 % (1/1) · précision 100 % (1/1) · faux lu 0/1
  lien       rappel 66.7 % (2/3) · précision 66.7 % (2/3) · faux lu 1/3
  statut     rappel 100 % (1/1) · précision 100 % (1/1) · faux lu 0/1
pièges :
  ✗ controle-translucide : 0/1
  ✓ figure-contredit-texte : 1/1
  ✓ gabarit-type-bufr : 1/1
  ✓ page-proposal : 1/1
  ✗ scan-bruite : 3/4
  ✗ table-en-image : 0/1
  ✗ texte-ambigu-leve-par-figure : 0/1
```

Reading it: the `etat` line is the recall of the states (the threshold of the design is 95 % of the components **and** states);
in `faux lu 1/2` the second number is the number of sûrs read of that type (an `incertain` one, like the OCR texts of the scan,
is not in it). A misread affirmation (the table cell, the confirmed link) is an element found but not juste; a misread part of the identity (the opacity, the name of a state) is a missing element and an invented one; both cost recall and add a faux lu, while a dropped element (the scan line) costs recall only. The `✗` pièges name what a reader must work on: here the confirmed link, the cell and the
opacity are exactly the traps of those cases.


A reading whose `document.slug` or `document.sha256` differs from the expected one is refused (never a measure over two versions
mixed). Exit codes: **0** done, **2** refusal (wrong call, file absent or unreadable, invalid reading, other document, folder with
no `attendu.json`). `--json` prints one object: `total`, `types`, `pieges`, `tokens`, `cas`.

## `cadence ref diff <lecture-a.json> <lecture-b.json> [--out inventaire.json] [--seuil 30]`

Reconciles **two readings of the same document** (design §3, step 3), by program, without any session. Both files must pass `ref check`, be of genre `lecture`, and carry the same `slug` **and** `sha256` (a reconciliation over two
versions of a document is refused, exit 2). Elements are paired **by type, page, identity and zone overlap**; the identity is what designates an element whatever its id, zone and confidence (the same notion as `ref eval`: the
text of a `texte`, role and content of a `composant`, figure of a `lien`…), since two independent readings number their ids their own way:

| Paired as | When | Result |
|---|---|---|
| **concordant** | same identity and same affirmation (the role of a text, the verdict of a link, the cells of a table…) | one element, `mesure` if either reading measured it, else `lu`; a doubt of one reading (`incertain`) stays a doubt, with its cause |
| **divergent** | same identity but another affirmation, or another identity on the same zone (overlap ≥ 50 %, same type and page: `120 KT` read `120 kt`) | one `incertain` element whose cause holds both versions: `lectures divergentes — libelle : A « 120 KT » ≠ B « 120 kt »`; neither is chosen |
| **seul** | carried by one reading only | `incertain` (`lu dans la lecture B seulement, troisième regard non fait`) until the third look rules on it (see `ref analyse`) |
| **silence** | a question, in either reading | gathered (one question once), never sent to a third look and not counted below: a silence is not a reading that someone else contradicts |

More than **30 %** of the paired-or-single elements unpaired (silences left out, `--seuil` changes it, in percent) means the two readings do not describe the same document: no reconciliation, the question goes to the lead (exit 1, nothing written).
The ids of the result are renumbered `<slug>#<type>-<n>` (reading A in its order, then what B alone carries), except that an element read again keeps the id it had in the inventory `--out` replaces (see `ref coverage`) and the references (`composant.ecran`, `etat.cible`, `statut.couvre`) follow; an element that referred to a discarded one is discarded with it, **except a paired element** (both readings carry it): it holds while one of its two versions points to a kept element, and is then `incertain` with the cause when only one version does; it is discarded only when both versions point to discarded elements (see `ref analyse`, « Reconciliation »).

```
$ cadence ref diff a.json b.json --out inventaire.json
concordants : 31 · divergents : 2 · seuls : 3 (A : 1, B : 2) · silences : 9
non appariés : 8.3 % (seuil 30 %)
divergent : texte p.2 : libelle : A « 120 KT » ≠ B « 120 kt »
seul (B) : composant p.1 : bouton|Layers
```

`--out` writes the reconciled inventory (genre `inventaire`, valid for `ref check`). Exit codes: **0** reconciled, **1** too many unpaired elements, **2** refusal (wrong call, unreadable or invalid file, not a reading, two documents, bad `--seuil`).

## `cadence ref analyse <document.pdf> [--sections 3-5,9] [--slug name] [--model sonnet|opus|haiku] [--model-b sonnet|opus|haiku] [--seuil 30] [--double]`

The chain: `add`, then **one reading** (one session of the [`reference-analyst`](../agents/reference-analyst.md) agent, `lectures/a.json`), checked by the program. `--double` adds the **double reading** of the design (§3): two independent readings, `ref diff` by program,
a **third look** at what only one reading carries, and the reconciled inventory.

**The double reading is an option, not the default, because its measurement did not show a gain.** On the synthetic corpus (7 cases, one draw per case) it gives the same recall as the single reading (83 %), a **higher** rate of false « read » (50.7 % against 37.7 % for reading A alone), the same
three misses and **2.8 times the tokens** (63 250 per page against 22 375), with errors that are correlated between the two readings (hypothesis H1 not met). The design is explicit: a version that raises the rate of false « read » or lowers the recall of the `precise` links does not ship as the default.
`--model-b` and `--seuil` are accepted with `--double` only (exit 2 otherwise). The figures and their limits: [`docs/mesures/ref-double-lecture-2026-10-25.md`](mesures/ref-double-lecture-2026-10-25.md) (« Lecture des chiffres », conclusion at the end).

**Single reading (default).** One fresh session of `reference-analyst`, on `--model` (default `sonnet`), writes `lectures/a.json`; the program reads the file itself (below). The `lectures/b.json` and `inventaire.json` of an earlier `--double` pass are removed first: they would not match the new `a.json`.

**Two readings (`--double`).** Two fresh sessions of the [`reference-analyst`](../agents/reference-analyst.md) agent (`claude -p`, effort `high` and permission mode `auto`, the defaults the former `orchestrate:` key gave it, a working directory that is the
document folder) run together: reading **A** on `--model` (default `sonnet`), reading **B** on `--model-b` (default `opus`: another model decorrelates the errors, hypothesis H1). Each agent looks at every rendered page whole,
then every zone at full resolution, measures with `cadence ref measure`, copies every text verbatim, links every figure to the passages that cite it (`confirme`, `precise`, `contredit`), writes what the document does not show as a `silence`,
marks `incertain` (with its cause) what it cannot read for sure, and writes **`<references.dir>/<slug>/lectures/a.json`** (resp. `b.json`): a reading (`genre: "lecture"`) in the format of
[`templates/inventaire.json`](../templates/inventaire.json), validated by `cadence ref check` before it hands back. The two briefs are the same text, the file to write apart; neither names the other reading, an expected inventory or a corpus,
and the agent is told never to open another file of `lectures/`. The sessions need `claude` on the `PATH` (or `CADENCE_CLAUDE_BIN`) and the system tools of `ref add`.

**The program does not trust the reports.** For each reading it reads the file itself: it must exist (the ones of an earlier run, `a.json`, `b.json` and `inventaire.json`, are removed before the sessions start), pass `ref check`, be a `lecture`
and carry the `slug` and `sha256` of the document that was read, never another (a reading of two versions mixed is refused). It then writes **`usage`** into each reading, `{ tokens, modele, session }`, `tokens` being the input, cache-write
and output tokens of the session (the count the budget of the former waves used; cache reads are left out), which the agent never writes.

**Reconciliation.** [`ref diff`](#cadence-ref-diff-lecture-ajson-lecture-bjson---out-inventairejson---seuil-30) pairs the two readings. More than 30 % of unpaired elements (`--seuil`, in percent): no reconciliation, exit 1, the question to the lead
(the two readings stay in `lectures/`, `cadence ref diff` compares them again). Otherwise:

- **concordant** elements become one `lu` (or `mesure`) element; **divergent** ones are `incertain` with both versions in the cause, **never chosen**;
- the elements **only one reading carries** go to the **third look**: one session of the [`reference-verifier`](../agents/reference-verifier.md) agent (read-only: `Read` and `Bash` to measure; same model as reading A; no `CLAUDE.md` in its context, L1010: it judges the crop, not the project rules) that sees **only those elements**, each with the
  rendered page and a **crop** of its zone (`crops/regard-<n>.png`, the zone and 24 px around it; no crop when the page is not rendered, the brief then says so), and answers `confirme` or `ecarte` with a reason. **Confirmed**: the element keeps its confidence
  (`mesure` stays `mesure`, `lu` stays `lu`, a doubt stays a doubt); **discarded**: it disappears, with what only held through it (a state of a discarded component, a badge that covers nothing any more). A paired element (both readings carry it) holds as long as **one** of its two versions points to kept elements: when only one version pointed to a discarded element (a reading that cut a second screen wrongly and attached its components to it), the element stays, attached as the other version has it, and is `incertain` with the cause (`rattachement : la lecture A le rattachait à un élément écarté…`); it disappears only when both versions point to discarded elements. A verdict without a reason, an unknown verdict or a number that is not
  in the list counts as **no answer**: the element stays `incertain` (`troisième regard sans réponse`), never a `lu` by default. No element carried by one reading only: no third look, no session;
- the **silences** of both readings are gathered, once per question, and never sent to a third look.

The result is **`<references.dir>/<slug>/inventaire.json`**: `genre: "inventaire"`, valid for `ref check`, ids renumbered (an element already in the previous `inventaire.json` keeps its id), `usage` = `{ tokens, lectures: { a, b, regard } }` (the total of the three sessions and each one's tokens and model, what `ref eval` reads for the tokens per page)
and `reconciliation` = the counts, the unpaired ratio and, for each element the third look ruled on, `{ lecture, id (in its reading), verdict, raison }`.

A session cut by a signal with nothing written is started again once in a fresh session (like a review); cut twice, it is a failure (exit 2). Without `--double` the single reading is written to `lectures/a.json` and checked as above; `--model-b` and `--seuil` are refused then (exit 2).

**Declared ceiling: 20 pages per reading** (`LECTURE_PAGES_MAX`, design §5 « Taille »). With `--sections`, the pages read are those of `--sections` plus the pages of the figures they cite: the pages an
earlier `add` of the same document rendered stay on disk but are **not** read, so choosing fewer pages with `--sections` works under the same slug. Without `--sections`, every rendered page is read (the whole document when it
has 30 pages or fewer, else the pages an earlier `add` rendered). More than 20 pages to read is refused before any session (exit 2, the count and the command `cadence ref analyse <document> --slug <slug> --sections 3-12`), and so is a large document with no
`--sections` and no page rendered. Splitting into several pairs of readings is not done here.

A session cut by a signal and started again is counted in full: its tokens (read back from its Claude Code journal, as the waves did until 3.0.0) are added to those of the fresh one, and the half-written reading of the cut session is removed before the fresh one starts.

```
$ cadence ref analyse norme.pdf --sections 4-9 --double
norme : norme.pdf
pages : 120
rendues : 8 (4, 5, 6, 7, 8, 9, 33, 34)
…
norme : double lecture (A sonnet, B opus) — 8 pages lues (plafond d'une lecture : 20)
lectures : ~/.local/share/cadence/references/norme/lectures/a.json, ~/.local/share/cadence/references/norme/lectures/b.json
réconciliation : concordants 31 · divergents 2 · seuls 3 · silences 9 — non appariés 8.3 % (seuil 30 %)
troisième regard (sonnet) : 2 confirmés, 1 écarté, 0 sans réponse
inventaire : ~/.local/share/cadence/references/norme/inventaire.json
éléments : 44 (mesure : 6, lu : 27, incertain : 11)
tokens : 520000 (65000 par page, 8 pages lues) — A : 190000, B : 250000, troisième regard : 80000
question : Que veut dire « Figure 1 » ?
```

The last lines are one `question :` per distinct question of the agents (a `contredit`, an `incertain`). Exit codes: **0** done, **1** a refused reading (no file, `ref check` deviations, wrong genre, wrong document: one
`✗ lecture A : <reason>` line per deviation then `N écart(s)` on the standard output, the file is left as written, no `usage` is added) or too many unpaired elements, or the third look discarding every element (all of them were carried by one reading only: nothing is left to write, no inventory, the readings stay, a question to the lead), **2** refusal (unknown `--model` or `--model-b`, no page or more than 20 to read, tool or file as for `add`, a session that
failed: `la session de lecture a échoué : <cause>`), **3** quota reached (message on the error output, no inventory; the readings already written stay; run it again later). The tokens per page of the output divide by the pages **read**; `ref eval` divides by the `pages` of the expected inventory,
the same number for a corpus case read whole. Without `--double` the output is the one of lot 5: `<slug> : lecture unique (<model>) — …`, `lecture : <file>`, `éléments : …`, `tokens : …`.

### Reference measure on the corpus

`docs/mesures/ref-lecture-unique-2026-10-24.md` states what the single reading is measured on and with which commands (recall, false « read », tokens per page against the corpus of `ref corpus`, the declared ceiling), and what was measured.
The double reading is measured the same way, `ref eval` on `inventaire.json` instead of `lectures/a.json`, and compared with that baseline: `docs/mesures/ref-double-lecture-2026-10-25.md` (hypothesis H1, the stopping point of lot 6: not met, which is why `--double` is an option).

## `cadence ref coverage <inventaire.json>`

Answers one question without a model: **what of the reference document is covered by a lot?** (L367, GitHub issue #19). It takes the
inventory of `ref analyse --double` / `ref diff --out`, or the reading `lectures/a.json` that `ref analyse` writes by default (a reading carries
the same elements and ids). Each element has an **id** `<slug>#<type>-<n>`, and the id **stays the element's address from one reading of the
document to the next**: `ref diff --out` reads the inventory it replaces, and every `ref analyse` (single reading or `--double`) reads what it replaces
(the `inventaire.json` of the document, else its `lectures/a.json`); they give an element read again (same type, same page, same identity, the zone that overlaps most)
its old id, the references (`ecran`, `cible`, `couvre`) following; a new element takes a number above the highest of its type, a number of a vanished
element is never reused, so a lot that quotes `doc#texte-3` keeps pointing at the same element when one is inserted before it. The written `exclusions`
come along. (`ref diff` on two readings that were never reconciled before, or a `ref analyse` of a document with no valid previous file, numbers by order.) `ref check` refuses two elements with the same id, and
`source` says the page and zone of the element. A lot **covers** an element by quoting its id in its title, its goal (`goal:`) or a note
the lead wrote on it; the sub-tasks' notes and the notes the program writes itself (title replaced, minors of a review, hypotheses, put back on hold) do not count.

```
$ cadence ref coverage inventaire.json
✗ exemple#texte-3 (texte p.1 zone 120,600,240,64 « Valider ») : aucun lot, aucune exclusion écrite
✗ exemple#composant-1 (composant p.2 zone 80,40,300,60 « Layers ») : lot non fait (L12 doing)
✗ exemple#texte-5 (texte p.1 zone 10,10,90,20 « Aide ») : justifié non pris par la fiche de L12 : service absent, sans exclusion écrite
3 élément(s) sans lot fait ni exclusion écrite sur 11
$ echo $?
1
```

An element is **covered** when a lot **done** quotes its id and its sheet does not justify it as not taken, or when the file carries a **written exclusion** with its reason:

```json
"exclusions": [{ "id": "exemple#texte-7", "raison": "décor du document, pas du produit" }]
```

A line `<id> : <reason>` in `sujet.perimetre.hors_perimetre` of the sheet of a lot (`docs/specs/<sujet>/fiche.yaml`, `sujet.lot`) is how a sheet justifies an element it
does not take (until 3.0.0 the spec-writer of a wave wrote it): that lot does not cover it, it stays a gap until the lead writes its exclusion or another done lot quotes it. (A justification written
only in the report, or in a sheet with no back part, is not read: the lead removes the id from the lot or writes the exclusion.)

`exclusions` is a key of the root of the file (`ref check` ignores it, as it ignores any unknown key). An exclusion without a
reason, or of an id that is not in the file, excludes nothing and is listed (`✗ exclusions[0].raison : …`). A lot `dropped` covers
nothing, a lot `todo` or `doing` is named in the line of the element but does not cover it. **The exclusions are written in a file that `ref analyse`
replaces** (`references.dir` is outside the repository): before it removes or rewrites `inventaire.json`, `lectures/a.json` or `lectures/b.json`, `ref analyse` copies the
`exclusions` they carry into `exclusions-<date>.json` next to them and says so (`attention : …`); `ref analyse --double` and `ref diff --out` carry those of the inventory they replace into the new one (an id that no
longer exists is then listed by this command).

Exit codes: **0** every element is covered (`couverture complète : N éléments (n par un lot fait, k exclus avec leur raison)`), **1** at
least one is not (the `✗` lines, then the count, **on the standard output**), **2** wrong call, unreadable file, a file that does not pass `ref check` or no plan. It launches no model and no system tool, reads the plan like `raf` does (`cadence.yaml` `plan:`) and the sheets under `porte.spec.dir`, and writes nothing.

### Closing a mockup lot: one build lot per element (L1251)

A **mockup lot** is a lot that says so in the plan: `maquette: true`, written by `raf add "…" --maquette` or, on an existing lot, by
`raf maquette <id> on` (`off` removes it; refused on a sub-task; `raf show` prints `maquette : true`, `raf list` marks the lot
`[maquette]`, `raf list --json` carries `"maquette": true`). Nothing is guessed: `screen: page`, `spec: true` or a sheet that draws a
mockup (`ecran.maquette`) do **not** make a mockup lot, and such a lot closes as before. A `maquette:` written by hand that is neither
`true` nor `false` (`yes`, `"true"`) declares nothing and is reported by `raf check` (`maquette : true ou false attendu`).

`raf done` of a mockup lot is refused while a document it quotes has an element **without a build lot nor a written exclusion** (GitHub
issue #96: a mockup of 5 changes closed with 2 built, the gap seen a day and a half later). The lot names its document in its title, its
goal or a note of the lead, in one of two ways:

- by quoting one of its ids (`raf add "Maquette de exemple#ecran-1" --maquette`): the inventory is `inventaire.json` of that
  document in `references.dir`, else `lectures/a.json`;
- by the path of its inventory (`raf add "Maquette selon docs/exemple/inventaire.json" --maquette`), relative to the repository (else to
  `references.dir`), absolute or under `~/`. Only a file named `inventaire.json` (refused when it is missing or unreadable) or a JSON file
  whose `genre` field says `inventaire` or `lecture` is judged; any other `.json` the lot quotes (`package.json`, a file that does not exist) is
  not an inventory. A path with a space is written as inline code (`` `my docs/inventaire.json` ``); `file://` is a path;
  any other URL is not read (refused when it names an `inventaire.json`). A file named both ways is judged once; when the path names
  another file than the inventory of `references.dir` its ids point to, both are judged.

The changes a mockup shows are the elements of that inventory: written by `cadence ref analyse`, or by hand in the same form
(`templates/inventaire.json`, checked by `cadence ref check`). **A mockup lot that names no inventory is refused too**, never closed in
silence, and the line says what to give:

```
$ raf done L12
raf: L12 : lot de maquette (maquette: true), 1 ligne(s) à corriger avant de pouvoir le juger — le lot n'est pas clos :
  ✗ L12 ne désigne aucun inventaire — citer dans son titre, son objectif ou une note un id d'élément (<slug>#<type>-<n>) ou le chemin de l'inventaire : raf note L12 "inventaire : <chemin>/inventaire.json" ; si L12 n'est pas une maquette : raf maquette L12 off
  → corriger, puis relancer raf done (--force pour passer outre)
```

Unlike `ref coverage`, the build lot does not have to be done: any **other** lot not `dropped` that quotes the id counts (a `todo` lot
does: the element is planned), unless its sheet justifies the element as not taken. **A mockup lot never builds**: the lot being closed
does not count for itself (the ids it quotes only name its document, so a note « lots to create for … » covers nothing, and the screen it
quotes needs its build lot or its exclusion like any other element), and **another lot that is itself `maquette: true` does not count
either** — two mockup lots that quote the same ids are both refused (`aucun lot de construction (cité par L12, L13 seuls, des lots de
maquette)`). A build lot declared a mockup by mistake is told the way out: `→ si L14 construit lui-même <ids>, ce n'est pas une
maquette : raf maquette L14 off, puis raf done L14`.
A document quoted with no inventory, an unreadable or invalid file, and a refused exclusion are refused too: a mockup that cannot be judged is not
closed. The first line counts them apart from the gaps (`1 ligne(s) à corriger avant de pouvoir le juger`), and the remedy then is to fix the line, not to add a lot.

```
$ raf done L12
raf: L12 : lot de maquette (maquette: true), 3 écart(s) sans lot de construction ni exclusion écrite — le lot n'est pas clos :
  ✗ exemple#composant-3 (composant p.1 zone 30,20,100,40 « Filtrer ») : aucun lot, aucune exclusion écrite
  ✗ exemple#ecran-1 (ecran p.1 zone 0,0,1700,2200) : aucun lot de construction (cité par L12 seul, la maquette), aucune exclusion écrite
  …
  → un lot de construction par élément, qui n'est pas lui-même une maquette, qui cite son id (raf add "… <id>"), ou l'exclusion avec sa raison (exclusions: [{ id, raison }]) dans …/inventaire.json, puis relancer raf done (--force pour passer outre)
```

The check runs before the plan is written and reads the plan and the inventory again at each `raf done`; a lot dropped by another session in
between makes the save refuse (the plan changed), never a mockup closed on a stale plan. `--force` only warns, and the warning says the lot
is closed (`— clos quand même (--force) :`). The only refusal is at `raf done` (`raf review` does not refuse; `raf done` of a sub-task of
a mockup lot is not judged, the lot is; a plan held by another tool, read-only, is never refused). The engine closes a lot through
`raf done`, so it inherits the refusal: the lot is not integrated and the lead gets `SUITE <projet>:<lot> au lead : raf done refusé
(raf: L12 : lot de maquette (maquette: true), 3 écart(s) … — le lot n'est pas clos)`. An id glued to a letter, a digit or `_`
(`Exemple#texte-1`, `exemple#texte-1a`) quotes nothing, for this check and for `ref coverage`.

**After the close**, `raf drop` of a build lot, `raf title` that removes an id from its title (`L14 ne cite plus …`), or `raf maquette
<id> on` that turns a build lot into a mockup lot (`L14 déclaré maquette`), warns on stderr
(exit 0, the change is written) for each closed mockup lot one of whose elements is left with no build lot nor exclusion — or whose
inventory can no longer be read (`la maquette close L12 ne peut plus être jugée`): `avertissement : L14 abandonné : exemple#composant-3 n'a plus de lot de construction ni d'exclusion
écrite, et sa maquette L12 est close — raf add "… exemple#composant-3" …`. A mockup lot still open says nothing at the drop: its `raf done` will judge.
`cadence lead tour` says it again at each tour, in the drift of the project, as long as it lasts: `⚠ maquette close L12 : 1 élément(s)
sans lot de construction ni exclusion écrite (exemple#composant-3)` (or `… ne peut plus être jugée — …`), a forced close included.

### Planning the coverage: the `reference-planner` agent

The lead runs `cadence ref coverage` to see the gaps, then has the [`reference-planner`](../agents/reference-planner.md) agent read the inventory
and the plan. It **only proposes**: lots that cite the ids they cover, each **feasible** or **blocked** (`bloque_par` names the missing datum or
service, never « missing information »), what each depends on, the elements it would exclude and the silences that are questions for a human. It creates
no lot and writes no file; the lead creates the lots (`raf add "… exemple#texte-3 …"`) and writes the exclusions. Run
`cadence ref coverage` again until it exits 0.

### Briefs of a wave (until 3.0.0)

Until 3.0.0, when the title, the goal or a note of a lot quoted ids of an inventory, `cadence orchestrate` put them in two briefs: the
**spec-writer** took each into its sheet and justified each element it did not take, and the **ux-reviewer** checked each of them on the
finished screen. Those briefs left with the waves (L856): the lead now quotes the ids in the request of the `cadence run` and in the review brief.

## `cadence ref corpus <dossier> [--sans-rendu]`

Writes the **synthetic corpus with a known truth** that `ref eval` scores against (design §« Évaluation »): seven small documents,
one per trap taken from a real defect, each with the inventory that is true of what is drawn.

| Case (= trap) | What it draws | Expected `piege` element |
|---|---|---|
| `texte-ambigu-leve-par-figure` | « written beside the arrow » (head or tail?), the figure puts `120 KT` over the tail | `lien` `precise` |
| `figure-contredit-texte` | text says 80 kt, the figure draws the threshold at 100 kt | `lien` `contredit` |
| `table-en-image` | a code table rasterised at render time: its cells are not in the PDF text layer | `table` |
| `gabarit-type-bufr` | BUFR section 1: ordered fields, mandatory or optional, format, bounds | `gabarit` |
| `controle-translucide` | a white button at 25 % opacity on a striped gradient, next to an opaque one | `jeton` `opacite` |
| `page-proposal` | page 1 requirements, page 2 a panel mock-up carrying a « Proposal » badge; two rows of the panel are drawn selected and greyed (`etat` `selectionne`, `desactive`), and the caption confirms the requirement (`lien` `confirme`) | `statut` |
| `scan-bruite` | a station sheet rasterised, grainy and blurred: the PDF has no text layer, expected texts are `ocr` | `texte` (`ocr`) |

Each case folder holds `document.html` (one 8.5×11 in `section.page` per page, deterministic), `attendu.json` (an inventory that
passes `ref check`, slug `corpus-<case>`, `sha256` of the `document.pdf` once rendered (of the HTML with `--sans-rendu`, which writes no PDF), `pages`, zones in pixels at 200 dpi, `piege` on the trap elements), and,
unless `--sans-rendu`, `document.pdf` and `page-<n>.png` (1700×2200, 200 dpi) written by **Playwright** (Chromium). Texts of a table,
a template or a schema belong to it and are not listed as `texte`; labels of a figure are.

**One convention for the labels** (what a faithful reading must find, so that `ref eval` does not count it as a faux lu): every
visible text outside a table or a template is an expected `texte`, with its role, **including the label of a component**: the
button `Layers` is a `composant` (`bouton`, `contenu: "Layers"`) **and** a `texte` (`bouton`, `libelle: "Layers"`), the rows `Wind`
and `Waves` of the panel are `case_a_cocher` components and `case_a_cocher` texts, the `Proposal` badge is a `statut` and a `badge`
`texte`. The tests check it both ways: every label of the expected inventory is drawn, and every drawn text (the HTML, and the
words of `pdftotext` once rendered) has an expected `texte`. Playwright is not a dependency of cadence:
install it (`npm i -D playwright`, `npx playwright install chromium`) or point `CADENCE_PLAYWRIGHT` to the folder of the package;
without it, or when Chromium does not launch (`npx playwright install chromium` missing), the command exits **2** and writes nothing (`--sans-rendu` still writes HTML and expected files). An existing folder is
refused (exit 2). The corpus is written where you say, not in `evals/`, which `claude plugin eval` reads as case folders.

The tests of the real render (PDF and PNG sizes, page counts, hash, zones of the texts against `pdftotext -bbox`) run only when
`CADENCE_PLAYWRIGHT` points to the package; `.github/workflows/tests.yml` installs Playwright and Chromium and sets it. Locally:
`CADENCE_PLAYWRIGHT=<folder of the playwright package> npx vitest run test/ref-corpus.test.ts`.

The PDF changes at every render, so the expected `sha256` is the one of the PDF just written: register it with the slug of the
expected file (`cadence ref add tmp/corpus-ref/<case>/document.pdf --slug corpus-<case>`), or `ref eval` refuses the reading.

```
$ cadence ref corpus tmp/corpus-ref
$ cadence ref eval tmp/corpus-ref lectures/     # lectures/<case>/lecture.json
```
