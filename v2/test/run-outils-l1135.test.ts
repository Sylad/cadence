// L1135 : cadence run cherche les outils de la porte sur le PATH du run au lancement (en quelques secondes, avant npm ci et la session), puis avant
// chaque porte (cadence.yaml lu au commit du run) et à la reprise d'un run rendu pour eux. Compte pro, 10-12 : run L267 rendu porte-rouge après 3 h 20 et
// 16,52 $ pour mvn absent du PATH.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { refusReponse } from '../../scripts/environnement-run.mjs';
import { commite, depot, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat & { outils_absents?: string[] };
const OUTIL = 'outil-absent-l1135';
let home: string | undefined;
// Le shell de connexion consulté pour le remède lit un HOME jetable, pas le .bashrc de la machine qui joue la suite
beforeEach(() => { home = process.env.HOME; process.env.HOME = dossierTemp('home-'); });
afterEach(() => { process.env.HOME = home; delete process.env.CADENCE_PORTE_ENV; });

/** Un dossier de PATH où `OUTIL` existe et réussit. */
function avecOutil(): string {
  const bin = dossierTemp('outil-');
  writeFileSync(join(bin, OUTIL), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return bin;
}
const avecPath = <T>(dossier: string, f: () => T): T => {
  const avant = process.env.PATH;
  process.env.PATH = `${dossier}:${avant}`;
  try { return f(); } finally { process.env.PATH = avant; }
};

describe('L1135 : au lancement', () => {
  it('un outil de la porte absent du PATH : refusé sans session, 0 $, worktree retiré, l\'outil et la remise à niveau dans le détail', () => {
    const repo = depot(`${OUTIL} verify && test -f fait.txt`), appels: unknown[] = [], l: string[] = [];
    const t = Date.now();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: (x) => l.push(x) });
    expect(Date.now() - t).toBeLessThan(15_000); // quelques secondes, pas une session
    expect(appels).toHaveLength(0);
    expect(relire(e)).toMatchObject({ etat: 'environnement-perime', cout_usd: 0, perime_au_lancement: true, outils_absents: [OUTIL] });
    expect(relire(e).detail).toContain(`  - ${OUTIL} introuvable sur le PATH du run (appelé par la porte : « ${OUTIL} verify && test -f fait.txt »)`);
    expect(relire(e).detail).toContain(`    remise à niveau : installer ${OUTIL} (introuvable aussi dans un shell de connexion)`);
    expect(git(repo, 'branch', '--list', e.branche)).toBe('');
  });

  it('CADENCE_PORTE_ENV=jouer : la session part quand même, le manque dit au journal', () => {
    const repo = depot(`${OUTIL} verify`), appels: unknown[] = [], l: string[] = [];
    process.env.CADENCE_PORTE_ENV = 'jouer';
    executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: (x) => l.push(x) });
    expect(appels.length).toBeGreaterThanOrEqual(1);
    expect(l.join('\n')).toContain('outil de la porte introuvable, session lancée quand même (CADENCE_PORTE_ENV=jouer)');
  });

  it('l\'outil sur le PATH du run : la session part et le run s\'intègre', () => {
    const repo = depot(`${OUTIL} verify && test -f fait.txt`), appels: unknown[] = [];
    const e = avecPath(avecOutil(), () => executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {} }));
    expect(relire(e).etat).toBe('integre');
    expect(appels).toHaveLength(1);
  });

  it('--sans-porte joue les commandes de porte qui existent : leurs outils sont cherchés aussi', () => {
    const repo = depot(`${OUTIL} verify`), appels: unknown[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {}, sansPorte: true });
    expect(appels).toHaveLength(0);
    expect(relire(e)).toMatchObject({ etat: 'environnement-perime', outils_absents: [OUTIL] });
  });

  it('cadence.yaml sans porte : rien à chercher, la session part', () => {
    const repo = depot('test -f fait.txt'), appels: unknown[] = [];
    writeFileSync(join(repo, 'cadence.yaml'), 'projet: x\n'); git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'sans porte');
    executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {}, sansPorte: true });
    expect(appels).toHaveLength(1);
  });
});

/** La session change porte.test (cadence.yaml du run) pour un outil absent du PATH. */
const changePorte = (cwd: string) => {
  writeFileSync(join(cwd, 'cadence.yaml'), `porte:\n  test: ${OUTIL} check && test -f fait.txt\n`);
  commite('fait.txt')(cwd);
};

