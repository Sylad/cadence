// L1056, 2e passe (revues Claude et Codex du 04-12) : au niveau de cadence run, la session part sous systemd-run (argv vu par l'exécuteur que le run
// appelle), une session finie tuée (137) le dit, --reponse dit une reprise sans plafond, et le rejeu seul d'un rouge passe par le même plafond que la porte.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Executeur } from '../src/session/claude.js';
import { jouerCommandes } from '../src/run/rejeu.js';
import { executerRun, repondreRun } from '../src/run/run.js';
import { ligneSessionTuee, systemdUtilisateur, VARIABLE_PLAFOND } from '../../scripts/plafond-memoire.mjs';
import { commite, depot, git, io, sortie } from './run-outils.js';
import { dossierTemp } from './temp.js';

const OK = { ok: true } as const, KO = { ok: false, raison: 'macOS n\'a ni systemd ni cgroups' } as const;
const W = { workers: 1, part: 1, raison: 'test' };

/** Un dépôt dont cadence.yaml porte `memoire` sous run.memoryMax. */
function projet(memoire: string): string {
  const repo = depot();
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nrun:\n  memoryMax: ${memoire}\n`);
  git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'memoire');
  return repo;
}
/** Faux claude qui note la commande que le run lui demande de lancer (`o.commande`), joue `action` dans le worktree et rend `code`. */
function exec(commandes: (string[] | undefined)[], actions: ((cwd: string) => void)[], code = 0): Executeur {
  return (_args, o) => {
    commandes.push(o.commande);
    (actions.shift() ?? (() => {}))(o.cwd);
    return { stdout: sortie(`s${commandes.length}`), code };
  };
}
const question = (cwd: string) => writeFileSync(`${cwd}.question.md`, 'Quelle couleur ?');

describe('L1056 r2 — la session de cadence run sous son plafond (point 3) et --reponse (point 7)', () => {
  const avant = process.env[VARIABLE_PLAFOND];
  beforeEach(() => { delete process.env[VARIABLE_PLAFOND]; });
  afterEach(() => { process.env[VARIABLE_PLAFOND] = avant; });

  it('systemd utilisateur présent : cadence run lance claude sous systemd-run, son plafond, sans swap, OOMPolicy=continue', () => {
    const repo = projet('6G'), commandes: (string[] | undefined)[] = [], { l, out } = io();
    executerRun({ repo, demande: 'x', out, sondeMemoire: OK, exec: exec(commandes, [commite('fait.txt')]) });
    const c = commandes[0]!;
    expect(c.slice(0, 4)).toEqual(['systemd-run', '--user', '--scope', '--quiet']);
    expect(c[4]).toMatch(/^--unit=cadence-session-\d+-\d+-\d+\.scope$/);
    expect(c.slice(5)).toEqual(['-p', 'MemoryMax=6G', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=continue', '--', 'claude']);
    expect(l.join('\n')).not.toContain('NON appliqué');
  });

  it('run.memoryMax: false, ou systemd absent : claude seul ; l\'absence de plafond est dite au lancement seulement quand elle est subie', () => {
    const libre: (string[] | undefined)[] = [], a = io();
    executerRun({ repo: projet('false'), demande: 'x', out: a.out, sondeMemoire: OK, exec: exec(libre, [commite('fait.txt')]) });
    expect(libre[0]).toEqual(['claude']);
    expect(a.l.join('\n')).not.toContain('NON appliqué');
    const subi: (string[] | undefined)[] = [], b = io();
    const e = executerRun({ repo: projet('6G'), demande: 'x', out: b.out, sondeMemoire: KO, exec: exec(subi, [commite('fait.txt')]) });
    expect(subi[0]).toEqual(['claude']);
    expect(b.l).toContain(`cadence run ${e.id} : plafond mémoire 6G NON appliqué — macOS n'a ni systemd ni cgroups ; une commande qui s'emballe peut prendre toute la mémoire de la machine (run.memoryMax, L1056)`);
  });

  it('une session finie tuée (137) sous le plafond le dit ; la même fin sans plafond (false) ne parle pas du plafond', () => {
    const tuee = io();
    executerRun({ repo: projet('6G'), demande: 'x', out: tuee.out, sondeMemoire: OK, exec: exec([], [], 137) });
    expect(tuee.l).toContain(ligneSessionTuee('6G'));
    const libre = io();
    executerRun({ repo: projet('false'), demande: 'x', out: libre.out, sondeMemoire: OK, exec: exec([], [], 137) });
    expect(libre.l.join('\n')).not.toContain('plafond mémoire');
  });

  it('--reponse : la session reprise sous le plafond (argv) ; reprise sans plafond faute de systemd, dit', () => {
    const repo = projet('6G'), commandes: (string[] | undefined)[] = [];
    const e = executerRun({ repo, demande: 'x', out: () => {}, sondeMemoire: OK, exec: exec(commandes, [question]) });
    expect(e.etat).toBe('attente');
    const plafonnee = io();
    expect(repondreRun(e.id, repo, 'bleu', { out: plafonnee.out, sondeMemoire: OK, exec: exec(commandes, [question]) }).etat).toBe('attente');
    expect(commandes[1]?.[0]).toBe('systemd-run');
    expect(plafonnee.l.join('\n')).not.toContain('NON appliqué');
    const subie = io();
    repondreRun(e.id, repo, 'rouge', { out: subie.out, sondeMemoire: KO, exec: exec(commandes, [commite('fait.txt')]) });
    expect(commandes[2]).toEqual(['claude']);
    expect(subie.l).toContain(`cadence run ${e.id} : plafond mémoire 6G NON appliqué — macOS n'a ni systemd ni cgroups ; une commande qui s'emballe peut prendre toute la mémoire de la machine (run.memoryMax, L1056)`);
  });
});

describe('L1056 r2 — le rejeu seul d\'un rouge de la porte du run sous le même plafond (point 1)', () => {
  const avant = process.env[VARIABLE_PLAFOND];
  beforeEach(() => { delete process.env[VARIABLE_PLAFOND]; });
  afterEach(() => { process.env[VARIABLE_PLAFOND] = avant; });
  // La suite nomme un rouge ; son rejeu seul alloue 300 Mo (borné : sans plafond, il va au bout) puis se dit vert.
  const worktree = (memoire: string) => {
    const w = dossierTemp('l1056-r2-');
    writeFileSync(join(w, 'cadence.yaml'), `porte:\n  test: sh gate.sh\n  testReplay: sh gate.sh {files}\nrun:\n  memoryMax: ${memoire}\n`);
    writeFileSync(join(w, 'gate.sh'), 'if [ -n "$1" ]; then node -e "const a=[];for(let i=0;i<300;i++)a.push(Buffer.alloc(1<<20,1))" && echo " ✓ $1 (1 test)"; exit $?; fi\necho " FAIL  test/a.test.ts > charge"\nexit 1\n');
    return w;
  };

  it.skipIf(!systemdUtilisateur({ plafond: '64M', quoi: 'porte' }).ok)('un rejeu qui dépasse est tué et la porte reste rouge, en le disant', () => {
    const { l, out } = io();
    const r = jouerCommandes(['sh gate.sh'], { worktree: worktree('64M') }, out, 60_000, { workers: W });
    expect(r.p.ok).toBe(false);
    expect(l).toContain('porte du run : plafond mémoire atteint (run.memoryMax = 64M, L1056) : le rejeu « sh gate.sh test/a.test.ts » tuée par le noyau dans son scope systemd, la machine reste debout — une commande qui grossit sans fin (test de mutation, fuite) ; borner ses workers ou relever run.memoryMax');
    expect(r.p.sortie).toContain('rejeu seul des rouges (L842) : plafond mémoire atteint (run.memoryMax = 64M, L1056) : un rejeu');
    expect(l.join('\n')).not.toContain('sensible à la charge');
  });

  // Revue r3 : deux rouges dans deux fichiers ; le rejeu du premier dépasse, celui du second passe (`mo` : ce que le premier alloue).
  const deuxRouges = (memoire: string, mo: number) => {
    const w = worktree(memoire);
    writeFileSync(join(w, 'gate.sh'), `case "$1" in *a.test.ts) node -e "const a=[];for(let i=0;i<${mo};i++)a.push(Buffer.alloc(1<<20,1))" && echo " ✓ $1 (1 test)"; exit $?;; ?*) echo " ✓ $1 (1 test)"; exit 0;; esac\necho " FAIL  test/a.test.ts > charge"\necho " FAIL  test/b.test.ts > charge"\nexit 1\n`);
    return w;
  };

  it.skipIf(!systemdUtilisateur({ plafond: '64M', quoi: 'porte' }).ok)('revue r3 : le premier rejeu dépasse, le suivant passe : la porte reste rouge, aucun rouge n\'est excusé', () => {
    const { l, out } = io();
    const e: Parameters<typeof jouerCommandes>[1] = { worktree: deuxRouges('64M', 300) };
    const r = jouerCommandes(['sh gate.sh'], e, out, 60_000, { workers: W });
    expect(r.p.ok).toBe(false);
    expect(l).toContain('porte du run : plafond mémoire atteint (run.memoryMax = 64M, L1056) : le rejeu « sh gate.sh test/a.test.ts » tuée par le noyau dans son scope systemd, la machine reste debout — une commande qui grossit sans fin (test de mutation, fuite) ; borner ses workers ou relever run.memoryMax');
    expect(r.p.sortie).toContain('rejeu seul des rouges (L842) : plafond mémoire atteint (run.memoryMax = 64M, L1056) : un rejeu');
    expect(l.join('\n')).not.toContain('sensible à la charge');
    expect(e.sensibles_charge ?? []).toEqual([]);
    expect(r.excuses).toEqual([]);
  });

  it.skipIf(!systemdUtilisateur({ plafond: '64M', quoi: 'porte' }).ok)('témoin r3 : les deux rejeux sous le plafond passent : la commande est excusée (deux tests sensibles à la charge)', () => {
    const { l, out } = io();
    const r = jouerCommandes(['sh gate.sh'], { worktree: deuxRouges('64M', 1) }, out, 60_000, { workers: W });
    expect(r.p.ok).toBe(true);
    expect(l.join('\n')).toContain('test sensible à la charge : test/b.test.ts > charge');
    expect(l.join('\n')).not.toContain('plafond mémoire atteint');
  });

  it.skipIf(!systemdUtilisateur({ plafond: '64M', quoi: 'porte' }).ok)('une commande de la porte qui sort en 0 après un enfant tué au plafond est rouge, sans rejeu', () => {
    const { l, out } = io();
    const r = jouerCommandes(['node -e "const a=[];for(let i=0;i<300;i++)a.push(Buffer.alloc(1<<20,1))"; exit 0'], { worktree: worktree('64M') }, out, 60_000, { workers: W });
    expect(r.p.ok).toBe(false);
    expect(r.p.sortie).toContain('plafond mémoire atteint (run.memoryMax = 64M, L1056) : la commande');
    expect(l.join('\n')).not.toContain('rejoués seuls');
  });

  it('témoin : sans plafond (false), le même rejeu va au bout et excuse le rouge (sensible à la charge)', () => {
    const { l, out } = io();
    const r = jouerCommandes(['sh gate.sh'], { worktree: worktree('false') }, out, 60_000, { workers: W });
    expect(r.p.ok).toBe(true);
    expect(l.join('\n')).toContain('test sensible à la charge : test/a.test.ts > charge');
  });
});
