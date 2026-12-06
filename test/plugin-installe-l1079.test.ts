import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// L1079 : le cache ~/.claude/plugins/cache/cadence/cadence/<version> recevait tout le dépôt (node_modules, .cadence, docs, test,
// v2 : ~150 Mo par version) parce que le plugin cadence avait la source « ./ » dans la place de marché. Claude Code copie le
// dossier source entier dans le cache, en suivant les liens symboliques : le plugin vit donc dans plugins/cadence/, qui ne
// tient que des liens vers ce qu'il charge (skills, agents, hooks, plugin.json) et la licence.
const racine = resolve(import.meta.dirname, '..');
const DOSSIER = 'plugins/cadence';
const LIENS: Record<string, string> = {
  '.claude-plugin/plugin.json': '.claude-plugin/plugin.json',
  skills: 'skills',
  agents: 'agents',
  hooks: 'hooks',
  LICENSE: 'LICENSE',
  NOTICE: 'NOTICE',
};

const marketplace = JSON.parse(readFileSync(join(racine, '.claude-plugin/marketplace.json'), 'utf8')) as { plugins: { name: string; source: string }[] };

function taille(chemin: string): number {
  const s = statSync(chemin); // suit les liens, comme la copie de Claude Code
  if (!s.isDirectory()) return s.size;
  return readdirSync(chemin).reduce((t, n) => t + taille(join(chemin, n)), 0);
}

function contenu(chemin: string, prefixe = ''): string[] {
  return readdirSync(chemin).flatMap((n) => {
    const rel = prefixe ? `${prefixe}/${n}` : n;
    return statSync(join(chemin, n)).isDirectory() ? [`${rel}/`, ...contenu(join(chemin, n), rel)] : [rel];
  });
}

describe('L1079 — le plugin installé ne contient que ce qu’il charge', () => {
  it('R1 — la place de marché sert le plugin cadence depuis plugins/cadence, plus depuis la racine du dépôt', () => {
    expect(marketplace.plugins.find((p) => p.name === 'cadence')?.source).toBe(`./${DOSSIER}`);
  });

  it('R2 — plugins/cadence ne tient que des liens relatifs vers les fichiers de la racine, versionnés comme liens', () => {
    const entrees = [...readdirSync(join(racine, DOSSIER)).filter((n) => n !== '.claude-plugin'),
      ...readdirSync(join(racine, DOSSIER, '.claude-plugin')).map((n) => `.claude-plugin/${n}`)];
    expect(entrees.sort()).toEqual(Object.keys(LIENS).sort());
    for (const [lien, cible] of Object.entries(LIENS)) {
      const chemin = join(racine, DOSSIER, lien);
      expect(lstatSync(chemin).isSymbolicLink(), lien).toBe(true);
      expect(readlinkSync(chemin).startsWith('../'), `${lien} : lien relatif`).toBe(true);
      expect(realpathSync(chemin)).toBe(realpathSync(join(racine, cible)));
    }
    // mode 120000 : un clone (la place de marché GitHub) recrée les liens au lieu d'un fichier texte
    const index = execFileSync('git', ['ls-files', '-s', '--', DOSSIER], { cwd: racine, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    expect(index.map((l) => l.split(/\s+/)[0])).toEqual(index.map(() => '120000'));
    expect(index.map((l) => l.split('\t')[1]).sort()).toEqual(Object.keys(LIENS).map((k) => `${DOSSIER}/${k}`).sort());
  });

  it('R3 — ce que le cache recevra pèse moins de 20 Mo, sans node_modules, dist, docs, test ni .cadence', () => {
    const fichiers = contenu(join(racine, DOSSIER));
    for (const d of ['node_modules', 'dist', 'docs', 'test', 'evals', 'v2', '.cadence', 'src']) {
      expect(fichiers.some((f) => f.split('/').includes(d)), d).toBe(false);
    }
    expect(taille(join(racine, DOSSIER))).toBeLessThan(20 * 1024 * 1024);
  });

  it('R4 — skills, agents et hooks n’appellent aucun fichier du plugin hors de lui : les hooks appellent la CLI du PATH', () => {
    const hooks = readFileSync(join(racine, DOSSIER, 'hooks/hooks.json'), 'utf8');
    const commandes = [...hooks.matchAll(/"command":\s*"([^"]*)"/g)].map((m) => m[1]);
    expect(commandes.length).toBeGreaterThan(0);
    for (const c of commandes) expect(c, c).toMatch(/^command -v cadence2? >\/dev\/null 2>&1 && /);
    const textes = [...contenu(join(racine, DOSSIER, 'skills')).map((f) => `skills/${f}`), ...contenu(join(racine, DOSSIER, 'agents')).map((f) => `agents/${f}`)]
      .filter((f) => f.endsWith('.md')).map((f) => readFileSync(join(racine, DOSSIER, f), 'utf8'));
    for (const t of [hooks, ...textes]) expect(t).not.toContain('CLAUDE_PLUGIN_ROOT');
  });
});
