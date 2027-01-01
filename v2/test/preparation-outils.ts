// Outils des tests de porte.gate.install après sa relecture (L1377, un fichier preparation-copie-*.test.ts par défaut).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { preparerCopie, preparerRun } from '../../scripts/preparation-copie.mjs';
import { git } from './run-outils.js';

export type Run = Parameters<typeof preparerRun>[0];
export const ecrire = (d: string, f: string, t: string, mode = 0o644) => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), t, { mode }); };
export const lire = (d: string, f: string) => readFileSync(join(d, f), 'utf8');
export const valide = (d: string) => { git(d, 'add', '-A'); git(d, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x', '--allow-empty'); };
/** Une porte de run sur `e` : les lignes dites. */
export function preparer(e: Run): string {
  const l: string[] = [];
  preparerRun(e, (x) => l.push(x), { cmds: ['true'] });
  return l.join('\n');
}
/** La préparation de verify --gate dans la copie `racine`, sa commande jouée par bash. */
export async function verifier(racine: string, principal: string, commande: string) {
  const l: string[] = [];
  const jouer = async (c: string) => { const r = spawnSync('bash', ['-c', c], { cwd: racine, encoding: 'utf8' }); return { code: r.status ?? 1, output: `${r.stdout}${r.stderr}` }; };
  const preparation = await preparerCopie({ qui: 'verify', racine, principal, commande, out: (x) => l.push(x) }, jouer);
  return { preparation, texte: l.join('\n') };
}
