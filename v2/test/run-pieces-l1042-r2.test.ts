// L1042, 2e passe (revues Claude + Codex du 03-12) :
// 1) un dossier ou un glob passait le contrôle, mais partait tel quel dans CADENCE_PIECES : le hook ne compte que le Read du chemin exact, l'écriture
//    restait refusée après lecture de tous les fichiers. Le dossier (récursif) et le glob sont développés AU LANCEMENT en leur liste de fichiers, transmise
//    au hook et dite dans la ligne de lancement. Le test fait tourner le VRAI hook (v2/hooks/lecture-obligatoire.mjs) sur un transcript.
// 2) une pièce relative était contrôlée dans l'arbre principal mais cherchée dans le worktree : elle est résolue une fois, en chemin absolu de l'arbre
//    principal (ce que la session lit), et c'est ce chemin qui est contrôlé.
// 3) un fichier ou un dossier illisible (EACCES) est refusé avec un message qui dit quoi faire.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { piecesALire } from '../../scripts/pieces-run.mjs';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const HOOK = join(import.meta.dirname, '..', 'hooks', 'lecture-obligatoire.mjs');
const ioTest = (cwd: string) => { const sortie: string[] = []; return { cwd, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l), sortie }; };
type Appel = { args: string[]; env: NodeJS.ProcessEnv };

async function lancer(repo: string, pieces: string[], action: (cwd: string, args: string[], env: NodeJS.ProcessEnv) => void = commite('fait.txt')) {
  const io = ioTest(repo), appels: Appel[] = [];
  const code = await cmdRun(['travaille', ...pieces.flatMap((p) => ['--piece', p])], io, fauxClaude([action], appels));
  return { code, sortie: io.sortie.join('\n'), appels };
}

let n = 0;
/** Transcript où chaque fichier de `lus` est lu par un Read réussi. */
function transcript(lus: string[]): string {
  const t = join(dossierTemp('transcript-'), 'sess.jsonl'), lignes: string[] = [];
  for (const f of lus) {
    const id = `t${++n}`;
    lignes.push(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: f } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] } }));
  }
  writeFileSync(t, `${lignes.join('\n')}\n`);
  return t;
}
/** Le vrai hook, lancé comme Claude Code le lance : une écriture dans le worktree, avec l'environnement que cadence run a donné à la session. */
function hook(env: NodeJS.ProcessEnv, lus: string[]) {
  const entree = { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(env.CADENCE_CLONE!, 'a.ts'), content: 'x' }, transcript_path: transcript(lus), cwd: env.CADENCE_CLONE };
  const p = spawnSync('node', [HOOK], { input: JSON.stringify(entree), encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CADENCE_CLONE: env.CADENCE_CLONE, CADENCE_PIECES: env.CADENCE_PIECES, CADENCE_BANC_RACINE: env.CADENCE_BANC_RACINE } });
  return { code: p.status, stderr: p.stderr };
}

describe('L1042 r2 — 1) dossier et glob développés au lancement, comptés par le vrai hook', () => {
  it('dossier (sous-dossier compris) et glob : CADENCE_PIECES = leurs fichiers ; tous lus → écriture permise, un seul manquant → refusée et nommé', async () => {
    const repo = depot(), haut = dirname(repo);
    const caps = join(haut, 'captures'), l1032 = join(haut, 'cadence-L1032');
    mkdirSync(join(caps, 'sous'), { recursive: true }); mkdirSync(l1032);
    const a = join(caps, 'a.md'), b = join(caps, 'sous', 'b.md'), c = join(l1032, 'c.md'), d = join(l1032, 'd.md'), horsMotif = join(l1032, 'e.txt');
    for (const f of [a, b, c, d, horsMotif]) writeFileSync(f, 'ligne\n');
    const { code, sortie, appels } = await lancer(repo, [caps, `${l1032}/*.md`]);
    expect(code).toBe(0);
    expect(appels).toHaveLength(1);
    expect(JSON.parse(appels[0].env.CADENCE_PIECES!)).toEqual([a, b, c, d]);
    expect(sortie).toContain(`pièces données : ${[a, b, c, d].join(', ')}`); // la ligne de lancement dit les fichiers, pas le motif
    expect(sortie).not.toContain(`${l1032}/*.md`);
    expect(hook(appels[0].env, [a, b, c, d]).code).toBe(0);
    const r = hook(appels[0].env, [a, c, d]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(b);
    expect(r.stderr).not.toContain(a);
  });

  it('glob qui désigne un dossier : ses fichiers ; deux pièces qui désignent le même fichier : une seule entrée', () => {
    const r = dossierTemp('pieces-'), d = join(r, 'lot', 'x');
    mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'y.md'), 'y'); writeFileSync(join(r, 'lot', 'z.md'), 'z');
    expect(piecesALire([`${r}/lot/*`, join(r, 'lot', 'z.md')], (p) => p)).toEqual([join(d, 'y.md'), join(r, 'lot', 'z.md')]);
  });

  it('dossier sans aucun fichier (sous-dossiers vides seuls) : refusé, le hook attendrait une lecture impossible', () => {
    const r = dossierTemp('pieces-'); mkdirSync(join(r, 'vide', 'sous'), { recursive: true });
    expect(() => piecesALire([join(r, 'vide')], (p) => p)).toThrow(`pièce refusée : ${join(r, 'vide')} : dossier vide`);
  });
});

