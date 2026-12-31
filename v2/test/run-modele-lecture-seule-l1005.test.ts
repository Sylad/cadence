// L1005 : l'escalade Fable de cadence run (L726) sur un plan en lecture seule. Vécu le 02-12 sur maritime UXW-4 : deux revues non conformes notées
// avec l'outil du projet (scripts/raf.py note, pas raf review), le plan n'a donc ni `review` ni `ux` ; la 3e passe est partie en « Opus (par défaut) »
// et le lead a dû passer --modele fable à la 4e. Sur un tel plan, chaque run du lot relancé après un run intégré est une passe de correction.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { modeleDeDepart, revueDuPlan } from '../src/run/escalade.js';
import { FORMAT_KEYS, planEnLectureSeule } from '../../scripts/plan-lecture-seule.mjs';
import { commite, depot, fauxClaude, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

type Appels = { args: string[]; env: NodeJS.ProcessEnv }[];
const modeles = (a: Appels) => a.map((x) => x.args[x.args.indexOf('--model') + 1]);
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
/** Faux raf : `raf list --json` rend le lot L1 sans revue, comme un plan d'un autre outil où les revues sont des notes. */
function fauxRaf(): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify([{ id: 'L1', status: 'doing' }]))});\n`);
  return f;
}
/** Le cadence.yaml d'un dépôt dont le plan est tenu par un autre outil (clé `lots` sous `plan:`, comme maritime). */
function lectureSeule(repo: string): void {
  writeFileSync(join(repo, 'cadence.yaml'), `${readFileSync(join(repo, 'cadence.yaml'), 'utf8')}plan:\n  path: ROADMAP.yaml\n  lots: items\n`);
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'plan tenu par un autre outil'], { cwd: repo });
}
const choisi = { modele: 'opus', raison: 'par défaut' };
const integre = (id: string, debut: string) => ({ id, repo: 'r', lot: 'L1', etat: 'integre', debut });

describe('cadence run : escalade Fable sur un plan en lecture seule (L1005)', () => {
  let t = Date.parse('2026-12-02T12:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const minute = () => vi.setSystemTime((t += 60_000));

  it('cas maritime UXW-4 : deux runs intégrés relancés sans raf review → la 3e passe part en Fable d\'office, dit au lancement', () => {
    const repo = depot('exit 0'), appels: Appels = [], raf = fauxRaf();
    lectureSeule(repo);
    const run = (out = (_: string) => {}) => { minute(); return executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: fauxClaude([commite(`f${appels.length}.txt`)], appels), out }); };
    const a = relire(run());
    expect([a.etat, a.modele, a.correction_revue]).toEqual(['integre', 'opus', undefined]); // travail
    expect(relire(run())).toMatchObject({ etat: 'integre', modele: 'opus', correction_revue: true }); // relancé après une revue notée : correction 1
    const { l, out } = io(), c = run(out);
    const raison = '3e passe du lot L1, plan en lecture seule : 2 runs intégrés relancés';
    expect(relire(c)).toMatchObject({ etat: 'integre', modele: 'fable', modele_raison: raison, correction_revue: true, corrections_avant: 1 });
    expect(l[0]).toContain(`session Fable (${raison}) en mode leger`);
    expect(modeles(appels)).toEqual(['opus', 'opus', 'fable']);
    expect(relire(c).passes).toEqual([{ quoi: 'correction 2 (après revue)', modele: 'fable', raison }]);
  });

  it('le même dépôt avec un plan de raf : deux runs intégrés sans revue ne sont pas des corrections, la 3e passe reste sur Opus (règle L726 inchangée)', () => {
    const repo = depot('exit 0'), appels: Appels = [], raf = fauxRaf();
    for (let i = 0; i < 3; i++) { minute(); executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: fauxClaude([commite(`f${i}.txt`)], appels), out: () => {} }); }
    expect(modeles(appels)).toEqual(['opus', 'opus', 'opus']);
  });

  it('modeleDeDepart : seuls les runs intégrés comptent ; un run rendu (porte rouge, quota) entre deux n\'est pas une passe', () => {
    const plan = { lectureSeule: true };
    expect(modeleDeDepart(choisi, 'L1', [], plan)).toMatchObject({ modele: 'opus', correctionRevue: false });
    expect(modeleDeDepart(choisi, 'L1', [integre('a', '1')], plan)).toMatchObject({ modele: 'opus', correctionRevue: true });
    const rendu = { id: 'b', repo: 'r', lot: 'L1', etat: 'porte-rouge', debut: '2' };
    expect(modeleDeDepart(choisi, 'L1', [integre('a', '1'), rendu], plan).modele).toBe('opus');
    expect(modeleDeDepart(choisi, 'L1', [integre('a', '1'), rendu, integre('c', '3')], plan)).toMatchObject({ modele: 'fable', raison: '3e passe du lot L1, plan en lecture seule : 2 runs intégrés relancés' });
    // --modele fable reste un choix explicite, sans raison d'escalade
    expect(modeleDeDepart({ modele: 'fable', raison: '--modele' }, 'L1', [integre('a', '1'), integre('c', '3')], plan)).toMatchObject({ modele: 'fable', raison: '--modele' });
  });

  it('revueDuPlan dit le plan en lecture seule d\'après la clé plan: de cadence.yaml ; les clés sont celles de src/plan/plan-config.ts', () => {
    const repo = depot(), raf = fauxRaf();
    expect(revueDuPlan(repo, 'L1', raf).lectureSeule).toBeUndefined();
    lectureSeule(repo);
    expect(revueDuPlan(repo, 'L1', raf).lectureSeule).toBe(true);
    expect(FORMAT_KEYS).toEqual(['lots', 'fields', 'statuses', 'estimates', 'deliveredStatuses', 'integratedStatuses']); // L1329 : integratedStatuses
    for (const cle of FORMAT_KEYS) { // chacune, seule, dit un plan tenu par un autre outil
      writeFileSync(join(repo, 'cadence.yaml'), `plan:\n  path: ROADMAP.yaml\n  ${cle}: [x]\n`);
      expect(planEnLectureSeule(repo), cle).toBe(true);
    }
    writeFileSync(join(repo, 'cadence.yaml'), 'plan: ROADMAP.yaml\n'); // un chemin seul : plan de raf
    expect(planEnLectureSeule(repo)).toBe(false);
    writeFileSync(join(repo, 'cadence.yaml'), 'plan: [\n'); // illisible : pas de lecture seule, le run part comme avant
    expect(planEnLectureSeule(repo)).toBe(false);
  });
});
