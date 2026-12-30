// L1127 : la porte d'un cadence run nomme une horloge instable, avant les commandes et à côté d'un rouge. Vécu (plan, L1127, 10-12) : l'heure murale de
// Big-Blue sautait de +2,4 s toutes les ~30 s, un test de minuterie d'alfred (L8/t3) rendait la porte rouge sans défaut du code.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { causeDuRun, enBref } from '../../scripts/cause-du-run.mjs';
import { veillerHorloge } from '../../scripts/horloge-machine.mjs';
import { VARIABLE_PLAFOND } from '../../scripts/plafond-memoire.mjs';
import { jouerCommandes } from '../src/run/rejeu.js';
import { correctionFaite } from '../src/run/run.js';
import { io } from './run-outils.js';
import { dossierTemp } from './temp.js';

vi.unmock('../../scripts/horloge-machine.mjs'); // L1301 : la suite en remplace le suivi ; ici, le vrai
const W = { workers: 3, part: 3, raison: 'test' }, INSTABLE = 'horloge de la machine instable';
const fausse = (sauts: number[], raison: string | null = null) => {
  const v = { arrets: 0, sauts: () => [...sauts], inconnu: () => raison, arreter: () => { v.arrets++; } };
  return v;
};
/** La suite nomme un rouge de minuterie, vert rejoué seul si `rejeu`. */
function worktree(rejeu = false): string {
  const w = dossierTemp('l1127-');
  writeFileSync(join(w, 'cadence.yaml'), `porte:\n  test: sh gate.sh\n${rejeu ? '  testReplay: sh gate.sh {files}\n' : ''}`);
  writeFileSync(join(w, 'gate.sh'), 'if [ -n "$1" ]; then echo " ✓ $1 (1 test)"; exit 0; fi\necho " FAIL  test/minuterie.test.ts > attend 1 s"\necho " Tests  1 failed | 20 passed"\nexit 1\n');
  return w;
}
const jouer = (cmds: string[], w: string, v: ReturnType<typeof fausse>) => {
  const { l, out } = io();
  return { l, v, ...jouerCommandes(cmds, { worktree: w }, out, 60_000, { workers: W, horloge: () => v }) };
};

