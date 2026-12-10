import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';

// L1047 (suite de L1045 et L1046) : les entrées et le projet de production de knip.json portent le suffixe `!` de knip.
// `bin/*.js` charge le CLI par `../dist/…`, que knip ne relie pas à `src/` : un module chargé ainsi et absent des entrées de
// production fait sortir tout son sous-arbre « inutilisé » sous `knip --production` (vécu : les 9 fichiers de src/salle/).
const REPO = join(import.meta.dirname, '..');
const knip = JSON.parse(readFileSync(join(REPO, 'knip.json'), 'utf8')) as { entry: string[]; project: string[] };
const production = (motifs: string[]) => motifs.filter((m) => m.endsWith('!')).map((m) => m.slice(0, -1));

/** Les modules de src/ que bin/*.js charge par dist/ (import statique ou dynamique), v2 exclu (paquet à part). */
export function chargesParDist(sources: string[]): string[] {
  const vus = new Set<string>();
  for (const s of sources) for (const [, p] of s.matchAll(/(?:from\s+|import\()\s*['"]\.\.\/dist\/([^'"]+)\.js['"]/g)) vus.add(`src/${p}.ts`);
  return [...vus].sort();
}

const declare = (fichier: string, motifs: string[]) => motifs.some((m) => m === fichier || matchesGlob(fichier, m));

describe('L1047 — knip.json : entrées de production', () => {
  it('src/, scripts/ et bin/ sont de production (suffixe !) à l\'entrée comme au projet ; test/ ne l\'est pas', () => {
    for (const motifs of [knip.entry, knip.project]) {
      expect(motifs.filter((m) => /^(src|scripts|bin)\//.test(m) && !m.endsWith('!'))).toEqual([]);
      expect(motifs.filter((m) => m.startsWith('test/') && m.endsWith('!'))).toEqual([]);
    }
  });

  it('chaque module que bin/*.js charge par dist/ est une entrée de production', () => {
    const bins = readdirSync(join(REPO, 'bin')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(REPO, 'bin', f), 'utf8'));
    const charges = chargesParDist(bins);
    expect(charges).toContain('src/salle/salle-commande.ts');
    expect(charges.filter((f) => !declare(f, production(knip.entry)))).toEqual([]);
  });

  it('le relevé des chargements et la déclaration ne confondent pas deux cas voisins', () => {
    expect(chargesParDist([
      "import { run } from '../dist/cli.js';",
      "const a = await import('../dist/salle/salle-commande.js');",
      "const b = await import('../v2/dist/cli.js');",
    ])).toEqual(['src/cli.ts', 'src/salle/salle-commande.ts']);
    // une entrée sans `!` n'est pas de production ; un motif qui couvre le fichier l'est
    expect(declare('src/salle/salle-commande.ts', production(['src/salle/salle-commande.ts']))).toBe(false);
    expect(declare('src/salle/salle-commande.ts', production(['src/salle/*.ts!']))).toBe(true);
    expect(declare('src/salle/salle-commande.ts', production(['src/salle/salle-config.ts!']))).toBe(false);
  });
});
