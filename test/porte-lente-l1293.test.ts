// L1293 : `cadence lead tour` dit en une ligne qu'un projet aux portes complètes lentes (médiane au-delà de 5 min, au moins 5 portes) n'a pas run.fastGate.
// Les durées sont celles des états de cadence run lus le 30-12-2026 dans developpeur/.cadence-run (portes[].duree_s) : avatar-pandora (7 portes, vertes),
// alfred (10, rouges), cluster-sante (10, 4,8 min de médiane), fonds-ecran (11 portes de quelques secondes).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { slowGateField, slowGateText } from '../src/porte/porte-lente.js';
import { git } from './session-harness.js';
import { tempDir } from './helpers.js';

const PANDORA = [1187.2, 1162.8, 1223.4, 1475.7, 1331, 1317.9, 1307.8];
const ALFRED = [789.6, 707, 736, 709.2, 1247.2, 1497.3, 1177.2, 1333.7, 966.6, 1491];
const CLUSTER = [189, 286.2, 280, 292.9, 279.4, 240.1, 287.7, 311.6, 331.6, 439.4];
const FONDS = [7.8, 6.6, 6.3, 6.8, 7.3, 7.7, 9.8, 7.4, 7.3, 7.6, 7.1];
const VITEST = 'porte:\n  test: npx vitest run\n';

const fileHome = process.env.CADENCE_HOME;
beforeEach(() => { process.env.CADENCE_HOME = tempDir(); });
afterEach(() => { if (fileHome === undefined) delete process.env.CADENCE_HOME; else process.env.CADENCE_HOME = fileHome; });

type Porte = { ciblee?: unknown; ok?: boolean; duree_s?: unknown } | null;
const completes = (s: number[], ok = true): Porte[] => s.map((duree_s) => ({ ciblee: false, ok, duree_s }));

/** Un dossier de projets : dépôt git, plan d'un lot, cadence.yaml donné, et un état de run par porte dans `.cadence-run` (forme de v2/src/run/run.ts, Etat). */
function parentAvec(projets: Record<string, { config: string; portes: Porte[] }>) {
  const parent = tempDir(), dir = (n: string) => join(parent, n);
  mkdirSync(join(parent, '.cadence-run'));
  for (const [nom, p] of Object.entries(projets)) {
    mkdirSync(dir(nom));
    git(dir(nom), 'init', '-q', '-b', 'main');
    for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 'T'], ['commit.gpgsign', 'false']]) git(dir(nom), 'config', k!, v!);
    const plan = Plan.create(join(dir(nom), '.cadence/raf.yaml'), nom, 'L', '2026-12-01');
    plan.add('un', '2026-12-30', { estimate: 1 });
    plan.save();
    writeFileSync(join(dir(nom), 'cadence.yaml'), p.config);
    git(dir(nom), 'add', '-A');
    git(dir(nom), 'commit', '-qm', 'chore: plan');
    p.portes.forEach((porte, i) => {
      const id = `cadence-2026122${i % 10}100000-${nom}${i}`;
      const etat = { id, repo: dir(nom), etat: 'integre', debut: `2026-12-2${i % 10}T10:00:00.000Z`, portes: [porte] };
      writeFileSync(join(parent, '.cadence-run', `${id}.json`), JSON.stringify(etat));
    });
  }
  return { parent, dir };
}
const champ = (config: string, portes: Porte[]) => slowGateField(parentAvec({ p: { config, portes } }).dir('p')).slowGate;
async function tour(cwd: string, ...args: string[]) {
  const out: string[] = [];
  const io = { cwd, env: { RAF_TODAY: '2026-12-30' }, out: (l: string) => out.push(l), err: () => {}, now: () => new Date('2026-12-30T10:00:00') };
  expect(await run(['lead', 'tour', ...args], io)).toBe(0);
  return out;
}

