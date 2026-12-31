// L1329, C4 (D-143) : « poussés 0 » le 31-12, alors que cadence a77b5f357 était poussé à 09:05. Le reflog de origin/main de ce jour : c9c2b930d poussé le
// 30-12 à 18:55:19, a77b5f357 le 31-12 à 09:05:25, avec le travail de L1250, L1293, L1297, L1305, L1314 et L1318, clos le 30-12, et de L1290, rouvert.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compteurDuJour, jourDuProjet, ligneDuJour } from '../src/lead/jour.js';
import { commit, gitRepo, NO_BACKGROUND_GIT, tempDir } from './helpers.js';

const git = (dir: string, date: string, ...args: string[]) => execFileSync('git', [...NO_BACKGROUND_GIT, ...args],
  { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }).toString().trim();
const lot = (id: string, status: string, finished = '') => `  - { id: ${id}, title: "Titre ${id}", status: ${status}, estimate: 1${finished ? `, finished: ${finished}` : ''} }\n`;

/** Un dépôt et son distant nu ; `pousse(date)` pousse main, daté dans le reflog de origin/main comme git le fait ce jour-là. */
function depot(lots: string): { dir: string; travail: (sujet: string, date: string) => void; pousse: (date: string) => void } {
  const dir = gitRepo(), nu = tempDir();
  mkdirSync(join(dir, '.cadence'));
  writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${lots}`);
  git(nu, '2026-12-01T08:00:00', 'init', '-q', '--bare', '-b', 'main');
  git(dir, '2026-12-01T08:00:00', 'remote', 'add', 'origin', nu);
  return { dir, travail: (sujet, date) => commit(dir, sujet, date), pousse: (date) => { git(dir, date, 'push', '-q', 'origin', 'main'); } };
}
const CLOS = ['L1250', 'L1293', 'L1297', 'L1305', 'L1314', 'L1318'];
afterEach(() => { vi.unstubAllEnvs(); });

describe('L1329 — un lot clos hier et poussé aujourd’hui est poussé aujourd’hui', () => {
  const vecu = () => {
    const d = depot(CLOS.map((id) => lot(id, 'done', '2026-12-30')).join('') + lot('L1290', 'todo') + lot('L1231', 'done', '2026-12-30'));
    d.travail('feat(L1231): déjà poussé la veille', '2026-12-30T18:00:00');
    d.pousse('2026-12-30T18:55:19');
    for (const id of CLOS) d.travail(`feat(${id}): le travail`, '2026-12-30T20:00:00');
    d.travail('feat(L1290): annulé depuis', '2026-12-30T21:00:00');
    return d;
  };

  it('vécu 31-12 : six lots clos le 30, poussés à 09:05 : 6, et non 0 ; ni le lot rouvert, ni celui poussé la veille', () => {
    const d = vecu();
    d.pousse('2026-12-31T09:05:25');
    const j = jourDuProjet(d.dir, '2026-12-31');
    expect(j.pousses).toEqual(CLOS);
    expect([j.clos, j.aPousser]).toEqual([[], []]);
    expect(ligneDuJour(compteurDuJour(d.dir, '2026-12-31')))
      .toBe("aujourd'hui, en lots : livrés au plan 0 · clos au plan 0 · poussés sur le distant 6 · en correction 0");
  });

  it('chaque lot compte le jour de sa poussée : L1231 le 30, rien de lui le 31 ; un lot clos et poussé le même jour compte ce jour', () => {
    const d = vecu();
    d.pousse('2026-12-31T09:05:25');
    // le 30, le reflog ne remonte pas avant minuit (premier push du dépôt) : les clos du jour présents sur le distant
    expect(jourDuProjet(d.dir, '2026-12-30').pousses).toContain('L1231');
    expect(jourDuProjet(d.dir, '2027-01-01').pousses).toEqual([]);
  });

  it('minuit local : poussé à 23:59:59 compte la veille, à 00:00:00 le jour même', () => {
    const deux = (quand: string) => {
      const d = vecu();
      d.pousse(quand);
      return [jourDuProjet(d.dir, '2026-12-31').pousses.length, jourDuProjet(d.dir, '2027-01-01').pousses.length];
    };
    expect(deux('2026-12-31T00:00:00')).toEqual([6, 0]);
    expect(deux('2026-12-30T23:59:59')).toEqual([0, 0]);
    expect(deux('2026-12-31T23:59:59')).toEqual([6, 0]);
    expect(deux('2027-01-01T00:00:00')).toEqual([0, 6]);
  });

  it('deux poussées le même jour : tout le jour compte ; une suite encore locale garde le lot en attente', () => {
    const d = depot(lot('L1', 'done', '2026-12-30') + lot('L2', 'done', '2026-12-31'));
    d.travail('chore: début', '2026-12-29T10:00:00');
    d.pousse('2026-12-29T10:00:00');
    d.travail('feat(L1): a', '2026-12-30T10:00:00');
    d.pousse('2026-12-31T09:00:00');
    d.travail('feat(L2): b', '2026-12-31T10:00:00');
    d.pousse('2026-12-31T11:00:00');
    expect(jourDuProjet(d.dir, '2026-12-31').pousses).toEqual(['L1', 'L2']);
    d.travail('fix(L1): suite', '2026-12-31T12:00:00');
    const j = jourDuProjet(d.dir, '2026-12-31');
    expect([j.pousses, j.aPousser]).toEqual([['L2'], ['L1']]);
  });

  it('reflog absent : on ne sait pas quand c’est arrivé — les clos du jour qui sont sur le distant, jamais ceux d’hier', () => {
    const d = depot(lot('L1', 'done', '2026-12-30') + lot('L2', 'done', '2026-12-31'));
    git(d.dir, '2026-12-01T08:00:00', 'config', 'core.logAllRefUpdates', 'false');
    d.travail('feat(L1): a', '2026-12-31T08:00:00');
    d.travail('feat(L2): b', '2026-12-31T08:00:00');
    d.pousse('2026-12-31T09:00:00');
    expect(jourDuProjet(d.dir, '2026-12-31').pousses).toEqual(['L2']);
  });

  // relecture : la fenêtre de lecture partait de l'heure de la machine ; le 30-01-2027, le commit du 30-12 en sortait et la porte virait au rouge
  it('le compte d’un jour ne dépend pas du jour où on le demande : la fenêtre de 30 jours part du jour compté', () => {
    vi.stubEnv('GIT_TEST_DATE_NOW', String(Date.parse('2027-01-30T11:00:00Z') / 1000));
    const d = vecu();
    d.pousse('2026-12-31T09:05:25');
    expect(jourDuProjet(d.dir, '2026-12-30').pousses).toContain('L1231');
  });

  it('la fenêtre reste bornée à 30 jours avant le jour compté (sans reflog)', () => {
    const d = depot(lot('L1', 'done', '2026-12-31') + lot('L2', 'done', '2026-12-31'));
    git(d.dir, '2026-12-01T08:00:00', 'config', 'core.logAllRefUpdates', 'false');
    d.travail('feat(L1): vieux', '2026-11-30T08:00:00');
    d.travail('feat(L2): dans la fenêtre', '2026-12-02T08:00:00');
    d.pousse('2026-12-31T09:00:00');
    expect(jourDuProjet(d.dir, '2026-12-31').pousses).toEqual(['L2']);
  });
});

// relecture : maritime poussait Q4/porte-memoire et SEC-D32/serveur-dev, ouverts, et leurs parents Q4 (clos le 03-10) et SEC-D32 (le 26-11) comptaient
// comme poussés le 31-12. Un plan tenu par un autre outil replie ses sous-lots (`parent:`) en sous-tâches, chacune avec son état et sa date.
describe('L1329 — un commit d’une sous-tâche n’est pas la poussée de son lot', () => {
  const sous = (code: string, etat: string, livre = '', parent = '') =>
    `  - { code: ${code}, titre: T, etat: ${etat}${livre ? `, livre_le: '${livre}T10:00:00'` : ''}${parent ? `, parent: ${parent}` : ''} }\n`;
  const maritime = () => {
    const d = depot('');
    writeFileSync(join(d.dir, 'cadence.yaml'), 'plan:\n  path: taches.yaml\n  lots: taches\n'
      + '  fields: { id: code, title: titre, status: etat, finished: livre_le, parent: parent }\n  statuses: { todo: prevu, doing: teste, done: deploye }\n');
    writeFileSync(join(d.dir, 'taches.yaml'), 'taches:\n'
      + sous('Q4', 'deploye', '2026-10-03') + sous('Q4/porte-memoire', 'teste', '', 'Q4')
      + sous('SEC-D32', 'deploye', '2026-11-26') + sous('SEC-D32/serveur-dev', 'deploye', '2026-12-31', 'SEC-D32')
      + sous('Q-AIS1', 'deploye', '2026-12-31') + sous('Q-AIS1/legende', 'deploye', '2026-12-31', 'Q-AIS1') + sous('Q-AIS1/suite', 'teste', '', 'Q-AIS1'));
    d.travail('chore: début', '2026-12-29T10:00:00');
    d.pousse('2026-12-29T10:00:00');
    return d;
  };
  const compte = (d: ReturnType<typeof maritime>) => { const j = jourDuProjet(d.dir, '2026-12-31'); return [j.pousses, j.aPousser]; };

  it('vécu : la sous-tâche ouverte, ou close après son lot, ne le fait pas compter ; close avec lui, elle le fait compter', () => {
    const d = maritime();
    d.travail('feat(Q4/porte-memoire): encore ouverte', '2026-12-31T08:00:00');
    d.travail('feat(SEC-D32/serveur-dev): suite d’un lot clos en novembre', '2026-12-31T08:00:00');
    d.travail('feat(Q-AIS1/legende): le travail du lot', '2026-12-31T08:00:00');
    d.pousse('2026-12-31T09:00:00');
    expect(compte(d)).toEqual([['Q-AIS1'], []]);
  });

  it('en attente de push, même règle pour la sous-tâche ouverte : ni son lot annoncé, ni le travail poussé du lot retenu', () => {
    const d = maritime();
    d.travail('feat(Q-AIS1): le travail', '2026-12-31T08:00:00');
    d.pousse('2026-12-31T09:00:00');
    d.travail('feat(Q-AIS1/suite): encore ouverte', '2026-12-31T10:00:00');
    d.travail('feat(Q4/porte-memoire): encore ouverte', '2026-12-31T10:00:00');
    expect(compte(d)).toEqual([['Q-AIS1'], []]);
    d.travail('fix(SEC-D32/serveur-dev): close, pas poussée', '2026-12-31T11:00:00');
    expect(compte(d)).toEqual([['Q-AIS1'], ['SEC-D32']]);
  });

  it('sans reflog, les clos du jour suivent la même règle', () => {
    const d = maritime();
    git(d.dir, '2026-12-01T08:00:00', 'config', 'core.logAllRefUpdates', 'false');
    git(d.dir, '2026-12-01T08:00:00', 'reflog', 'expire', '--expire=all', '--all');
    d.travail('feat(Q-AIS1/suite): encore ouverte', '2026-12-31T08:00:00');
    d.pousse('2026-12-31T09:00:00');
    expect(compte(d)).toEqual([[], []]);
  });
});
