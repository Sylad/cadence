import { join } from 'node:path';
import { beforeAll, describe, it, vi } from 'vitest';

// L1268 (revue du 19-12, défaut 1) : le geste nominal que le lot ouvre — écrire une hausse d'office dans le vrai v2/budget.json — ne doit rougir
// aucun cas de budget.test.ts. Ce fichier rejoue donc budget.test.ts EN ENTIER devant le vrai budget.json (et le vrai package.json) où ce geste a
// été fait, sans toucher aux fichiers : la lecture de ces deux chemins est remplacée, tout le reste (plan, sources, git) est réel.
// Scénarios de la revue (.cadence/revues/cadence-L1268.md du dossier developpeur) ; L1270 et L1271 sont deux lots ouverts du vrai .cadence/raf.yaml.
const v2 = join(import.meta.dirname, '..');
const fichierBudget = join(v2, 'budget.json');
const fichierPaquet = join(v2, '..', 'package.json');
const reel = await vi.importActual<typeof import('node:fs')>('node:fs');
const budgetReel = reel.readFileSync(fichierBudget, 'utf8');
const versionReelle = (JSON.parse(reel.readFileSync(fichierPaquet, 'utf8')) as { version: string }).version;

type Groupe = { total: number; modules: Record<string, number> };
/** Le vrai budget.json après la hausse d'office que dicte depassement() : l'entrée dans « hausses », le module et le total de son groupe relevés. */
function avecHausse(lot: string, module: string, ecart: number, version: string): string {
  const b = JSON.parse(budgetReel) as Record<string, Groupe> & { hausses: object[] };
  const g = Object.values(b).find((x): x is Groupe => !Array.isArray(x) && module in x.modules)!;
  g.modules[module] += ecart;
  g.total += ecart;
  b.hausses.push({ lot, module, budget: g.modules[module], raison: 'trace du hook', version });
  return JSON.stringify(b);
}
const suivante = versionReelle.replace(/^(\d+)\.(\d+)\.\d+$/, (_, a: string, b: string) => `${a}.${Number(b) + 1}.0`);
// Garde contre un rouge à tort : la hausse du scénario s'empile sur le vrai budget.json. Si celui-ci porte déjà une hausse d'office (champ « raison »)
// sous la version du scénario (elle compte dans les 300) ou du même lot sur le même module (elle compte dans ses +150, quelle que soit sa version),
// le geste est fait pour de bon et budget.test.ts le joue en direct : le scénario est sauté, et dit.
type Office = { lot: string; module: string; raison?: string; version?: string };
const dOffice = (JSON.parse(budgetReel) as { hausses: Office[] }).hausses.filter((h) => typeof h.raison === 'string');
const deja = (lot: string, module: string, version: string) => dOffice.some((h) => h.version === version || (h.lot === lot && h.module === module));
const scenarios: Record<string, { budget: string; version: string; saute: boolean }> = {
  'un lot relève hooks de 40 lignes d\'office (revue Claude)':
    { budget: avecHausse('L1270', 'hooks', 40, versionReelle), version: versionReelle, saute: deja('L1270', 'hooks', versionReelle) },
  'un lot relève hooks d\'une ligne d\'office (revue Codex)':
    { budget: avecHausse('L1270', 'hooks', 1, versionReelle), version: versionReelle, saute: deja('L1270', 'hooks', versionReelle) },
  'une version mineure est publiée, puis un lot relève session d\'une ligne sous cette version':
    { budget: avecHausse('L1271', 'session', 1, suivante), version: suivante, saute: deja('L1271', 'session', suivante) },
};

// Lu par budget.test.ts : dans ce rejeu, il ne mesure pas les lignes des modules (leur message porterait le budget et la version du scénario).
(globalThis as { rejeuBudgetL1268?: boolean }).rejeuBudgetL1268 = true;

let courant = scenarios[Object.keys(scenarios)[0]];
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>();
  const readFileSync = ((p: unknown, ...a: unknown[]) => {
    if (p === fichierBudget) return courant.budget;
    if (p === fichierPaquet) return JSON.stringify({ ...JSON.parse(fs.readFileSync(fichierPaquet, 'utf8')), version: courant.version });
    return (fs.readFileSync as (...x: unknown[]) => unknown)(p, ...a);
  }) as typeof fs.readFileSync;
  return { ...fs, default: { ...fs, readFileSync }, readFileSync };
});

for (const [nom, s] of Object.entries(scenarios)) {
  if (s.saute) { describe.skip(`${nom} : sauté, le vrai v2/budget.json porte déjà une hausse d'office sous cette version ou de ce lot sur ce module (budget.test.ts la joue en direct)`, () => { it('sauté', () => {}); }); continue; }
  describe(`budget.test.ts rejoué après le geste nominal : ${nom}`, async () => {
    beforeAll(() => { courant = s; });
    courant = s;
    vi.resetModules();
    await import('./budget.test.js');
  });
}
