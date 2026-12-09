import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { CEDENT, partage } from '../plugins/cadence-hud/hooks/partage.js';

// L980 : les dettes du retrait des vagues (L856). Plus de `orchestrate.<clé>` dans le code et ses commentaires (src/, v2/src/, scripts/),
// sauf le nom du fichier de verrou de dépôt (`orchestrate.lock`, lu par un cadence d'une autre version qui tourne). L'entrée morte `src/orchestrate/*.ts`
// de knip.json est retirée par la sous-tâche L980/t1 ; les deux configs (knip.json, cadence.yaml) sont gardées plus bas.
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
    // suite de revue : v2/hooks (le message du hook de premier plan) et les hooks de cadence-hud aussi
    const hits = ['src', 'v2/src', 'v2/hooks', 'scripts', 'plugins/cadence-hud/hooks']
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

  // Suite de revue : knip.json n'a plus d'entrée vers src/orchestrate (dossier retiré avec les vagues, hint « no matches » de knip),
  // et cadence.yaml ne cite plus de clé `orchestrate.<clé>`, commentaires compris (la porte se déclare sous `porte:` depuis la 3.1.0).
  it('knip.json sans entrée src/orchestrate, cadence.yaml sans orchestrate.<clé>', () => {
    expect(readFileSync(join(root, 'knip.json'), 'utf8')).not.toMatch(/src\/orchestrate/);
    const yaml = readFileSync(join(root, 'cadence.yaml'), 'utf8')
      .split('\n')
      .map((l, i) => `cadence.yaml:${i + 1}: ${l.trim()}`)
      .filter((l) => /orchestrate\.[A-Za-z]/.test(l.replace(/\.?orchestrate\.lock\b/g, '')));
    expect(yaml).toEqual([]);
  });

  // Suite de revue (majeur) : le bloc « lots en cours : budget et durée » du panneau des lots ne lisait que des lots de vague, toujours vides depuis L855 ;
  // il gardait pourtant sa place dans le partage de la hauteur. Une prochaine source de dépense (les runs) part d'un type neuf, pas de ce code mort.
  it('le panneau des lots n’a plus de bloc des dépenses de vague : ni spend.ts, ni place « depenses » dans le partage', () => {
    const hud = join(root, 'plugins/cadence-hud/hooks');
    expect(existsSync(join(hud, 'spend.ts'))).toBe(false);
    const register = readFileSync(join(hud, 'register.tsx'), 'utf8');
    expect(register).not.toMatch(/spendOf|buildSpend|spendHeight|AUCUNE_VAGUE|lotsTypical|\bWave\b/);
    expect(CEDENT).toEqual(['banc', 'livraisons', 'decisions']);
    // l'arbre reçoit toute la hauteur que les trois blocs laissent : aucune ligne n'est retenue pour un bloc absent
    const t = { decisions: 4, livraisons: 3, banc: 6 };
    expect(partage(23, 10, t)).toEqual(t);
    expect(partage(22, 10, t)).toEqual({ decisions: 4, livraisons: 3, banc: 1 });
    expect(partage(12, 10, t)).toEqual({ decisions: 1, livraisons: 1, banc: 0 });
    expect(partage(10, 10, t)).toEqual({ decisions: 0, livraisons: 0, banc: 0 });
  });

  // Suite de revue (mineur) : isWaveShown et WAVE_LINGER_MS n'ont plus d'appelant depuis a63186d.
  it('format.ts de cadence-hud n’exporte plus isWaveShown ni WAVE_LINGER_MS', () => {
    const format = readFileSync(join(root, 'plugins/cadence-hud/hooks/format.ts'), 'utf8');
    expect(format).not.toMatch(/isWaveShown|WAVE_LINGER_MS|\bWave\b/);
  });

  // Suite de revue (mineur) : le hook de premier plan nommait encore orchestrate.test, une clé que cadence ne lit plus depuis la 3.1.0.
  it('le refus du hook de premier plan renvoie à porte.test de cadence.yaml', () => {
    const r = spawnSync(process.execPath, [join(root, 'v2/hooks/premier-plan.mjs')], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'npx vitest run', run_in_background: true } }),
      encoding: 'utf8',
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('porte.test de cadence.yaml');
    expect(r.stderr).not.toContain('orchestrate');
  });
});
