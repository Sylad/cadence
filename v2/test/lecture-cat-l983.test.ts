import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lectureReferences } from '../src/sequence/mesures.js';
import { catSeul, sorties } from '../../scripts/lecture-cat.mjs';
import { dossierTemp } from './temp.js';

// L983 (vécu L721, docs/mesures/relecture-hook-lecture-2026-12-01.md) : une pièce lue par `cat <pièce>` seul, dont la sortie rendue à la session est
// la pièce entière, compte comme lue en entier pour le hook de lecture obligatoire et pour la mesure : plus de relecture par Read après un cat.
const HOOK = join(import.meta.dirname, '..', 'hooks', 'lecture-obligatoire.mjs');
let n = 0;
const appel = (name: string, input: object, id: string, cwd?: string) => JSON.stringify({ type: 'assistant', ...(cwd ? { cwd } : {}), message: { content: [{ type: 'tool_use', id, name, input }] } });
const resultat = (id: string, content: unknown, is_error = false) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(is_error ? { is_error } : {}) }] } });
/** Un Bash et son résultat. */
const bash = (command: string, sortie: unknown, o: { cwd?: string; erreur?: boolean } = {}) => { const id = `b${++n}`; return [appel('Bash', { command }, id, o.cwd), resultat(id, sortie, o.erreur)]; };

const TEXTE = Array.from({ length: 400 }, (_, i) => `règle ${i + 1} : le paramètre P${i + 1} vaut ${i % 7}`).join('\n') + '\n';
function monde() {
  const r = dossierTemp('hook-cat-');
  const clone = join(r, 'run', 'c1'); mkdirSync(join(clone, 'src'), { recursive: true });
  const ref = join(r, 'ref'); mkdirSync(ref);
  const piece = join(ref, 'piece.txt'), autre = join(ref, 'autre.txt'), doc = join(ref, 'doc.pdf');
  writeFileSync(piece, TEXTE); writeFileSync(autre, 'autre\n'); writeFileSync(doc, '%PDF-1.4\n%%EOF\n');
  const t = join(r, 'projets', 'sess.jsonl'); mkdirSync(join(r, 'projets'));
  const ecrire = (lignes: string[]) => writeFileSync(t, `${lignes.join('\n')}\n`);
  return { r, clone, ref, piece, autre, doc, t, ecrire };
}
type Monde = ReturnType<typeof monde>;
function hook(m: Monde, pieces: string[]) {
  const entree = { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(m.clone, 'src', 'a.ts'), content: 'x' }, transcript_path: m.t, cwd: m.clone };
  const p = spawnSync('node', [HOOK], { input: JSON.stringify(entree), encoding: 'utf8',
    env: { PATH: process.env.PATH, CADENCE_CLONE: m.clone, CADENCE_PIECES: JSON.stringify(pieces), CADENCE_BANC_RACINE: m.r, HOME: join(m.r, 'home') } });
  return { code: p.status ?? -1, stderr: p.stderr };
}
const permis = (r: ReturnType<typeof hook>) => expect([r.code, r.stderr]).toEqual([0, '']);
const refuse = (r: ReturnType<typeof hook>, piece: string) => { expect(r.code).toBe(2); expect(r.stderr).toContain(piece); };
const sansFin = TEXTE.replace(/\n$/, ''); // Claude Code rend la sortie de Bash sans le saut final