describe('L1135 : avant la porte, puis à la reprise', () => {
  it('porte changée par le run vers un outil absent : environnement-perime (pas porte-rouge ni session de correction), outil noté', () => {
    const repo = depot('test -f fait.txt'), appels: unknown[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([changePorte], appels as never), out: () => {} });
    expect(appels).toHaveLength(1);
    expect(relire(e)).toMatchObject({ etat: 'environnement-perime', outils_absents: [OUTIL] });
    expect(relire(e).detail).toContain(`${OUTIL} introuvable sur le PATH du run (appelé par la porte : « ${OUTIL} check && test -f fait.txt »)`);
  });

  it('reprise avec l\'outil toujours absent : refusée sans session, coût inchangé ; puis reprise dans un shell qui le trouve : intégré', () => {
    const repo = depot('test -f fait.txt'), appels: unknown[] = [];
    const exec = fauxClaude([changePorte, () => {}], appels as never);
    const e1 = executerRun({ repo, demande: 'x', exec, out: () => {} }), cout = relire(e1).cout_usd;
    expect(() => repondreRun(e1.id, repo, 'PATH corrigé', { exec, out: () => {} })).toThrow(`cadence run ${e1.id} (reprise) : environnement toujours périmé`);
    expect(appels).toHaveLength(1);
    expect(relire(e1)).toMatchObject({ etat: 'environnement-perime', cout_usd: cout, outils_absents: [OUTIL] });
    const e2 = avecPath(avecOutil(), () => repondreRun(e1.id, repo, 'PATH corrigé', { exec, out: () => {} }));
    expect(appels).toHaveLength(2);
    expect(relire(e2).etat).toBe('integre');
    expect(relire(e2).outils_absents).toBeUndefined();
  });

  // L1240 : la reprise relit la porte du worktree. `reecrire` : cadence.yaml corrigé dans le worktree entre l'arrêt et la reprise.
  const reecrire = (e: Etat, test: string) => writeFileSync(join(e.worktree, 'cadence.yaml'), test);
  it('L1240 : porte corrigée dans le worktree entre-temps, l\'outil noté n\'y est plus : la reprise part et le run s\'intègre', () => {
    const repo = depot('test -f fait.txt'), appels: unknown[] = [];
    const exec = fauxClaude([changePorte, (cwd) => { git(cwd, 'add', '-A'); commite('suite.txt')(cwd); }], appels as never);
    const e1 = executerRun({ repo, demande: 'x', exec, out: () => {} });
    expect(relire(e1).outils_absents).toEqual([OUTIL]);
    reecrire(e1, 'porte:\n  test: test -f fait.txt\n');
    const e2 = repondreRun(e1.id, repo, 'porte corrigée', { exec, out: () => {} });
    expect(appels).toHaveLength(2);
    expect(relire(e2).etat).toBe('integre');
    expect(relire(e2).outils_absents).toBeUndefined();
  });

  it('L1240 : porte passée à un autre outil absent : refusée pour lui, avec sa commande, au premier plan comme par --fond', () => {
    const repo = depot('test -f fait.txt'), appels: unknown[] = [];
    const exec = fauxClaude([changePorte], appels as never), e = executerRun({ repo, demande: 'x', exec, out: () => {} });
    reecrire(e, 'porte:\n  test: autre-absent-l1240 check\n');
    const attendu = '  - autre-absent-l1240 introuvable sur le PATH du run (appelé par la porte : « autre-absent-l1240 check »)';
    expect(() => repondreRun(e.id, repo, 'ok', { exec, out: () => {} })).toThrow(attendu);
    expect(relire(e).outils_absents).toEqual(['autre-absent-l1240']);
    expect(relire(e).detail).not.toContain(OUTIL);
    reecrire(e, `porte:\n  test: ${OUTIL} encore\n`);
    // --fond : le même refus que lit scripts/reponse-fond.mjs avant de se détacher (sans la session du faux claude à chercher)
    expect(() => refusReponse(relire(e), { out: () => {}, texte: 'ok', transcripts: null, fond: true, sauver: (x) => x }))
      .toThrow(`${OUTIL} introuvable sur le PATH du run (appelé par la porte : « ${OUTIL} encore »)`);
    expect(appels).toHaveLength(1);
  });

  it.each([['YAML illisible', 'porte: [\n'], ['porte refusée', 'orchestrate:\n  test: x\n']])('L1240 : %s dans le worktree : les noms notés servent', (_, yaml) => {
    const repo = depot('test -f fait.txt'), appels: unknown[] = [];
    const exec = fauxClaude([changePorte], appels as never), e = executerRun({ repo, demande: 'x', exec, out: () => {} });
    reecrire(e, yaml);
    expect(() => repondreRun(e.id, repo, 'ok', { exec, out: () => {} })).toThrow(`${OUTIL} introuvable sur le PATH du run (appelé par la porte du run)`);
    expect(appels).toHaveLength(1);
  });

  it('PATH bon au lancement, perdu pendant la session : la porte cherche à nouveau (aucun cache du lancement)', () => {
    const repo = depot(`${OUTIL} verify && test -f fait.txt`), appels: unknown[] = [], avant = process.env.PATH;
    process.env.PATH = `${avecOutil()}:${avant}`;
    try {
      const perdu = (cwd: string) => { process.env.PATH = avant; commite('fait.txt')(cwd); }; // l'outil quitte le PATH pendant la session
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([perdu], appels as never), out: () => {} });
      expect(appels).toHaveLength(1);
      expect(relire(e)).toMatchObject({ etat: 'environnement-perime', outils_absents: [OUTIL] });
    } finally { process.env.PATH = avant; }
  });
});
