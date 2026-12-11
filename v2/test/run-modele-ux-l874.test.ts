// L874 : l'escalade Fable de cadence run (L726) compte aussi les revues UX (`raf ux`) et les passes de correction qu'elles ouvrent. Vécu le 25-11 sur
// blue-fleet L6 : UX r1 et r2 non conformes posées par raf ux, 4e passe de correction, run 20261125175348-2173456 resté sur « Opus (par défaut) » —
// le run ne lisait que la revue de code (`review`) du plan, jamais `ux`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { modeleDeDepart, revueDuPlan, type Revue } from '../src/run/escalade.js';
import { PLAN_EN_ATTENTE } from '../../scripts/arbre-non-commite.mjs';
import { commite, depot, fauxClaude, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

/** L1140 r2 : une revue en attente porte l'heure locale où elle a été tapée (ici 12:00 UTC). */
const MIDI = ((d) => `${`${d.getHours()}`.padStart(2, '0')}:${`${d.getMinutes()}`.padStart(2, '0')}`)(new Date('2026-11-14T12:00:00.000Z'));

type Appels = { args: string[]; env: NodeJS.ProcessEnv }[];
const modeles = (a: Appels) => a.map((x) => x.args[x.args.indexOf('--model') + 1]);
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
/** Faux raf : `raf list --json` rend le lot L1 avec sa revue de code et sa revue UX (champ `ux`, sans commit, comme `raf ux` l'écrit). */
function fauxRaf(p: { review?: Revue; ux?: Revue } = {}): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify([{ id: 'L1', status: 'doing', ...p }]))});\n`);
  return f;
}
// Les deux revues UX de blue-fleet L6, le même jour.
const UX1: Revue = { date: '2026-11-25', verdict: 'non conforme : le bouton déborde à 390' };
const UX2: Revue = { date: '2026-11-25', verdict: 'non conforme : contraste du libellé insuffisant' };
const UX_OK: Revue = { date: '2026-11-25', verdict: 'conforme' };
const NC_CODE: Revue = { date: '2026-11-24', verdict: 'non conforme : test manquant', commit: 'aaa' };

describe('cadence run : revues UX comptées pour l\'escalade (L874)', () => {
  let t = Date.parse('2026-11-25T12:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const minute = () => vi.setSystemTime((t += 60_000));

  it('cas blue-fleet L6 : deux raf ux non conformes → la passe suivante part en Fable et la ligne de lancement le dit', () => {
    const repo = depot('exit 0'), appels: Appels = [];
    const run = (raf: string, out = (_: string) => {}) => { minute(); return executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: fauxClaude([commite(`f${appels.length}.txt`)], appels), out }); };
    expect(run(fauxRaf()).etat).toBe('integre'); // travail
    const b = run(fauxRaf({ ux: UX1 })); // relancé après UX r1 : correction 1 (après revue), opus
    expect(relire(b)).toMatchObject({ etat: 'integre', modele: 'opus', correction_revue: true, revue_ux: { ...UX1, ux: true } });
    const { l, out } = io(), c = run(fauxRaf({ ux: UX2 }), out);
    const raison = '2 revues non conformes du lot L1 (2026-11-25 UX, 2026-11-25 UX)';
    expect(relire(c)).toMatchObject({ etat: 'integre', modele: 'fable', modele_raison: raison, correction_revue: true, corrections_avant: 1 });
    expect(l[0]).toContain(`session Fable (${raison}) en mode leger`);
    expect(modeles(appels)).toEqual(['opus', 'opus', 'fable']);
    expect(relire(c).passes).toEqual([{ quoi: 'correction 2 (après revue)', modele: 'fable', raison }]);
  });

  it('une revue UX puis une revue de code non conformes : deux revues, Fable ; l\'UX conforme posée ensuite ne retire pas l\'UX déjà vue par un run', () => {
    const repo = depot(), appels: Appels = [];
    // travail rouge puis corrigé (correction 1) ; relance sur UX r1 (correction 2, opus) ; relance sur la revue de code non conforme, l'UX devenue conforme
    minute(); expect(executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf(), exec: fauxClaude([commite('a.txt'), commite('fait.txt')], appels), out: () => {} }).etat).toBe('integre');
    const { l, out } = io();
    minute(); const c = executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf({ ux: UX1 }), exec: fauxClaude([commite('c.txt')], appels), out });
    expect(relire(c)).toMatchObject({ etat: 'integre', modele: 'opus', correction_revue: true, corrections_avant: 1 });
    minute(); const d = executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf({ ux: UX_OK, review: NC_CODE }), exec: fauxClaude([commite('d.txt')], appels), out });
    // UX r1 (vue par c) puis la revue de code : deux revues non conformes distinctes, la conforme ne retire pas UX1 déjà comptée
    expect(relire(d)).toMatchObject({ modele: 'fable', modele_raison: '2 revues non conformes du lot L1 (2026-11-25 UX, 2026-11-24)' });
    expect(l[0]).toContain('session Opus (par défaut)');
  });

  it('modeleDeDepart : une UX non conforme neuve après un run intégré est une correction ; à la 3e passe, Fable', () => {
    const runs = [{ id: 'a', repo: 'r', lot: 'L1', etat: 'integre', debut: '1', corrections: [{}, {}] }];
    const d = modeleDeDepart({ modele: 'opus', raison: 'par défaut' }, 'L1', runs, { ux: { ...UX1, ux: true } });
    expect([d.modele, d.raison, d.correctionRevue, d.correctionsAvant]).toEqual(['fable', '3e passe de correction du lot L1', true, 2]);
    // revue L874 : une UX n'a ni commit ni heure ; la même « non conforme » encore au plan après un run intégré qui l'a vue porte sur l'état qu'il a
    // laissé : c'est une revue de plus (avant : comptée une fois par son texte, jamais de Fable sur deux « non conforme » identiques)
    const vue = [{ ...runs[0], revue_ux: { ...UX1, ux: true as const } }];
    expect(modeleDeDepart({ modele: 'opus', raison: 'par défaut' }, 'L1', vue, { ux: { ...UX1, ux: true } }).modele).toBe('fable');
  });

  it('revue L874 — deux « non conforme » identiques séparés par un run intégré sont deux revues UX (Fable) ; une relance sans run intégré entre eux, une seule', () => {
    const NC: Revue = { date: '2026-11-25', verdict: 'non conforme', ux: true };
    const choisi = { modele: 'opus', raison: 'par défaut' };
    const travail = { id: 'a', repo: 'r', lot: 'L1', etat: 'integre', debut: '1' };
    // b a corrigé la 1re « non conforme » et s'est intégré ; la 2e, même texte, même jour, porte sur l'état laissé par b
    const corrige = [travail, { id: 'b', repo: 'r', lot: 'L1', etat: 'integre', debut: '2', correction_revue: true, revue_ux: NC }];
    const d = modeleDeDepart(choisi, 'L1', corrige, { ux: NC });
    expect([d.modele, d.raison, d.correctionRevue]).toEqual(['fable', '2 revues non conformes du lot L1 (2026-11-25 UX, 2026-11-25 UX)', true]);
    // b rendu sur porte rouge, sans intégration : la relance voit la même revue, qui compte une fois
    const rendu = [travail, { ...corrige[1], etat: 'porte-rouge' }];
    const e = modeleDeDepart(choisi, 'L1', rendu, { ux: NC });
    expect([e.modele, e.correctionRevue]).toEqual(['opus', true]);
  });

  it('revueDuPlan lit le champ ux du plan et les raf ux mises en attente ; une UX conforme en attente remplace les UX d\'avant', () => {
    const repo = dossierTemp('plan-');
    expect(revueDuPlan(repo, 'L1', fauxRaf({ ux: UX1, review: NC_CODE }))).toEqual({ revue: NC_CODE, ux: { ...UX1, ux: true } });
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    const ecrire = (argvs: string[][]) => writeFileSync(join(repo, PLAN_EN_ATTENTE),
      stringify(argvs.map((argv) => ({ date: '2026-11-25T12:00:00.000Z', tenu: 'cadence run 20261125-1 (L9)', argv }))));
    ecrire([['ux', 'L1', UX2.verdict], ['ux', 'L2', 'non conforme : autre lot']]);
    expect(revueDuPlan(repo, 'L1', fauxRaf({ ux: UX1 }))).toEqual({ ux: { ...UX2, en_attente: true, time: MIDI, ux: true }, precedentes: [{ ...UX1, ux: true }] });
    ecrire([['ux', 'L1', UX2.verdict], ['ux', 'L1', 'conforme']]);
    expect(revueDuPlan(repo, 'L1', fauxRaf({ ux: UX1 }))).toEqual({ ux: { date: '2026-11-25', verdict: 'conforme', en_attente: true, time: MIDI, ux: true } });
  });
});
