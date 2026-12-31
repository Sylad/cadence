import { join } from 'node:path';
import { beforeAll, describe, it, vi } from 'vitest';
import { BASE_L951 } from './budget-base.js';

// L1268 (revue du 19-12, défaut 1) : le geste nominal que le lot ouvre — écrire une hausse d'office dans le vrai v2/budget.json — ne doit rougir
// aucun cas de budget.test.ts. Ce fichier rejoue donc budget.test.ts EN ENTIER devant le vrai budget.json (et le vrai package.json) où ce geste a
// été fait, sans toucher aux fichiers : la lecture de ces deux chemins est remplacée, tout le reste (plan, sources, git) est réel.
// Scénarios de la revue (.cadence/revues/cadence-L1268.md du dossier developpeur) ; L1270 et L1271 sont deux lots ouverts du vrai .cadence/raf.yaml.
const v2 = join(import.meta.dirname, '..');
const fichierBudget = join(v2, 'budget.json');
const fichierPaquet = join(v2, '..', 'package.json');
const fichierPlan = join(v2, 'test', '..', '..', '.cadence', 'raf.yaml'); // le chemin que plans() de budget.test.ts lit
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
type Scenario = { budget: string; version: string; saute: boolean; publie?: string; notes?: string };
const scenarios: Record<string, Scenario> = {
  'un lot relève hooks de 40 lignes d\'office (revue Claude)':
    { budget: avecHausse('L1270', 'hooks', 40, versionReelle), version: versionReelle, saute: deja('L1270', 'hooks', versionReelle) },
  'un lot relève hooks d\'une ligne d\'office (revue Codex)':
    { budget: avecHausse('L1270', 'hooks', 1, versionReelle), version: versionReelle, saute: deja('L1270', 'hooks', versionReelle) },
  'une version mineure est publiée, puis un lot relève session d\'une ligne sous cette version':
    { budget: avecHausse('L1271', 'session', 1, suivante), version: suivante, saute: deja('L1271', 'session', suivante) },
};

// L1312 (revue du 31-12, défauts 1 et 3) : budget.test.ts doit aussi rester vert quand l'état en place avance sans défaut. `publie` : le budget au
// commit qui a publié la version du scénario (git simulé pour cette seule lecture) ; `notes` : des notes du lead mises en tête du vrai plan.
const apres = suivante.replace(/^(\d+)\.(\d+)\.\d+$/, (_, a: string, b: string) => `${a}.${Number(b) + 1}.0`);
/** Les lignes d'office que ce lot a déjà prises sur ce module dans le vrai budget.json : avec une de plus, au-delà de 150, le geste serait refusé. */
function pris(lot: string, module: string): number {
  let plafond = Object.assign({}, ...Object.values(BASE_L951).map((g) => g.modules))[module] as number, n = 0;
  for (const h of (JSON.parse(budgetReel) as { hausses: (Office & { budget: number })[] }).hausses.filter((x) => x.module === module)) {
    if (h.lot === lot && typeof h.raison === 'string') n += Math.max(h.budget - plafond, 0);
    plafond = Math.max(plafond, h.budget);
  }
  return n;
}
const sousSuivante = (lot: string, module: string) => ({ budget: avecHausse(lot, module, 1, suivante), version: suivante, publie: budgetReel, saute: pris(lot, module) >= 150 });
const releveAvant = avecHausse('L1271', 'session', 1, suivante);
const accordee = JSON.parse(budgetReel) as { noyau: Groupe; hausses: object[] };
accordee.noyau.modules.run += 200; accordee.noyau.total += 200;
accordee.hausses.push({ lot: 'L1312', module: 'run', budget: accordee.noyau.modules.run });
const notesL1312 = (JSON.parse(budgetReel) as { hausses: { lot: string; module: string; budget: number }[] }).hausses.filter((h) => h.lot === 'L1312')
  .map((h) => `      - { date: 2026-12-31, text: "budget ${h.module} ${h.budget}" }\n`).join('');
Object.assign(scenarios, {
  'un lot relève session d\'une ligne, puis la version suivante est publiée (L1312, défaut 1)':
    { budget: releveAvant, version: apres, publie: releveAvant, saute: pris('L1271', 'session') >= 150 },
  'une version est publiée, puis une correction de revue de L1312 relève run d\'une seconde ligne (L1312, défaut 3)': sousSuivante('L1312', 'run'),
  'une version est publiée, puis une correction de revue de L1312 relève hooks, qu\'il n\'avait pas relevé (L1312, défaut 3)': sousSuivante('L1312', 'hooks'),
  'le lead accorde par une note les hausses de L1312 (L1312, même cause : le plan avance aussi)':
    { budget: budgetReel, version: versionReelle, notes: `  - id: L1312\n    notes:\n${notesL1312}`, saute: false },
  'le lead accorde à L1312 une hausse de plus, écrite sans raison ni version (L951, même cause)':
    { budget: JSON.stringify(accordee), version: versionReelle, notes: `  - id: L1312\n    notes:\n      - { date: 2026-12-31, text: "budget run ${accordee.noyau.modules.run}" }\n`, saute: false },
} satisfies Record<string, Scenario>);

// Lu par budget.test.ts : dans ce rejeu, il ne mesure pas les lignes des modules (leur message porterait le budget et la version du scénario).
(globalThis as { rejeuBudgetL1268?: boolean }).rejeuBudgetL1268 = true;

let courant = scenarios[Object.keys(scenarios)[0]];
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>();
  const readFileSync = ((p: unknown, ...a: unknown[]) => {
    if (p === fichierBudget) return courant.budget;
    if (p === fichierPaquet) return JSON.stringify({ ...JSON.parse(fs.readFileSync(fichierPaquet, 'utf8')), version: courant.version });
    const lu = (fs.readFileSync as (...x: unknown[]) => unknown)(p, ...a);
    return p === fichierPlan && courant.notes ? courant.notes + String(lu) : lu;
  }) as typeof fs.readFileSync;
  return { ...fs, default: { ...fs, readFileSync }, readFileSync };
});
vi.mock('node:child_process', async (orig) => {
  const cp = await orig<typeof import('node:child_process')>();
  const execFileSync = ((f: string, a: string[], o: unknown) => {
    if (f === 'git' && courant.publie !== undefined) {
      if (a[0] === 'log') return 'publication\navant\n';
      if (a[1] === 'publication:package.json') return JSON.stringify({ version: courant.version });
      if (a[1] === 'avant:package.json') return JSON.stringify({ version: '0.0.0' });
      if (a[1] === 'publication:v2/budget.json') return courant.publie;
    }
    return (cp.execFileSync as (...x: unknown[]) => unknown)(f, a, o);
  }) as typeof cp.execFileSync;
  return { ...cp, default: { ...cp, execFileSync }, execFileSync };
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
