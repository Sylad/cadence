import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { avecFigures, ciblesImages, figuresCitees } from '../../scripts/figures.mjs';
import { avecPiecesALire } from '../src/run/aiguillage.js';
import { lectureReferences } from '../src/sequence/mesures.js';
import { dossierTemp } from './temp.js';

// L1017 : une pièce Markdown ou HTML lue en entier sans ses figures n'est pas lue. Le hook de lecture obligatoire exige les images qu'elle cite,
// la mesure du banc séquence les compte, le brief les nomme.
const HOOK = join(import.meta.dirname, '..', 'hooks', 'lecture-obligatoire.mjs');
let n = 0;
const appel = (name: string, input: object, id: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const resultat = (id: string) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] } });
const lu = (file_path: string) => { const id = `f${++n}`; return [appel('Read', { file_path }, id), resultat(id)]; };

/** Une norme à figures : en ligne, par référence, en HTML, dans un sous-dossier, avec espace encodé ; plus ce qui ne doit PAS compter. */
function norme() {
  const r = dossierTemp('figures-l1017-');
  const ref = join(r, 'ref'), clone = join(r, 'run', 'c1');
  mkdirSync(join(ref, 'img'), { recursive: true }); mkdirSync(join(clone, 'src'), { recursive: true }); mkdirSync(join(r, 'projets'));
  for (const f of ['fig1.png', 'img/schema.jpg', 'img/vue large.webp', 'ref.gif', 'code.png', 'commentaire.png', 'html.png']) writeFileSync(join(ref, f), 'p');
  const doc = join(ref, 'norme.md');
  writeFileSync(doc, [
    '# Norme', '', 'Figure 1 : ![le bouton [principal]](fig1.png "titre")', '![schéma](<img/schema.jpg>)', 'Vue : ![vue](img/vue%20large.webp#haut)',
    '![par référence][r1] et ![ref.gif]', '', '<img alt="x" src="html.png">', '![absente](absente.png) ![distante](https://exemple.fr/a.png) ![donnée](data:image/png;base64,AA)',
    '![pas une image](annexe.pdf)', '<!-- ![commentaire](commentaire.png) -->', '', '```md', '![exemple](code.png)', '```', 'En ligne : `![x](code.png)`', '',
    '[r1]: ./fig1.png', '[ref.gif]: ref.gif', ''].join('\n'));
  const attendues = ['fig1.png', 'img/schema.jpg', 'img/vue large.webp', 'ref.gif', 'html.png'].map((f) => join(ref, f));
  const t = join(r, 'projets', 'sess.jsonl');
  const ecrire = (lignes: string[]) => writeFileSync(t, `${lignes.join('\n')}\n`);
  return { r, ref, clone, doc, attendues, t, ecrire };
}
const hook = (m: ReturnType<typeof norme>, pieces: string[]) => {
  const entree = { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(m.clone, 'src', 'a.ts'), content: 'x' }, transcript_path: m.t, cwd: m.clone };
  const p = spawnSync('node', [HOOK], { input: JSON.stringify(entree), encoding: 'utf8',
    env: { PATH: process.env.PATH, CADENCE_CLONE: m.clone, CADENCE_PIECES: JSON.stringify(pieces), CADENCE_BANC_RACINE: m.r, HOME: join(m.r, 'home') } });
  return { code: p.status, stderr: p.stderr };
};

