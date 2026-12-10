// L1126 (revue 77674431, défaut 3) : cadence run note dans son état chaque étape où il entre (session, revue, porte, intégration, fin) ; la salle
// des machines (src/salle/) fait avancer l'appareil d'un run sur ces seules étapes. Ici, de vrais runs (faux claude) : un appel à noterEtape déplacé
// ou retiré de run.ts change la suite lue. Défaut 4 : la résolution d'un conflit au rebase de l'intégration reste à l'intégration.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const relu = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
/** Les étapes notées, dans l'ordre ; chacune a son heure d'entrée, croissante. */
function etapes(e: Etat): string[] {
  const x = (relu(e) as Etat & { etapes?: { nom: string; depuis: string }[] }).etapes ?? [];
  const heures = x.map((s) => Date.parse(s.depuis));
  expect(heures.every((h, i) => !Number.isNaN(h) && (i === 0 || h >= heures[i - 1]!))).toBe(true);
  return x.map((s) => s.nom);
}
const lancer = (repo: string, actions: Parameters<typeof fauxClaude>[0], plus: Partial<Parameters<typeof executerRun>[0]> = {}) =>
  executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude(actions), out: () => {}, attendre: null, ...plus });

describe('L1126 : cadence run note ses étapes dans son état (lues par cadence salle)', () => {
  it('run intégré : session, porte, intégration, fin', () => {
    const e = lancer(depot(), [commite('fait.txt')]);
    expect(e.etat).toBe('integre');
    expect(etapes(e)).toEqual(['session', 'porte', 'integration', 'fin']);
  });

  it('--sans-integration : session, porte, fin — jamais l’intégration', () => {
    const e = lancer(depot(), [commite('fait.txt')], { sansIntegration: true });
    expect(e.etat).toBe('fini-sans-integration');
    expect(etapes(e)).toEqual(['session', 'porte', 'fin']);
  });

  it('porte rouge corrigée : la correction est une session, la porte est notée à nouveau', () => {
    const e = lancer(depot(), [commite('autre.txt'), commite('fait.txt')]);
    expect(e.etat).toBe('integre');
    expect(etapes(e)).toEqual(['session', 'porte', 'session', 'porte', 'integration', 'fin']);
  });

  it('porte rouge épuisée : la porte est la dernière étape avant la fin', () => {
    const e = lancer(depot(), [commite('autre.txt'), commite('encore.txt')]);
    expect(e.etat).toBe('porte-rouge');
    expect(etapes(e)).toEqual(['session', 'porte', 'session', 'porte', 'fin']);
  });

  it('run.loop : la passe de revue est l’étape revue, entre la porte et l’intégration', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  loop: { passes: 1, deliver: false }\n');
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), 'version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Bouton\n    status: doing\n');
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'plan');
    const raf = join(dossierTemp('raf-'), 'raf.mjs'); // faux raf : `list` rend le lot sans revue, le reste ne fait rien
    writeFileSync(raf, "if (process.argv[2] === 'list') console.log('[]');\n");
    const revue = (cwd: string) => writeFileSync(`${cwd}.revue.json`, JSON.stringify({ revue: 'conforme', ecarts: 0, corriges: 0 }));
    const e = lancer(repo, [commite('fait.txt'), revue], { lot: 'L1', raf });
    expect(e.etat).toBe('integre');
    expect(etapes(e)).toEqual(['session', 'porte', 'revue', 'integration', 'fin']);
  });

  it('défaut 4 : la cible avance pendant la porte sur fait.txt, conflit au rebase résolu : l’intégration ne revient pas à la session', () => {
    const repo = depot(), marque = join(repo, '..', 'ailleurs.fait');
    // la première porte commite un autre fait.txt sur main (un autre run s'intègre pendant elle) : l'intégration refuse, le rebase est en conflit
    const pendant = `test -f ${marque} || (touch ${marque} && cd ${repo} && echo autre > fait.txt && git add fait.txt && git ${ID.join(' ')} commit -qm ailleurs)`;
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt && { ${pendant}; }\n`);
    git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const resout = (cwd: string) => { writeFileSync(join(cwd, 'fait.txt'), 'les deux'); git(cwd, 'add', 'fait.txt'); git(cwd, ...ID, '-c', 'core.editor=true', 'rebase', '--continue'); };
    const e = lancer(repo, [commite('fait.txt'), resout]);
    expect(existsSync(marque)).toBe(true);
    expect(relu(e).conflits).toEqual([expect.objectContaining({ resolu: true, fichiers: ['fait.txt'] })]);
    expect(e.etat).toBe('integre');
    expect(etapes(e)).toEqual(['session', 'porte', 'integration', 'porte', 'integration', 'fin']);
  });
});