describe('L983 : cat <pièce> seul couvre la pièce', () => {
  it('cat absolu dont la sortie est la pièce entière : écriture permise, sans Read', () => {
    const m = monde(); m.ecrire(bash(`cat ${m.piece}`, sansFin));
    permis(hook(m, [m.piece]));
  });
  it('cat relatif depuis le dossier courant de l\'appel, chemin entre guillemets : permis ; sans dossier courant : refusé', () => {
    const m = monde();
    m.ecrire(bash('cat piece.txt', sansFin, { cwd: m.ref })); permis(hook(m, [m.piece]));
    m.ecrire(bash(`cat '${m.piece}'`, sansFin)); permis(hook(m, [m.piece]));
    m.ecrire(bash('cat piece.txt', sansFin)); refuse(hook(m, [m.piece]), m.piece);
  });
  it('sortie en blocs texte (forme tableau du tool_result) : permis', () => {
    const m = monde(); m.ecrire(bash(`cat ${m.piece}`, [{ type: 'text', text: sansFin }]));
    permis(hook(m, [m.piece]));
  });
  it('sortie tronquée ou déportée par Claude Code, résultat en erreur : refusé', () => {
    const m = monde();
    const deportee = `<persisted-output>\nOutput too large (13KB). Full output saved to: /x.txt\n\nPreview (first 2KB):\n${TEXTE.slice(0, 2000)}`;
    for (const lignes of [bash(`cat ${m.piece}`, deportee), bash(`cat ${m.piece}`, sansFin.slice(0, -40)), bash(`cat ${m.piece}`, sansFin, { erreur: true })]) {
      m.ecrire(lignes); refuse(hook(m, [m.piece]), m.piece);
    }
  });
  it('pas un cat seul (tube, redirection, option, second fichier, autre commande) : refusé même si la sortie vaut la pièce', () => {
    const m = monde();
    for (const c of [`cat ${m.piece} | head -400`, `cat ${m.piece} 2>&1`, `cat -n ${m.piece}`, `cat ${m.piece} ${m.autre}`, `cd ${m.ref} && cat piece.txt`, `head -400 ${m.piece}`, `cat ${m.ref}/*.txt`]) {
      m.ecrire(bash(c, sansFin)); refuse(hook(m, [m.piece]), m.piece);
    }
  });
  it('le cat d\'une autre pièce ne couvre pas celle-ci ; un PDF n\'est jamais couvert par cat', () => {
    const m = monde();
    m.ecrire([...bash(`cat ${m.piece}`, sansFin), ...bash(`cat ${m.autre}`, 'autre')]);
    permis(hook(m, [m.piece, m.autre]));
    m.ecrire(bash(`cat ${m.piece}`, sansFin)); refuse(hook(m, [m.piece, m.autre]), m.autre);
    m.ecrire(bash(`cat ${m.doc}`, '%PDF-1.4\n%%EOF')); refuse(hook(m, [m.doc]), m.doc);
  });
  it('le refus dit qu\'un cat seul compte', () => {
    const m = monde(); m.ecrire([]);
    expect(hook(m, [m.piece]).stderr).toMatch(/un `cat <pièce>` seul, sans tube ni redirection, compte aussi s'il rend la pièce entière/);
  });
  it('catSeul et sorties', () => {
    expect(catSeul('cat /a/b.md', undefined)).toBe('/a/b.md');
    expect(catSeul('  cat "b c.md" ', '/d')).toBe('/d/b c.md');
    for (const c of ['cat', 'cat a b', 'cat -A /a', 'cat $HOME/a', 'cat ~/a', 'cat /a > /b', 'cat /a; rm x', 'tac /a', 'cat /a\ncat /b']) expect(catSeul(c, '/d')).toBeNull();
    const ids = new Set(['x1']);
    expect(sorties(resultat('x1', 'abc'), ids)).toEqual([{ id: 'x1', texte: 'abc' }]);
    expect(sorties(resultat('x2', 'abc'), ids)).toEqual([]);
    expect(sorties(resultat('x1', 'abc', true), ids)).toEqual([]);
  });
});

// L983/t2 (revue du 02-12) : les exclusions du motif de catSeul, écrites sans espaces autour ; chaque caractère exclu a son cas, en tête du chemin et
// après son premier caractère, pour qu'ôter un caractère d'une des classes du motif fasse échouer un test.
const EXCLUS = ['\'', '"', '$', '`', '\\', '|', '&', ';', '<', '>', '(', ')', '*', '?', '[', ']', '{', '}', '~'];
describe('L983/t2 : catSeul refuse les formes écrites sans espaces', () => {
  it('tube, redirection, séparateur, fin d\'options, sous-shell, substitution et commande qui précède, collés au chemin : null', () => {
    for (const c of ['cat /p|tee /x', 'cat /p|head', 'cat /p>/x', 'cat /p>>/x', 'cat /p</x', 'cat /p;', 'cat /p;rm /x', 'cat /p&', 'cat /p&&rm /x',
      'cat -- /p', 'cat --/p', 'cat -', 'cat -n', '(cat /p)', 'cat /p)', '$(cat /p)', 'echo $(cat /p)', '`cat /p`', 'echo;cat /p', 'true&&cat /p']) {
      expect(catSeul(c, '/d'), c).toBeNull();
    }
  });
  it('chaque caractère exclu, en tête du chemin (avec -) ou après son premier caractère : null', () => {
    for (const x of [...EXCLUS, '-']) expect(catSeul(`cat ${x}p`, '/d'), `cat ${x}p`).toBeNull();
    for (const x of EXCLUS) expect(catSeul(`cat /p${x}`, '/d'), `cat /p${x}`).toBeNull();
  });
  it('entre guillemets : deux chemins, guillemet non fermé, $, ` ou \\ entre doubles guillemets, saut de ligne : null ; - permis après le 1er', () => {
    const cas = ['cat "/p$x"', 'cat "/p`id`"', 'cat "/p\\x"', "cat '/a\n/b'", 'cat "/a\n/b"', "cat '/a' '/b'", 'cat "/a" "/b"',
      "cat '/p", 'cat "/p', "cat ''", 'cat ""'];
    for (const c of cas) {
      expect(catSeul(c, '/d'), c).toBeNull();
    }
    expect(catSeul('cat /a/b-c.md', undefined)).toBe('/a/b-c.md');
    expect(catSeul("cat '/a/$b c'", undefined)).toBe('/a/$b c');
  });
});

describe('L983 : la mesure lectureReferences compte le cat entier comme le hook', () => {
  it('cat entier avant l\'écriture : ouverte, pas partielle ; cat tronqué : partielle', () => {
    const m = monde(), ecrit = [appel('Write', { file_path: join(m.clone, 'a.ts'), content: 'x' }, 'w1'), resultat('w1', 'ok')];
    expect(lectureReferences([...bash(`cat ${m.piece}`, sansFin), ...ecrit], [m.piece], m.clone)).toMatchObject({ ouvertes: [m.piece], partielles: [], manquantes: [] });
    const r = lectureReferences([...bash(`cat ${m.piece}`, sansFin.slice(0, 100)), ...ecrit], [m.piece], m.clone);
    expect(r.manquantes).toEqual([m.piece]);
  });
});

describe('L983 : le brief complet et la doc disent qu\'un cat seul compte (L983/t1)', () => {
  const lire = (...c: string[]) => readFileSync(join(import.meta.dirname, '..', '..', ...c), 'utf8');
  it('brief v2d : la consigne de lecture (avec la marque des pièces) dit qu\'un cat seul qui rend la pièce entière compte', () => {
    const l = lire('v2', 'briefs', 'bras-sequence-v2d.md').split('\n').find((x) => x.includes('{{A_LIRE}}'))!;
    expect(l).toContain("Un `cat <pièce>` seul, sans tube ni redirection, compte aussi s'il rend la pièce entière : ne la relis pas.");
  });
  it('docs/v2/banc.md (mesure et hook) et docs/v2/2026-11-09-cadence-run.md (--piece et mesures) le disent', () => {
    const banc = lire('docs', 'v2', 'banc.md'), run = lire('docs', 'v2', '2026-11-09-cadence-run.md');
    expect(banc.split('\n').find((x) => x.startsWith('- la lecture des références'))).toMatch(/`cat <pièce>` seul .* compte comme un `Read` entier/);
    expect(banc.split('\n').find((x) => x.startsWith('**Le hook de lecture obligatoire**'))).toContain('ou par un `cat <pièce>` seul qui a rendu la pièce entière (L983)');
    expect(run.split('\n').find((x) => x.includes('`--piece` doivent être lues en entier'))).toContain('ou par un `cat <pièce>` seul');
    expect(run.split('\n').find((x) => x.startsWith('- Hook « lecture obligatoire »'))).toContain('`cat <pièce>` seul qui la rend entière');
  });
});