describe('lead tour — portes lentes sans run.fastGate (L1293)', () => {
  it('une ligne par projet lent sans la clé ; rien pour celui qui la déclare, ni pour des portes courtes', async () => {
    const { parent } = parentAvec({
      pandora: { config: VITEST, portes: completes(PANDORA) },
      declare: { config: `${VITEST}run:\n  fastGate: true\n`, portes: completes(PANDORA) },
      cluster: { config: VITEST, portes: completes(CLUSTER) },
      fonds: { config: VITEST, portes: completes(FONDS) },
    });
    const lignes = await tour(parent), lentes = lignes.filter((l) => l.includes('porte lente'));
    expect(lentes).toEqual(['pandora · porte lente sans porte rapide : 21,8 min de médiane sur 7 portes complètes, run.fastGate n\'est pas déclaré · '
      + 'à ajouter sous run: dans cadence.yaml : `fastGate: true` · docs/config.md']);
    const rows = JSON.parse((await tour(parent, '--json')).join('\n')) as { project: string; slowGate?: unknown }[];
    expect(rows.find((r) => r.project === 'pandora')!.slowGate).toEqual({ gates: 7, medianSeconds: 1307.8, derivable: true });
    expect(rows.filter((r) => r.slowGate).map((r) => r.project)).toEqual(['pandora']);
  });

  it('le geste conseillé, appliqué tel quel, fait taire la ligne', async () => {
    const { parent, dir } = parentAvec({ pandora: { config: `${VITEST}run:\n  purgeAfterDays: 3\n`, portes: completes(PANDORA) } });
    const ligne = (await tour(parent)).find((l) => l.includes('porte lente'))!;
    const cle = /sous run: dans cadence\.yaml : `([^`]+)`/.exec(ligne)![1]!;
    writeFileSync(join(dir('pandora'), 'cadence.yaml'), `${VITEST}run:\n  purgeAfterDays: 3\n  ${cle}\n`);
    expect((await tour(parent)).filter((l) => l.includes('porte lente'))).toEqual([]);
  });

  it('une commande de tests d\'où rien ne se dérive : la ligne demande run.fastGate.command ; son exemple est accepté', () => {
    const { dir } = parentAvec({ p: { config: 'porte:\n  test: npm test\n', portes: completes(ALFRED, false) } });
    const g = slowGateField(dir('p')).slowGate!;
    expect(g).toEqual({ gates: 10, medianSeconds: (966.6 + 1177.2) / 2, derivable: false });
    expect(slowGateText(g)).not.toContain('fastGate: true'); // refusé par la porte pour cette commande
    const exemple = /par exemple `([^`]+)`/.exec(slowGateText(g))![1]!;
    writeFileSync(join(dir('p'), 'cadence.yaml'), `porte:\n  test: npm test\nrun:\n  fastGate:\n    command: ${exemple}\n`);
    expect(slowGateField(dir('p'))).toEqual({});
  });

  it('bornes : 5 portes et plus de 5 min ; 4 portes, ou 5 min pile, ne disent rien', () => {
    expect(champ(VITEST, completes(PANDORA.slice(0, 5)))).toMatchObject({ gates: 5 });
    expect(champ(VITEST, completes(PANDORA.slice(0, 4)))).toBeUndefined();
    expect(champ(VITEST, completes([300, 300, 300, 300, 300]))).toBeUndefined();
    expect(champ(VITEST, completes([300.1, 300.1, 300.1, 300.1, 300.1]))).toMatchObject({ medianSeconds: 300.1 });
    expect(champ(VITEST, [])).toBeUndefined();
  });

  it('seules comptent les portes dites complètes et mesurées : ciblée, sans portée écrite, ou sans durée, elles sont écartées', () => {
    const quatre = completes(PANDORA.slice(0, 4));
    for (const autre of [{ ciblee: true, ok: true, duree_s: 1200 }, { ok: true, duree_s: 1200 }, { ciblee: false, ok: true },
      { ciblee: false, duree_s: '1200' }, null]) {
      expect(champ(VITEST, [...quatre, autre]), JSON.stringify(autre)).toBeUndefined();
    }
  });

  it('clé à false : comme absente ; clé mal formée ou cadence.yaml illisible : rien n\'est dit de travers', () => {
    expect(champ(`${VITEST}run:\n  fastGate: false\n`, completes(PANDORA))).toBeDefined();
    expect(champ(`${VITEST}run:\n  fastGate: oui\n`, completes(PANDORA))).toBeUndefined();
    expect(champ('porte: [\n', completes(PANDORA))).toBeUndefined();
  });

  it('porte refusée sous son ancien nom orchestrate: : rien, le tour dit déjà « porte refusée » et `cadence migrate`', () => {
    expect(champ('orchestrate:\n  test: npx vitest run\n', completes(PANDORA))).toBeUndefined();
    expect(champ(`${VITEST}orchestrate:\n  test: npx vitest run\n`, completes(PANDORA))).toBeUndefined();
  });

  it('docs/lead.md et docs/config.md décrivent la ligne', () => {
    for (const f of ['docs/lead.md', 'docs/config.md']) expect(readFileSync(join(import.meta.dirname, '..', f), 'utf8'), f).toContain('porte lente sans porte rapide');
  });
});