describe('L1127 — la porte de cadence run', () => {
  it('dit l\'horloge avant la commande, une fois, puis au journal et en dernière ligne de la sortie rouge ; la cause du run la nomme', () => {
    const r = jouer(['true', 'sh gate.sh'], worktree(), fausse([2400]));
    expect(r.p.ok).toBe(false);
    const dites = r.l.filter((x) => x.includes(INSTABLE));
    expect(dites).toHaveLength(2);
    expect(dites[0]).toContain('l\'heure murale a sauté 1 fois (+2,4 s)');
    expect(r.p.sortie.split('\n').at(-1)).toBe(dites[1]);
    expect(causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie })).toBe('porte rouge sur « sh gate.sh » : Tests 1 failed | 20 passed (vu aussi : horloge de la machine instable)');
    expect(r.v.arrets).toBe(1);
  });

  it('un rouge excusé au rejeu : la porte est verte, l\'horloge dite au journal', () => {
    const r = jouer(['sh gate.sh'], worktree(true), fausse([2400]));
    expect(r.p.ok).toBe(true);
    expect(r.l.filter((x) => x.includes(INSTABLE))).toHaveLength(2);
  });

  it('horloge stable : ni ligne ni cause ; non surveillée : dite, sans être accusée', () => {
    const stable = jouer(['sh gate.sh'], worktree(), fausse([])), inconnue = jouer(['sh gate.sh'], worktree(), fausse([], 'fil refusé'));
    expect(stable.l.join('\n')).not.toContain('horloge');
    expect(stable.p.sortie).not.toContain('horloge');
    expect(inconnue.p.sortie).toContain('horloge de la machine non surveillée (fil refusé)');
    for (const r of [stable, inconnue]) expect(causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie })).toBe('porte rouge sur « sh gate.sh » : Tests 1 failed | 20 passed');
  });

  it('sans bilan de lanceur : la cause garde la dernière ligne de la commande, pas celle de l\'horloge', () => {
    for (const v of [fausse([2400]), fausse([], 'fil refusé')]) {
      const r = jouer(['echo "délai dépassé"; false'], worktree(), v);
      expect(causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie })).toMatch(/^porte rouge sur « echo .* : délai dépassé( \(vu aussi : horloge de la machine instable\))?$/);
    }
  });

  it('une erreur de compilation à côté d\'un saut : la cause est l\'erreur, l\'horloge un indice qui survit à la coupe', () => {
    const erreur = 'src/porte/remote-gate.ts(12,3): error TS2322: Type \'string\' is not assignable to type \'number\'.';
    const r = jouer([`echo "${erreur}"; exit 2`], worktree(), fausse([2400]));
    const cause = causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie.replace(/^\$ .*/, '$ npx tsc --noEmit') })!;
    expect(cause).toBe(`porte rouge sur « npx tsc --noEmit » : ${erreur} (vu aussi : horloge de la machine instable)`);
    const longue = causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie.replace(erreur, erreur.repeat(4)) })!;
    expect(longue).toHaveLength(200);
    expect(longue).toMatch(/^porte rouge sur .*… \(vu aussi : horloge de la machine instable\)$/);
  });

  it('tuée par un signal : l\'horloge est dite aussi, la cause reste le signal', () => {
    const r = jouer(['kill -9 $$'], worktree(), fausse([2400]));
    expect(r.l.filter((x) => x.includes(INSTABLE))).toHaveLength(2);
    expect(r.p.sortie.split('\n').at(-1)).toContain(INSTABLE);
    expect(causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie })).toMatch(/tuée par un signal \(.*\) au rejeu aussi \(vu aussi : horloge de la machine instable\)$/);
  });

  it('tuée au plafond mémoire : l\'horloge est dite aussi, la cause reste le plafond', () => {
    // systemd-run et systemctl simulés : le scope finit en oom-kill, ce que systemd rend d'une commande tuée au plafond (run-plafond-memoire-l1056, réel).
    const bin = dossierTemp('l1127-bin-'), w = worktree(), avant = { path: process.env.PATH, plafond: process.env[VARIABLE_PLAFOND] };
    writeFileSync(join(bin, 'systemd-run'), '#!/bin/sh\nwhile [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done\n[ $# -eq 0 ] && exit 0\nshift\nexec "$@"\n', { mode: 0o755 });
    writeFileSync(join(bin, 'systemctl'), '#!/bin/sh\necho LoadState=loaded\necho ActiveState=failed\necho Result=oom-kill\n', { mode: 0o755 });
    Object.assign(process.env, { PATH: `${bin}:${avant.path}`, [VARIABLE_PLAFOND]: '65M' });
    try {
      const r = jouer(['echo alloue; exit 137'], w, fausse([2400]));
      expect(r.p.sortie.split('\n').at(-1)).toContain(INSTABLE);
      expect(causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie })).toMatch(/ : plafond mémoire atteint \(run\.memoryMax = 65M, .* \(vu aussi : horloge de la machine instable\)$/);
    } finally {
      process.env.PATH = avant.path;
      if (avant.plafond === undefined) delete process.env[VARIABLE_PLAFOND]; else process.env[VARIABLE_PLAFOND] = avant.plafond;
    }
  });

  it('une commande qui écrit elle-même la phrase au milieu de sa sortie ne la fait pas dire par la cause', () => {
    const r = jouer([`echo "porte du run : ${INSTABLE} : cité"; echo fin; false`], worktree(), fausse([]));
    expect(causeDuRun({ etat: 'porte-rouge', detail: r.p.sortie })).toMatch(/^porte rouge sur /);
  });

  // Scénario de la revue de L1127 (défaut 1 ; pièce du lead, hors de ce dépôt) : la sortie rouge finit par la ligne de l'horloge ; le résumé du rouge au journal
  // (« porte rouge (…) corrigée par la session », correctionFaite) en prenait la dernière ligne et perdait le bilan du lanceur.
  it('revue — enBref : le résumé du rouge finit par la dernière ligne de la commande, horloge instable, non surveillée ou stable', () => {
    const [stable, instable, inconnue] = [fausse([]), fausse([2400]), fausse([], 'fil refusé')].map((v) => jouer(['sh gate.sh'], worktree(), v).p.sortie);
    expect(instable!.split('\n').at(-1)).toContain(INSTABLE);
    expect(inconnue!.split('\n').at(-1)).toContain('non surveillée');
    expect(enBref(stable!)).toMatch(/^\$ sh gate\.sh … rouges non rejoués seuls \(L842\) : « sh gate\.sh » : lanceur non reconnu/); // la vraie dernière ligne d'un rouge de la porte du run
    expect([enBref(instable!), enBref(inconnue!)]).toEqual([enBref(stable!), enBref(stable!)]);
  });

  it('revue — la ligne du journal « porte rouge (…) corrigée par la session » (correctionFaite) ne finit pas par l\'horloge', () => {
    const [stable, instable, inconnue] = [fausse([]), fausse([2400]), fausse([], 'fil refusé')]
      .map((v) => correctionFaite({ rouge: jouer(['sh gate.sh'], worktree(), v).p.sortie, message: 'fini : minuterie corrigée.', verte: true }));
    expect(stable).toMatch(/^porte rouge \(\$ sh gate\.sh … rouges non rejoués seuls \(L842\) : .*\) corrigée par la session, porte verte ensuite ; la session : fini : minuterie corrigée\.$/);
    expect(stable).not.toContain('horloge');
    expect([instable, inconnue]).toEqual([stable, stable]);
  });

  it('revue — enBref : une sortie sans autre ligne que la commande et l\'horloge se résume à la commande ; une ligne qui cite l\'horloge sans être celle de la porte est gardée', () => {
    const r = jouer(['false'], worktree(), fausse([2400]));
    expect(r.p.sortie.split('\n').at(-1)).toContain(INSTABLE);
    expect(enBref(r.p.sortie)).toBe(enBref(jouer(['false'], worktree(), fausse([])).p.sortie));
    expect(enBref(`$ npx vitest run\nAssertionError: expected '${INSTABLE}' to be ''`)).toBe(`$ npx vitest run … AssertionError: expected '${INSTABLE}' to be ''`);
    expect(enBref('')).toBe('');
  });

  it('aucune commande : aucune veille', () => {
    let demarrees = 0;
    jouerCommandes([], { worktree: worktree() }, () => {}, 60_000, { workers: W, horloge: () => { demarrees++; return fausse([]); } });
    expect(demarrees).toBe(0);
  });

  it('la vraie veille voit un saut arrivé pendant que la commande bloque le fil', () => {
    const decalage = new Int32Array(new SharedArrayBuffer(4)), { l, out } = io();
    // Le saut est posé au moment où la porte dit sa première ligne après l'avant : la commande tourne en spawnSync juste après.
    const v = veillerHorloge({ decalage });
    const horloge = () => ({ ...v, sauts: () => { const s = v.sauts(); Atomics.store(decalage, 0, 2400); return s; } });
    const r = jouerCommandes(['sleep 0.4; false'], { worktree: worktree() }, out, 60_000, { workers: W, horloge });
    expect(l.filter((x) => x.includes(INSTABLE))).toHaveLength(1);
    expect(r.p.sortie).toContain('a sauté 1 fois (+2,4 s)');
  });
});