describe('L1042 r2 — 2) pièce relative : résolue une fois dans l\'arbre principal, ce chemin contrôlé et transmis', () => {
  it('fichier non suivi de l\'arbre principal : accepté, et la session reçoit un chemin qui existe', async () => {
    const repo = depot(); writeFileSync(join(repo, 'notes.md'), 'n\n');
    let vu: boolean | undefined;
    const { code, appels } = await lancer(repo, ['notes.md'], (cwd, args, env) => { vu = existsSync(JSON.parse(env.CADENCE_PIECES!)[0]); commite('fait.txt')(cwd); });
    expect(code).toBe(0);
    expect(JSON.parse(appels[0].env.CADENCE_PIECES!)).toEqual([join(repo, 'notes.md')]);
    expect(vu).toBe(true);
  });

  it('fichier suivi supprimé de l\'arbre principal : refusé, le chemin que la session lirait n\'existe pas', async () => {
    const repo = depot(); mkdirSync(join(repo, 'docs')); writeFileSync(join(repo, 'docs', 'n.md'), 'n');
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'n');
    rmSync(join(repo, 'docs', 'n.md'));
    const { code, sortie, appels } = await lancer(repo, ['docs/n.md']);
    expect(code).not.toBe(0);
    expect(sortie).toContain(`pièce refusée : docs/n.md (${join(repo, 'docs', 'n.md')}) : chemin introuvable`);
    expect(appels).toHaveLength(0);
    expect(etats(repo)).toHaveLength(0);
  });
});

describe('L1042 r2 — 3) pièce illisible (EACCES) : refusée, le message dit quoi faire', () => {
  const quoiFaire = 'rétablir l\'accès (chmod, chown) ou retirer la pièce';
  it('fichier, dossier, fichier dans un dossier, sous-dossier, fichier trouvé par un glob : refusés et nommés ; lisibles : acceptés', () => {
    const r = dossierTemp('pieces-');
    const f = join(r, 'f.md'), d = join(r, 'd'), dd = join(r, 'dd'), ds = join(r, 'ds'), g = join(r, 'g');
    writeFileSync(f, 'f'); mkdirSync(d); writeFileSync(join(d, 'x.md'), 'x');
    mkdirSync(dd); writeFileSync(join(dd, 'ok.md'), 'o'); writeFileSync(join(dd, 'ko.md'), 'k');
    mkdirSync(join(ds, 'sous'), { recursive: true }); writeFileSync(join(ds, 'ok.md'), 'o'); writeFileSync(join(ds, 'sous', 'k.md'), 'k');
    mkdirSync(g); writeFileSync(join(g, 'k.md'), 'k');
    expect(piecesALire([f, d, dd, ds, `${g}/*.md`], (p) => p)).toHaveLength(7); // lisibles : tous acceptés
    chmodSync(f, 0); chmodSync(d, 0); chmodSync(join(dd, 'ko.md'), 0); chmodSync(join(ds, 'sous'), 0); chmodSync(join(g, 'k.md'), 0);
    for (const [piece, nomme] of [[f, f], [d, d], [dd, join(dd, 'ko.md')], [ds, join(ds, 'sous')], [`${g}/*.md`, join(g, 'k.md')]]) {
      expect(() => piecesALire([piece], (p) => p)).toThrow(`pièce refusée : ${piece} : illisible (${nomme} : EACCES) ; ${quoiFaire}`);
    }
  });

  it('par cadence run : refus au lancement, rien de lancé', async () => {
    const repo = depot(), f = join(dirname(repo), 'secret.md'); writeFileSync(f, 's'); chmodSync(f, 0);
    const { code, sortie, appels } = await lancer(repo, [f]);
    expect(code).not.toBe(0);
    expect(sortie).toContain(`pièce refusée : ${f} : illisible (${f} : EACCES) ; ${quoiFaire}`);
    expect(appels).toHaveLength(0);
  });
});
