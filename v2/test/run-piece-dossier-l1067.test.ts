// L1067 (vécu maritime UXW-5n, 04-12 16 h 32) : une pièce dossier arrivée telle quelle au hook lecture-obligatoire n'était jamais comptée lue (Read
// répond EISDIR) et bloquait toute écriture, chacun de ses fichiers lu en entier. Le VRAI hook (v2/hooks/lecture-obligatoire.mjs) joue sur un transcript :
// 1) cadence run --piece <dossier de deux fichiers> : la ligne de lancement les nomme, écriture permise après lecture des deux, refusée après un seul ;
// 2) un dossier encore dans CADENCE_PIECES (état d'un run d'avant L1042, repris) est jugé fichier par fichier par le hook lui-même ;
// 3) un document de references.run qui est un dossier devient ses fichiers au lancement, comme une --piece ;
// 4) un dossier vide est refusé au lancement, rien de lancé.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const HOOK = join(import.meta.dirname, '..', 'hooks', 'lecture-obligatoire.mjs');
type Appel = { args: string[]; env: NodeJS.ProcessEnv };

async function lancer(repo: string, args: string[], pendant: (env: NodeJS.ProcessEnv) => void = () => {}) {
  const sortie: string[] = [], appels: Appel[] = [];
  const io = { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) };
  const code = await cmdRun(args, io, fauxClaude([(cwd, _a, env) => { pendant(env); commite('fait.txt')(cwd); }], appels));
  return { code, sortie: sortie.join('\n'), appels };
}

let n = 0;
/** Transcript où chaque fichier de `lus` est lu par un Read réussi. */
function transcript(lus: string[]): string {
  const t = join(dossierTemp('transcript-'), 'sess.jsonl'), lignes: string[] = [];
  for (const f of lus) {
    const id = `l1067-${++n}`;
    lignes.push(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: f } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] } }));
  }
  writeFileSync(t, `${lignes.join('\n')}\n`);
  return t;
}
/** Le vrai hook sur une écriture dans le worktree, avec l'environnement donné à la session. */
function hook(env: { CADENCE_CLONE?: string; CADENCE_PIECES?: string; CADENCE_BANC_RACINE?: string }, lus: string[]) {
  const entree = { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(env.CADENCE_CLONE!, 'a.ts'), content: 'x' }, transcript_path: transcript(lus), cwd: env.CADENCE_CLONE };
  const p = spawnSync('node', [HOOK], { input: JSON.stringify(entree), encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CADENCE_CLONE: env.CADENCE_CLONE, CADENCE_PIECES: env.CADENCE_PIECES, CADENCE_BANC_RACINE: env.CADENCE_BANC_RACINE } });
  return { code: p.status, stderr: p.stderr };
}
/** Un dossier de deux fichiers à côté du dépôt. */
function deuxFichiers(repo: string, nom = 'piece') {
  const d = join(dirname(repo), nom); mkdirSync(d);
  const a = join(d, 'a.md'), b = join(d, 'b.md');
  writeFileSync(a, 'a\n'); writeFileSync(b, 'b\n');
  return { d, a, b };
}

describe('L1067 — pièce dossier : le hook juge chacun de ses fichiers', () => {
  it('1) cadence run --piece <dossier de deux fichiers> : fichiers nommés au lancement ; les deux lus → écriture permise, un seul → refusée', async () => {
    const repo = depot(), { d, a, b } = deuxFichiers(repo);
    const { code, sortie, appels } = await lancer(repo, ['travaille', '--piece', d]);
    expect(code).toBe(0);
    expect(sortie).toContain(`pièces données : ${a}, ${b}`);
    const env = appels[0].env;
    expect(JSON.parse(env.CADENCE_PIECES!)).toEqual([a, b]);
    expect(hook(env, [a, b]).code).toBe(0);
    const r = hook(env, [a]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(b);
    expect(r.stderr).not.toContain(`${a},`);
    expect(hook(env, [d]).code).toBe(2); // le dossier lui-même ne compte pas (Read : EISDIR)
  });

  it('2) un dossier resté dans CADENCE_PIECES (run d\'avant L1042 repris) : jugé fichier par fichier ; vide, il reste et bloque', () => {
    const r = dossierTemp('l1067-'), clone = join(r, 'clone'); mkdirSync(clone);
    const { d, a, b } = deuxFichiers(clone);
    mkdirSync(join(d, '.git')); writeFileSync(join(d, '.git', 'HEAD'), 'ref'); // écarté comme au lancement
    const env = { CADENCE_CLONE: clone, CADENCE_BANC_RACINE: join(r, 'runs'), CADENCE_PIECES: JSON.stringify([d, a]) };
    expect(hook(env, [a, b]).code).toBe(0);
    const un = hook(env, [a]);
    expect(un.code).toBe(2);
    expect(un.stderr).toContain(b);
    expect(un.stderr).not.toContain(`: ${d},`);
    const vide = join(r, 'vide'); mkdirSync(vide);
    const v = hook({ ...env, CADENCE_PIECES: JSON.stringify([vide]) }, [a, b]);
    expect(v.code).toBe(2);
    expect(v.stderr).toContain(vide);
  });

  it('3) un document de references.run qui est un dossier : ses fichiers vont au hook et à la ligne de lancement', async () => {
    const repo = depot();
    mkdirSync(join(repo, 'docs', 'charte'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'charte', 'a.md'), 'a\n'); writeFileSync(join(repo, 'docs', 'charte', 'b.md'), 'b\n');
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [charte], docs: [docs/charte] }\n');
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'charte');
    const codes: (number | null)[] = []; // le hook joue pendant la session : le worktree, où sont les documents, est retiré à l'intégration
    const { code, sortie, appels } = await lancer(repo, ['Applique', 'la', 'charte'], (env) => {
      const p = JSON.parse(env.CADENCE_PIECES!) as string[];
      codes.push(hook(env, p).code, hook(env, [p[0]]).code);
    });
    expect(code).toBe(0);
    const env = appels[0].env, pieces = JSON.parse(env.CADENCE_PIECES!) as string[];
    expect(pieces.map((p) => p.slice(env.CADENCE_CLONE!.length + 1))).toEqual(['docs/charte/a.md', 'docs/charte/b.md']);
    expect(sortie).toContain(`charte → ${pieces.join(', ')}`);
    expect(codes).toEqual([0, 2]);
  });

  it('4) dossier vide : refusé au lancement avec un message clair, rien de lancé', async () => {
    const repo = depot(), vide = join(dirname(repo), 'vide'); mkdirSync(vide);
    const { code, sortie, appels } = await lancer(repo, ['travaille', '--piece', vide]);
    expect(code).not.toBe(0);
    expect(sortie).toContain(`pièce refusée : ${vide} : dossier vide ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
    expect(appels).toHaveLength(0);
    expect(etats(repo)).toHaveLength(0);
  });
});
