// L1314 (suite de la revue de L1252, .cadence/revues/cadence-L1252.md, « à suivre ») : le texte d'une région changée après un clic, le nom d'un
// dialogue ou d'un contrôle étaient pris par innerText et value, et pouvaient recopier une saisie dans le rapport. La page de base est celle du
// projet, test/fixtures/sondes/dialogues.html ; les champs et le témoin CLE_DE_TEST sont ceux de la preuve de la revue (second avis, défaut 2).
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAUTS, formater, lancerNavigateur, sonder, type Rapport } from '../scripts/sondes-interaction.mjs';
import { tempDir } from './helpers.js';
import { sousTempDir } from './sondes-tmp-l778.js';

const TEMOIN = 'CLE_DE_TEST';
const OPTIONS = { ...DEFAUTS, charge: 100, repos: 100, attente: 200 };
const { rendu: lance } = await sousTempDir(() => lancerNavigateur(process.env, process.cwd()));
afterAll(async () => { await lance?.fermer(); });

type Parcours = Parameters<typeof sonder>[3];
/** Sonde une page écrite dans un dossier temporaire ; `parcours` : les sélecteurs à cliquer. */
async function sonderHtml(html: string, clics: string[] = []): Promise<Rapport> {
  const f = join(tempDir(), 'page.html');
  writeFileSync(f, html);
  const parcours = clics.map((sel) => ({ nom: 'champ', etapes: [{ type: 'cliquer', sel, n: 1 }] })) as unknown as Parcours;
  return sonder(lance!.navigateur, pathToFileURL(f).href, OPTIONS, parcours);
}
/** Tout ce que la sonde rend : le JSON et le texte. */
const tout = (r: Rapport) => `${JSON.stringify(r)}\n${formater(r)}`;

const FIXTURE = readFileSync(join(import.meta.dirname, 'fixtures', 'sondes', 'dialogues.html'), 'utf8');
/** La page du projet, `contenu` ajouté dans son « Dialogue mauvais » et `avant` en tête de page. */
function dialogue(contenu: string, avant = '') {
  const html = FIXTURE.replace('<p>Dialogue mauvais</p>', `<p>Dialogue mauvais</p>${contenu}`).replace('<body>', `<body>${avant}`);
  expect(html).not.toBe(FIXTURE);
  return html;
}
const nomDuMauvais = (r: Rapport) => r.controles.find((c) => c.nom === 'Détails mauvais')?.mesure.dialogue?.nom;

/** Un bouton de barre qui joue `script` au clic ; `#zone` reçoit ce qui change. */
const page = (corps: string, script: string) => `<!doctype html><meta charset="utf-8"><body><nav><button id="agir">Agir</button></nav>${corps}<div id="zone"></div>
<script>document.getElementById('agir').addEventListener('click', () => { const zone = document.getElementById('zone'); ${script} });</script>`;
const region = (r: Rapport) => r.controles[0].mesure.regions?.proche;
const ajoute = (html: string) => `const d = document.createElement('section'); d.innerHTML = ${JSON.stringify(html)}; zone.append(d);`;

const CHAMPS: Array<[string, string]> = [
  ['textarea', `<textarea>${TEMOIN}</textarea>`],
  ['contenteditable', `<div contenteditable>${TEMOIN}</div>`],
  ['select', `<select><option>Autre</option><option selected>${TEMOIN}</option></select>`],
  ['role=combobox', `<div role="combobox">${TEMOIN}</div>`],
];

// Toujours joué : un fichier entièrement sauté ne s'inscrit pas au journal L1003 et refuse la publication (31-12, trois fois : HOME vide, sans Chromium).
it('L1314 — la page de base reçoit le contenu du cas, sans navigateur', () => {
  expect(dialogue('<p>cas</p>')).toContain('<p>Dialogue mauvais</p><p>cas</p>');
});

