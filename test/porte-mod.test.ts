import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { porteDuMod, typesDuMod, versionDesTypes } from '../scripts/porte-mod.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
afterAll(cleanupTempDirs);

/** Un mod de test : son dossier et le dossier des mods que Claude Code a chargés (~/.claude/mods). */
function decor({ typesDuMod: chargé = true, typesLocaux = false, versionChargée = '', versionLocale = '' } = {}) {
  const entête = (v: string) => (v ? `// Written by Claude Code ${v}.\n// Claude Code function hooks\n` : '');
  const racine = tempDir();
  const dir = join(racine, 'plugins', 'cadence-hud');
  const mods = join(racine, 'mods');
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'cadence-hud' }));
  if (chargé) {
    mkdirSync(join(mods, 'cadence-hud', '.claude-plugin', 'types', 'claude-code'), { recursive: true });
    writeFileSync(join(mods, 'cadence-hud', '.claude-plugin', 'types', 'tsconfig.json'), '{}');
    writeFileSync(join(mods, 'cadence-hud', '.claude-plugin', 'types', 'claude-code', 'index.d.ts'), entête(versionChargée));
  }
  if (typesLocaux) {
    mkdirSync(join(dir, '.claude-plugin', 'types'), { recursive: true });
    writeFileSync(join(dir, '.claude-plugin', 'types', 'tsconfig.json'), '{"local":true}');
    if (versionLocale) {
      mkdirSync(join(dir, '.claude-plugin', 'types', 'claude-code'), { recursive: true });
      writeFileSync(join(dir, '.claude-plugin', 'types', 'claude-code', 'index.d.ts'), entête(versionLocale));
    }
  }
  return { dir, mods };
}

/** Un lanceur qui note les commandes et rend le code voulu pour chacune. */
function lanceur(codes: Record<string, number> = {}) {
  const appels: string[] = [];
  const run = (commande: string, args: string[]) => {
    const nom = [commande, ...args].join(' ');
    appels.push(nom);
    const code = Object.entries(codes).find(([k]) => nom.includes(k))?.[1] ?? 0;
    return { status: code, output: `sortie de ${nom}\n` };
  };
  return { run, appels };
}

describe('porte du mod cadence-hud (L417)', () => {
  it('R1 — la porte joue claude plugin test puis tsc -p sur le dossier du mod', () => {
    const { dir, mods } = decor();
    const { run, appels } = lanceur();
    const r = porteDuMod({ dir, mods, run });
    expect(r.ok).toBe(true);
    expect(appels).toHaveLength(2);
    expect(appels[0]).toBe(`claude plugin test ${dir}`);
    expect(appels[1]).toMatch(/tsc(\.js)? -p .*cadence-hud --noEmit$/);
  });

  it('R2 — les types générés absents du mod sont pris dans la copie que Claude Code a chargée', () => {
    const { dir, mods } = decor();
    expect(typesDuMod({ dir, mods })).toBe('copiés');
    expect(existsSync(join(dir, '.claude-plugin', 'types', 'tsconfig.json'))).toBe(true);
    expect(existsSync(join(dir, '.claude-plugin', 'types', 'claude-code', 'index.d.ts'))).toBe(true);
  });

  it('R2 — des types déjà là ne sont pas écrasés', () => {
    const { dir, mods } = decor({ typesLocaux: true });
    expect(typesDuMod({ dir, mods })).toBe('présents');
  });

  it('R2 (L888) — des types locaux écrits par une version plus ancienne que ceux du mod chargé sont remplacés', () => {
    const { dir, mods } = decor({ typesLocaux: true, versionLocale: '2.1.98', versionChargée: '2.1.332' });
    expect(typesDuMod({ dir, mods })).toBe('rafraîchis');
    expect(versionDesTypes(join(dir, '.claude-plugin', 'types'))).toBe('2.1.332');
    expect(readFileSync(join(dir, '.claude-plugin', 'types', 'tsconfig.json'), 'utf8')).toBe('{}');
  });

  it('R2 (L888) — des types locaux de même version ou plus récents, ou sans version lisible, restent', () => {
    for (const [versionLocale, versionChargée] of [['2.1.332', '2.1.332'], ['2.1.334', '2.1.332'], ['', '2.1.332'], ['2.1.300', '']]) {
      const { dir, mods } = decor({ typesLocaux: true, versionLocale, versionChargée });
      expect(typesDuMod({ dir, mods })).toBe('présents');
      expect(readFileSync(join(dir, '.claude-plugin', 'types', 'tsconfig.json'), 'utf8')).toBe('{"local":true}');
    }
  });

  it('R2 (L888) — la sortie de la porte nomme la version de Claude Code qui a écrit les types', () => {
    const { dir, mods } = decor({ versionChargée: '2.1.332' });
    const r = porteDuMod({ dir, mods, run: lanceur().run });
    expect(r.output).toContain('types du mod (copiés) : écrits par Claude Code 2.1.332');
  });

  it('R3 — sans types générés nulle part, la porte est rouge et le dit, jamais un tsc sauté', () => {
    const { dir, mods } = decor({ typesDuMod: false });
    const { run, appels } = lanceur();
    const r = porteDuMod({ dir, mods, run });
    expect(r.ok).toBe(false);
    expect(r.output).toMatch(/types générés/);
    expect(appels.some((a) => a.includes('tsc'))).toBe(false);
  });

  it('R4 — un claude plugin test rouge rend la porte rouge, et tsc est joué quand même', () => {
    const { dir, mods } = decor();
    const { run, appels } = lanceur({ 'plugin test': 1 });
    const r = porteDuMod({ dir, mods, run });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('sortie de claude plugin test');
    expect(appels).toHaveLength(2);
  });

  it('R4 — des erreurs de typage rendent la porte rouge avec leur sortie', () => {
    const { dir, mods } = decor();
    const { run } = lanceur({ tsc: 2 });
    const r = porteDuMod({ dir, mods, run });
    expect(r.ok).toBe(false);
    expect(r.output).toContain('tsc');
  });

  // La porte réelle : vitest exclut plugins/**, c'est ce test qui fait jouer le mod à la vague (cadence.yaml : porte.test).
  // Sur un runner de CI (CI posée : GitHub, où claude manque déjà, ou le rejeu de cadence release, HOME vide, L698 r1), les types générés du mod
  // vivent dans ~/.claude/mods de l'utilisateur, hors d'atteinte : la porte réelle se joue sur le poste, là où elle tournait déjà.
  const claudeDisponible = spawnSync('claude', ['--version'], { stdio: 'ignore' }).status === 0 && !process.env.CI;
  it.skipIf(!claudeDisponible)('R5 — le mod cadence-hud passe ses tests et son typage', () => {
    const r = porteDuMod({ dir: join(REPO, 'plugins', 'cadence-hud') });
    expect(r.output.split('\n').filter((l) => /error TS|\(fail\)/.test(l))).toEqual([]);
    expect(r.ok).toBe(true);
    // Délai : 300 s. Le 11-12 à 19 h 42, machine chargée (charge moyenne 70, plusieurs runs en même temps), la porte verte du mod (440 tests, tsc)
    // a mis 100 s jouée seule et dépassé 120 s dans la suite : le délai mesure la machine, pas le mod. Les assertions ne changent pas.
  }, 300_000);
});
