import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ecrireEtat, fichierVerrou, lireEtat, lireJournal, type Lance } from '../src/lead/moteur-etat.js';
import { tempDir } from './helpers.js';

// L1169 : un passage du moteur coupé (SIGKILL) ne laisse pas un état que le suivant rejoue. Chaque passage est un vrai `cadence moteur passe`
// (paquet construit depuis src/), tué par la commande de machine qu'il est en train de jouer ; l'état et le journal lus sont ceux qu'il laisse
// sur disque. Les deux points de coupure sont ceux de la revue L1049 du 12-12 (~/projects/developpeur/.cadence/revues/cadence-L1049.md).

let home: string;
let p: string;
beforeEach(() => {
  home = tempDir();
  p = tempDir();
});

/** `kill -9` du passage qui joue la commande (le parent de son sh), une seule fois : tant que `<p>/couper` existe. */
const COUPE = (): string => `if [ -f ${p}/couper ]; then rm ${p}/couper; kill -9 $PPID; sleep 0.2; fi`;

/** Le dossier du lead : une machine, dont `etat` et `recuperer` peuvent couper le passage ; aucun projet, donc rien à lancer. */
function machine(o: { etat?: string; recuperer?: string }): void {
  writeFileSync(join(p, 'etat.json'), '[]');
  writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  machines:', '    - id: dark', "      lancer: 'exit 1'",
    `      etat: '${o.etat ?? ''} cat etat.json'`, ...(o.recuperer ? [`      recuperer: '${o.recuperer}'`] : []), ''].join('\n'));
}

function passe(): { signal: NodeJS.Signals | null; out: string } {
  const r = spawnSync(process.execPath, [join(process.env.CADENCE_TEST_PACKAGE!, 'bin/cadence.js'), 'moteur', 'passe'],
    { cwd: p, env: { ...process.env, HOME: home, CADENCE_HOME: home }, encoding: 'utf8' });
  return { signal: r.signal, out: r.stdout + r.stderr };
}

const ilYA = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
const lance = (l: Partial<Lance>): void =>
  ecrireEtat(home, { ...lireEtat(home), lances: [{ projet: 'alpha', lot: 'L1', machine: 'dark', a: ilYA(10), ...l }] });
const types = (): string[] => lireJournal(home).filter((e) => e.lot === 'L1').map((e) => e.type);

/** Le minuteur repasse `min` minutes plus tard : les heures de l'état reculent d'autant. */
function plusTard(min: number): void {
  const e = lireEtat(home);
  for (const l of e.lances) if (l.recuperation) l.recuperation.a = new Date(Date.parse(l.recuperation.a) - min * 60_000).toISOString();
  ecrireEtat(home, e);
}

describe('L1169 — un passage coupé ne laisse pas un état rejoué', () => {
  it('coupé pendant recuperer : un seul FINI au journal ; la récupération coupée compte pour un essai, la suivante la reprend et la finit', () => {
    machine({ recuperer: `echo {lot} >> ${p}/debut.log; ${COUPE()}; echo {lot} >> ${p}/fin.log` });
    lance({ run: 'run-a' });
    writeFileSync(join(p, 'couper'), '');
    expect(passe().signal).toBe('SIGKILL');
    // sur disque dès avant la commande : le lot est fini, sa récupération est en cours d'essai
    expect(existsSync(fichierVerrou(home))).toBe(true);
    expect(lireEtat(home).lances[0]).toMatchObject({ run: 'run-a', fini: expect.any(String), recuperation: { essais: 1, cause: 'passage arrêté pendant la récupération' } });
    const fini = lireEtat(home).lances[0]!.fini;
    plusTard(3);
    const r = passe();
    expect(r.signal).toBeNull();
    expect(r.out).not.toContain('FINI');
    expect(types()).toEqual(['fini', 'recupere']);
    expect(lireEtat(home).lances[0]).toMatchObject({ fini });
    expect(lireEtat(home).lances[0]!.recuperation).toBeUndefined();
    plusTard(3);
    passe();
    expect(readFileSync(join(p, 'debut.log'), 'utf8')).toBe('L1\nL1\n');
    expect(types()).toEqual(['fini', 'recupere']);
  });

  it('une récupération finie avant la coupure n\'est pas rejouée : coupé pendant celle du lot suivant, chaque lot n\'a qu\'un FINI', () => {
    machine({ recuperer: `echo {projet} >> ${p}/debut.log; if [ {projet} = beta ]; then ${COUPE()}; fi` });
    ecrireEtat(home, { ...lireEtat(home), lances: ['alpha', 'beta'].map((projet) => ({ projet, lot: 'L1', machine: 'dark', a: ilYA(10) })) });
    writeFileSync(join(p, 'couper'), '');
    expect(passe().signal).toBe('SIGKILL');
    plusTard(3);
    passe();
    expect(readFileSync(join(p, 'debut.log'), 'utf8')).toBe('alpha\nbeta\nbeta\n');
    expect(lireJournal(home).filter((e) => e.type === 'fini').map((e) => e.projet)).toEqual(['alpha', 'beta']);
  });

  it('coupé juste après la reprise d\'un lancement interrompu : le lot n\'est plus « en lancement » sur disque, un seul « douteux » et un seul refus compté', () => {
    machine({ etat: `${COUPE()};` });
    // un passage mort pendant sa commande `lancer` : l'état qu'il laisse (pid d'un processus fini)
    const mort = spawnSync('true').pid;
    lance({ a: ilYA(1), enLancement: { pid: mort, start: 'Thu Dec 31 09:00:00 2026' } });
    writeFileSync(join(p, 'couper'), '');
    expect(passe().signal).toBe('SIGKILL');
    expect(lireEtat(home).lances[0]).toMatchObject({ douteux: 'passage arrêté pendant le lancement' });
    expect(lireEtat(home).lances[0]!.enLancement).toBeUndefined();
    expect(passe().signal).toBeNull();
    expect(types()).toEqual(['douteux']);
    expect(lireEtat(home).refus).toEqual({ 'alpha:L1': 1 });
  });

  it('sans commande recuperer, le lot fini n\'attend aucune récupération', () => {
    machine({});
    lance({});
    expect(passe().out).toContain('FINI alpha:L1 sur dark');
    expect(lireEtat(home).lances[0]!.recuperation).toBeUndefined();
    expect(types()).toEqual(['fini']);
  });

  it('arrêté entre l\'écriture de FINI et celle de l\'essai (journal impossible à écrire) : la récupération est jouée au passage suivant', () => {
    machine({ recuperer: `echo {lot} >> ${p}/recup.log` });
    lance({ run: 'run-a' });
    const journal = join(home, 'moteur/journal.jsonl');
    rmSync(journal, { force: true });
    mkdirSync(journal, { recursive: true });
    expect(passe().out).toContain('EISDIR');
    expect(lireEtat(home).lances[0]).toMatchObject({ fini: expect.any(String), recuperation: { essais: 0 } });
    rmSync(journal, { recursive: true });
    plusTard(3);
    passe();
    expect(readFileSync(join(p, 'recup.log'), 'utf8')).toBe('L1\n');
    expect(lireEtat(home).lances[0]!.recuperation).toBeUndefined();
  });
});
