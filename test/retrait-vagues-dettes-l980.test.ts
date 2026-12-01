import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// L980 : les dettes du retrait des vagues (L856). Plus de `orchestrate.<clé>` dans le code et ses commentaires (src/, v2/src/, scripts/),
// sauf le nom du fichier de verrou de dépôt (`orchestrate.lock`, lu par un cadence d'une autre version qui tourne). L'entrée morte `src/orchestrate/*.ts`
// de knip.json n'est pas de ce lot : une config ne change que dans un lot déclaré `config: true` au plan, qui ne touche rien d'autre (L586).
const root = join(import.meta.dirname, '..');

function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() && e.name !== 'node_modules') out.push(...files(p));
    else if (e.isFile() && /\.(ts|mts|mjs|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('L980 — dettes du retrait des vagues', () => {
  it('aucun orchestrate.<clé> dans src/, v2/src/ et scripts/, hors le nom du verrou de dépôt', () => {
    const hits = ['src', 'v2/src', 'scripts']
      .filter((d) => existsSync(join(root, d)))
      .flatMap((d) => files(join(root, d)))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .map((l, i) => ({ where: `${relative(root, f)}:${i + 1}`, l }))
          .filter(({ l }) => /orchestrate\./.test(l.replace(/\.?orchestrate\.lock\b/g, ''))),
      )
      .map(({ where, l }) => `${where}: ${l.trim()}`);
    expect(hits).toEqual([]);
  });

});