describe('figures citées par une pièce (L1017)', () => {
  it('figuresCitees : images en ligne, par référence et <img>, sans doublon ; ni URL, ni absente, ni non-image, ni code, ni commentaire', () => {
    const m = norme();
    expect(new Set(figuresCitees(m.doc))).toEqual(new Set(m.attendues));
    expect(figuresCitees(m.doc)).toHaveLength(5); // fig1.png cité deux fois, compté une
  });
  it('une page HTML : ses <img src> ; un fichier qui n\'est pas un document, un dossier, un absent : rien', () => {
    const m = norme(), page = join(m.ref, 'page.html');
    writeFileSync(page, '<p><IMG class=a SRC=img/schema.jpg> <img src=\'fig1.png?v=2\'></p> ![md](ref.gif)');
    expect(figuresCitees(page)).toEqual([join(m.ref, 'img/schema.jpg'), join(m.ref, 'fig1.png')]);
    expect(figuresCitees(join(m.ref, 'fig1.png'))).toEqual([]); expect(figuresCitees(m.ref)).toEqual([]); expect(figuresCitees(join(m.ref, 'non.md'))).toEqual([]);
  });
  it('figure illisible : pas exigée (le hook attendrait une lecture impossible)', () => {
    const m = norme(); chmodSync(m.attendues[0], 0o000);
    try { if (spawnSync('cat', [m.attendues[0]]).status === 0) return; expect(figuresCitees(m.doc)).not.toContain(m.attendues[0]); } finally { chmodSync(m.attendues[0], 0o644); }
  });
  it('ciblesImages : alt à crochets, titre, chevrons', () => {
    expect(ciblesImages('![a [b] c](x.png "t") ![](<y z.png>) ![r] ![s][]\n\n[r]: r.png\n[S]: <s s.png>')).toEqual(['x.png', 'y z.png', 'r.png', 's s.png']);
  });
  it('avecFigures : chaque document suivi de ses figures, sans doublon avec la liste', () => {
    const m = norme(), autre = join(m.ref, 'autre.txt'); writeFileSync(autre, 'a\n');
    expect(avecFigures([m.doc, m.attendues[0], autre])).toEqual([m.doc, ...figuresCitees(m.doc).filter((f) => f !== m.attendues[0]), m.attendues[0], autre]);
    expect(avecFigures([m.doc]).slice(1)).toEqual(figuresCitees(m.doc));
  });

  it('hook : la norme lue en entier sans ses figures = écriture refusée, qui nomme les figures manquantes ; figures lues = permise', () => {
    const m = norme();
    m.ecrire(lu(m.doc));
    const r = hook(m, [m.doc]);
    expect(r.code).toBe(2);
    for (const f of m.attendues) expect(r.stderr).toContain(f);
    expect(r.stderr).not.toContain(`${m.doc},`); expect(r.stderr).toContain('les images qu\'ils citent');
    m.ecrire([...lu(m.doc), ...m.attendues.slice(1).flatMap(lu)]);
    expect(hook(m, [m.doc]).stderr).toContain(m.attendues[0]);
    m.ecrire([...lu(m.doc), ...m.attendues.flatMap(lu)]);
    expect(hook(m, [m.doc])).toEqual({ code: 0, stderr: '' });
  });
  it('hook : une pièce dossier exige aussi les figures que citent ses documents, même hors du dossier', () => {
    const m = norme(), d = dossierTemp('figures-l1017-d-');
    mkdirSync(join(d, 'doc')); mkdirSync(join(d, 'fig'));
    writeFileSync(join(d, 'doc', 'n.md'), '![f](../fig/f.png)\n'); writeFileSync(join(d, 'fig', 'f.png'), 'p');
    m.ecrire(lu(join(d, 'doc', 'n.md')));
    const r = hook(m, [join(d, 'doc')]);
    expect(r.code).toBe(2); expect(r.stderr).toContain(join(d, 'fig', 'f.png'));
    m.ecrire([...lu(join(d, 'doc', 'n.md')), ...lu(join(d, 'fig', 'f.png'))]);
    expect(hook(m, [join(d, 'doc')])).toEqual({ code: 0, stderr: '' });
  });

  it('mesure du banc séquence : les figures comptent dans les lectures avant la première écriture', () => {
    const m = norme(), w = (id: string) => [appel('Write', { file_path: join(m.clone, 'src', 'a.ts'), content: 'x' }, id), resultat(id)];
    const l = [...lu(m.doc), ...m.attendues.slice(0, 2).flatMap(lu), ...w('w1'), ...lu(m.attendues[2])];
    const r = lectureReferences(l, [m.doc], m.clone);
    expect(r.ouvertes).toEqual([m.doc, ...figuresCitees(m.doc).filter((f) => m.attendues.slice(0, 2).includes(f))]);
    expect(r.apres_ecriture).toEqual([m.attendues[2]]);
    expect([...r.manquantes].sort()).toEqual(m.attendues.slice(3).sort());
  });
  it('brief : les figures nommées avec les pièces', () => {
    const m = norme();
    const b = avecPiecesALire('À lire{{A_LIRE}}.', [m.doc]);
    for (const f of [m.doc, ...m.attendues]) expect(b).toContain(`\`${f}\``);
  });
});
