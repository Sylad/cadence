import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// L768 : aucune porte n'attend un créneau de porte. Depuis le retrait des vagues (L850 : gate-host-slots.ts, gate-place.ts),
// la porte de cadence run joue tout de suite dans son worktree et verify --gate tout de suite, en local ou sur gate.host.
// gate.maxParallel et gate.overflow restent lus (un cadence.yaml qui les déclare reste valide) mais rien ne les consomme.
// Mesure : 0 attente de créneau « créneau de porte » par lot ; ce test refuse le retour d'une attente.

const racine = join(import.meta.dirname, '..');
const sources = (dir: string): string[] => readdirSync(join(racine, dir)).flatMap((n) => {
  // dossiers cachés (plugins/*/.claude-plugin/types, générés et ignorés par git) et déclarations .d.ts : rien qui s'exécute
  if (n === 'node_modules' || n.startsWith('.')) return [];
  const p = join(dir, n);
  if (statSync(join(racine, p)).isDirectory()) return sources(p);
  return /\.(ts|tsx|mjs|js)$/.test(n) && !n.endsWith('.d.ts') ? [p] : [];
});
const code = ['src', 'v2/src', 'scripts', 'plugins', 'bin'].flatMap(sources);
const lire = (f: string) => readFileSync(join(racine, f), 'utf8');

describe('L768 — aucune porte n\'attend un créneau de porte', () => {
  it('aucun code n\'écrit l\'attente « créneau de porte »', () => {
    expect(code.length).toBeGreaterThan(100);
    expect(code.filter((f) => /créneau de porte|cr[ée]neaux? de l'hôte|gate.?host.?slot/i.test(lire(f)))).toEqual([]);
  });

  it('gate.maxParallel et gate.overflow ne sont lus que par la lecture de cadence.yaml : aucune borne ni débordement ne fait attendre une porte', () => {
    const lecteurs = code.filter((f) => /\bmaxParallel\b|\.overflow\b|\boverflow\s*[,}]/.test(lire(f))).map((f) => relative(racine, join(racine, f)));
    expect(lecteurs.sort()).toEqual(['src/porte/gate-config.ts', 'src/porte/porte-config.ts']);
  });

  it('verify --gate ne prend de porte.gate que host, install et refs', () => {
    // L1030 : host est lu à part (il l'emporte sur la machine que retient lancement:), install et refs ensemble ; ni overflow ni maxParallel
    const src = lire('src/verify/verify-gate-remote.ts');
    expect(src).toContain('const { install, refs } = config.gate ?? {};');
    expect(src).toContain('const fixe = ctx.config.gate?.host;');
    expect(src).not.toMatch(/overflow|maxParallel/);
  });

  it('docs/remote-gate.md le dit, et ne promet plus qu\'une porte attend', () => {
    const doc = lire('docs/remote-gate.md');
    expect(doc).toContain('## No gate waits for a gate slot (L768)');
    expect(doc).not.toMatch(/next gate waits/i);
    expect(lire('docs/config.md')).toContain('remote-gate.md#no-gate-waits-for-a-gate-slot-l768');
  });
});
