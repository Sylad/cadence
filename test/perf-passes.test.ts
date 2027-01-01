import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { tempDir } from './helpers.js';
import { run } from '../src/cli.js';

// Les passes de revue par lot visible. Verdicts, dates et commits : ceux du plan de cadence (.cadence/raf.yaml), lots L1011 (review et prior_reviews),
// L1290 (revue annulée) et L1171 (lot visible, une revue). L1011 et L1290 ne sont pas visibles au plan réel : le test les dit visibles pour les compter.

const v = (date: string, commit: string, verdict: string) => ({ date, commit, verdict });
const L1011 = {
  prior_reviews: [v('2026-12-10', '7988208d2', 'conforme relu par le lead le 10-12 : le dispositif (bras A-petit, doc, test) est conforme'),
    v('2026-12-12', 'b7c733c5d', 'non conforme : revue auto 102796a9 (.cadence/revues/cadence-L1011.md), reporté sur main b7c733c5'),
    v('2026-12-12', 'dbbab9c5a', 'non conforme : revue auto 72ddc156 (.cadence/revues/cadence-L1011.md), reporté sur main dbbab9c5')],
  review: v('2026-12-13', '046d6d40d', 'conforme par le lead (13-12) : code de t2 revu conforme (revue auto 57dd9411) ; la mesure A/B part en lot à part'),
};
const L1290 = {
  prior_reviews: [v('2026-12-12', '7224d4bda', 'annulé : report retiré de main par revert, effet net nul ; le lot reste à refaire')],
  review: v('2026-12-13', 'f034546d4', 'conforme : revue auto f58f325964484170115e05035615aba8463a975a (.cadence/revues/cadence-L1290.md), reporté sur main f034546d4'),
};
const L1171 = { review: v('2026-12-13', '7af883802', 'conforme : revue auto 4885f3961a03ebfbbc0354b53452fc8799bfaa7e (.cadence/revues/cadence-L1171.md), reporté sur main 150282685') };

const lot = (id: string, o: Record<string, unknown>) => ({ id, title: id, status: 'done', created: '2026-12-01', finished: '2026-12-13', visible: true, ...o });
async function perf(lots: object[], ...args: string[]): Promise<string> {
  const root = tempDir(), out: string[] = [];
  mkdirSync(join(root, '.cadence'));
  writeFileSync(join(root, '.cadence', 'raf.yaml'), stringify({ project: 'alpha', lots }));
  await run(['perf', ...args], { cwd: root, env: { RAF_TODAY: '2026-12-16' }, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-12-16T10:00:00') });
  return out.join('\n');
}
const json = async (lots: object[]) => JSON.parse(await perf(lots, '--json')).passesVisibles;

describe('cadence perf — passes de revue par lot visible', () => {
  it('compte les revues tranchées du plan, donne la médiane et nomme les lots au-delà de la cible de 2', async () => {
    const lots = [lot('L1011', L1011), lot('L1290', L1290), lot('L1171', L1171)];
    expect((await json(lots)).current).toMatchObject({ lots: 3, mediane: 1, cible: 2, auDela: [{ lot: 'L1011', passes: 4 }] });
    const t = await perf(lots);
    expect(t).toContain('Revues : passes par lot visible\n  passes de revue par lot visible : médiane 1 sur 3 lot(s) (précédente n/d ; cible 2 au plus)\n  au-delà de la cible : ');
    expect(t).toMatch(/au-delà de la cible : \S+:L1011, 4 passes/);
  });

  it('une médiane au-dessus de la cible porte ⚠', async () => {
    expect(await perf([lot('L1011', L1011), lot('L1171', L1171)])).toContain('⚠ passes de revue par lot visible : médiane 2,5 sur 2 lot(s)');
  });

  it('un lot non visible, ouvert, sans revue ou terminé hors de la fenêtre ne compte pas ; sans aucun lot, pas de section', async () => {
    const lots = [lot('L1', { ...L1011, visible: false }), lot('L2', { ...L1011, status: 'doing', finished: undefined }), lot('L3', {}), lot('L4', { ...L1011, finished: '2026-11-01' })];
    expect((await json(lots)).current).toEqual({ lots: 0, mediane: null, cible: 2, auDela: [] });
    expect(await perf(lots)).not.toContain('passes par lot visible');
  });

  it('la fenêtre précédente est comptée à part', async () => {
    expect(await perf([lot('L1171', { ...L1171, finished: '2026-12-08' })])).toContain('médiane n/d sur 0 lot(s) (précédente 1 ; cible 2 au plus)');
  });
});