describe.skipIf(!lance)('L1314 — une saisie n\'entre pas dans le rapport d\'un clic (navigateur réel)', () => {
  it.each(CHAMPS)('nom d\'un dialogue qui contient un champ rempli : %s', async (_cas, champ) => {
    const r = await sonderHtml(dialogue(champ));
    expect(nomDuMauvais(r)).toBe('Dialogue mauvais Fermer');
    expect(tout(r)).not.toContain(TEMOIN);
  }, 60000);

  it.each(CHAMPS)('texte d\'une région changée qui contient un champ rempli : %s', async (_cas, champ) => {
    const r = await sonderHtml(page('', ajoute(`<p>Note neuve</p>${champ}`)));
    expect(region(r)).toMatchObject({ region: 'section', texte: 'Note neuve' });
    expect(tout(r)).not.toContain(TEMOIN);
  }, 60000);

  it('un dialogue qui répète le champ rempli de la page est désigné par son sélecteur', async () => {
    const r = await sonderHtml(dialogue(`<p>Envoi à ${TEMOIN}</p>`, `<input value="${TEMOIN}">`));
    expect(nomDuMauvais(r)).toBe('div#d-mauvais');
    expect(tout(r)).not.toContain(TEMOIN);
  }, 60000);

  it('une région qui répète un champ que le clic vide, ou remplit, perd son texte et garde son sélecteur', async () => {
    const champ = (v: string) => `<input id="champ" value="${v}">`;
    const vide = await sonderHtml(page(champ(TEMOIN), `${ajoute(`Ajouté : ${TEMOIN}`)} document.getElementById('champ').value = '';`));
    const rempli = await sonderHtml(page(champ(''), `${ajoute(`Ajouté : ${TEMOIN}`)} document.getElementById('champ').value = '${TEMOIN}';`));
    for (const r of [vide, rempli]) {
      expect(region(r)).toMatchObject({ region: 'section', texte: '' });
      expect(tout(r)).not.toContain(TEMOIN);
    }
  }, 60000);

  it('sans saisie, le texte de la région et le nom du dialogue restent dits, même à côté d\'un champ rempli', async () => {
    const r = await sonderHtml(page(`<input value="${TEMOIN}">`, ajoute('Couche ajoutée')));
    expect(region(r)).toMatchObject({ region: 'section', texte: 'Couche ajoutée' });
    expect(nomDuMauvais(await sonderHtml(dialogue('', `<input value="${TEMOIN}">`)))).toBe('Dialogue mauvais Fermer');
  }, 60000);

  it('une valeur technique (option, champ caché) ne fait pas taire un texte ordinaire ; l\'option choisie, si', async () => {
    const technique = '<input type="hidden" value="note"><select><option value="all">Toutes</option></select>';
    const r = await sonderHtml(page(technique, ajoute('Notifications allowed')));
    expect(region(r)).toMatchObject({ region: 'section', texte: 'Notifications allowed' });
    expect(nomDuMauvais(await sonderHtml(dialogue('<p>Une note</p>', technique)))).toBe('Dialogue mauvais Une note Fermer');
    const choisie = await sonderHtml(page(`<select><option value="1">${TEMOIN}</option></select>`, ajoute(`Choix : ${TEMOIN}`)));
    expect(region(choisie)).toMatchObject({ region: 'section', texte: '' });
    expect(tout(choisie)).not.toContain(TEMOIN);
  }, 60000);

  it('deux boutons que seule leur valeur distingue, recréés par le clic : le bon est suivi', async () => {
    const boutons = '<button value="un" style="width:20px;height:20px"></button><button value="deux" style="width:20px;height:20px"></button>';
    const r = await sonderHtml(`<!doctype html><meta charset="utf-8"><body><nav id="n">${boutons}</nav><script>
const n = document.getElementById('n'); n.addEventListener('click', () => { n.innerHTML = n.innerHTML; });</script>`);
    expect(r.controles[0].mesure.nonMesure).toBeUndefined();
    expect(r.controles[0].mesure).toMatchObject({ remplace: true, sautMax: 0 });
  }, 60000);

  it.each([
    ['mot de passe', `<input id="c" type="password" value="${TEMOIN}" placeholder="Clé API">`, 'Clé API'],
    ['champ texte, son attribut name', `<input id="c" value="${TEMOIN}" name="jeton">`, 'jeton'],
    ['champ sans rien, son sélecteur', `<input id="c" value="${TEMOIN}">`, 'input#c'],
    ['éditeur', `<div id="c" contenteditable>${TEMOIN}</div>`, 'div#c'],
    ['libellé qui enveloppe un textarea', `<label>Notes <textarea id="c">${TEMOIN}</textarea></label>`, 'Notes'],
    ['libellé sur deux lignes : les mots restent séparés', '<label><input id="c" type="checkbox"> Alertes<br>par courriel</label>', 'Alertes par courriel'],
    ['bouton qui montre le choix d\'une liste', `<button id="c" role="combobox">${TEMOIN}</button>`, 'button#c'],
    ['bouton input : sa valeur est son libellé', '<input id="c" type="button" value="Ouvrir">', 'Ouvrir'],
    ['case à cocher sans libellé : sa valeur', '<input id="c" type="checkbox" value="rouge">', 'rouge'],
  ])('étape « cliquer » d\'un parcours : %s', async (_cas, champ, nom) => {
    const r = await sonderHtml(`<!doctype html><meta charset="utf-8"><body>${champ}`, ['#c']);
    expect(r.parcours[0].pas[0].nom).toBe(nom);
    expect(tout(r)).not.toContain(TEMOIN);
  }, 60000);

  it('un bouton sans texte dont la valeur dit « delete » n\'est toujours pas pressé ; une autre valeur est tue, le sélecteur le désigne', async () => {
    const bouton = (id: string, valeur: string) => `<button id="${id}" value="${valeur}" style="width:20px;height:20px"></button>`;
    const r = await sonderHtml(`<!doctype html><meta charset="utf-8"><body><nav>${bouton('a', 'delete')}${bouton('b', TEMOIN)}</nav>`);
    expect(r.controles.map((c) => c.nom)).toEqual(['button#b']);
    expect(tout(r)).not.toContain(TEMOIN);
  }, 60000);
});
