// L1149 (D-64) : le 11-12, trois lots à porte complète verte ont été rendus « main a encore avancé après 3 rebases » : chaque avance de la cible sur des
// fichiers disjoints rejouait la porte complète (~30 min sous charge), pendant laquelle une autre session intégrait. Une fois la porte verte sur le lot,
// une avance disjointe se rebase et ne rejoue que la porte ciblée — le mécanisme de la porte rapide (scripts/porte-rapide.mjs) sur les fichiers du lot et
// ceux que la cible a changés ; la porte complète n'est rejouée que pour un recouvrement, une sélection incertaine ou une correction du lot.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';

const ID = '-c user.email=t@t -c user.name=t';
const PATH0 = process.env.PATH;
afterEach(() => { process.env.PATH = PATH0; });

/**
 * Un dépôt dont la porte est `vitest run`, et un faux vitest en tête du PATH : `run` écrit « complete » dans la trace, `related --run <fichiers>` écrit
 * « liee <fichiers> » ; puis, aux `n` premiers appels, `lead` (shell, `$c` : le rang de l'appel, `$R` : le dépôt) est joué — le lead qui commite sur main
 * pendant la porte. `rouge` : condition shell qui rend la commande liée rouge.
 */
function depotVitest(n: number, lead: string, rouge = 'false'): { repo: string; trace: () => string[] } {
  const repo = depot('vitest run'), dir = dirname(repo), bin = join(dir, 'bin'), trace = join(dir, 'trace.txt');
  writeFileSync(join(repo, 'commun.txt'), Array.from({ length: 12 }, (_, i) => `ligne ${i}\n`).join(''));
  writeFileSync(join(repo, 'vieux.txt'), 'vieux\n');
  git(repo, 'add', '-A'); git(repo, ...ID.split(' '), 'commit', '-qm', 'fichiers de base');
  mkdirSync(bin);
  writeFileSync(join(bin, 'vitest'), `#!/bin/bash
R=${repo}; code=0
if [ "$1" = run ]; then echo complete >> ${trace}; else shift 2; echo "liee $*" >> ${trace}; if ${rouge}; then echo 'FAIL sans nom'; code=1; fi; fi
c=$(cat ${dir}/avances 2>/dev/null || echo 0)
if [ "$c" -lt ${n} ]; then echo $((c + 1)) > ${dir}/avances; ( ${lead} ) >/dev/null 2>&1 || echo "lead en échec" >> ${trace}; fi
exit $code
`);
  chmodSync(join(bin, 'vitest'), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH0}`;
  return { repo, trace: () => (existsSync(trace) ? readFileSync(trace, 'utf8').split('\n').filter(Boolean) : []) };
}
/** Le lead ajoute `src/b<rang>.ts` sur main : un fichier que le run ne touche pas. */
const AJOUTE = `mkdir -p $R/src && echo "// lead" > $R/src/b$c.ts && git -C $R add src && git -C $R ${ID} commit -qm "lead b$c"`;
const LIGNE = /porte ciblée après avance disjointe de la cible \(L1149\) : tests touchés par (\d+) fichier\(s\), ceux du lot et ceux arrivés sur la cible ; la porte avait jugé le lot avant le rebase/;

describe('cadence run : après la porte verte, une avance disjointe de la cible ne rejoue que la porte ciblée (L1149, D-64)', () => {
  it('la cible avance trois fois sur des fichiers disjoints pendant la porte : intégré, la porte complète jouée une seule fois', () => {
    const { repo, trace } = depotVitest(3, AJOUTE), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    // une porte complète, puis une porte ciblée par avance : les fichiers du lot et tous ceux arrivés depuis la porte complète
    expect(trace()).toEqual(['complete', 'liee fait.txt src/b0.ts', 'liee fait.txt src/b0.ts src/b1.ts', 'liee fait.txt src/b0.ts src/b1.ts src/b2.ts']);
    expect(e.portes?.map((p) => [p.ciblee, p.ok])).toEqual([[false, true], [true, true], [true, true], [true, true]]);
    expect(e.cible_avancee?.length).toBe(3);
    expect(git(repo, 'log', '--format=%s', '-4')).toBe('ajoute fait.txt\nlead b2\nlead b1\nlead b0');
    const journal = l.join('\n');
    expect(l.filter((x) => x.startsWith('porte ciblée') && LIGNE.test(x)).length).toBe(3); // une ligne par porte ciblée (le détail de fin la reprend)
    expect(journal).not.toMatch(/\(2\/3\)|refus/); // aucun rebase de L723 compté
    expect(journal).toContain('la porte ciblée après avance disjointe (L1149) n\'a joué que les tests touchés'); // aucun verdict noté au sha rebasé (L786)
    expect(e.detail).toMatch(LIGNE); // le détail de l'état integre dit quelle porte a jugé le sha intégré
    expect(e.detail.match(/rebasé, porte rejouée sur le sha rebasé/g)?.length).toBe(3);
  });

  it('recouvrement : la cible change un fichier du lot (sans conflit) : chemin de L723, porte complète rejouée', () => {
    const lead = `echo fin >> $R/commun.txt && git -C $R ${ID} commit -qam "lead commun"`;
    const { repo, trace } = depotVitest(1, lead), { l, out } = io();
    const modifie = (cwd: string) => { writeFileSync(join(cwd, 'commun.txt'), readFileSync(join(cwd, 'commun.txt'), 'utf8').replace('ligne 0', 'ligne 0 du run')); commite('fait.txt')(cwd); };
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([modifie]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'complete']);
    expect(e.cible_avancee).toBeUndefined();
    expect(l.join('\n')).toMatch(/rebase et porte rejouée \(2\/3\)/);
    expect(l.join('\n')).not.toMatch(/porte ciblée/);
    expect(readFileSync(join(repo, 'commun.txt'), 'utf8')).toMatch(/^ligne 0 du run\n[\s\S]*fin\n$/);
  });

  it('sélection incertaine (la cible supprime un fichier) : la suite complète est rejouée, la ligne dit pourquoi', () => {
    const { repo, trace } = depotVitest(1, `git -C $R rm -q vieux.txt && git -C $R ${ID} commit -qm "lead retire"`), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'complete']);
    expect(l.join('\n')).toContain('porte ciblée après avance disjointe de la cible (L1149) : suite complète jouée — fichier supprimé ou déplacé (vieux.txt)');
    expect(e.portes?.map((p) => p.ciblee)).toEqual([false, false]);
  });

  it('L1265 — la cible supprime un test que rien ne cite : porte ciblée sur le fichier du lot, pas de suite complète, la ligne dit la suppression', () => {
    const { repo, trace } = depotVitest(1, `git -C $R rm -q seul-l1265.test.ts && git -C $R ${ID} commit -qm "lead retire"`), { l, out } = io();
    writeFileSync(join(repo, 'seul-l1265.test.ts'), 'x'); git(repo, 'add', '-A'); git(repo, ...ID.split(' '), 'commit', '-qm', 'test seul');
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'liee fait.txt']);
    expect(l.join('\n')).toContain('la porte avait jugé le lot avant le rebase — 1 test(s) supprimé(s) ou déplacé(s) (seul-l1265.test.ts) que rien n\'importe ni ne cite');
    expect(e.portes?.map((p) => p.ciblee)).toEqual([false, true]);
  });

  it('porte ciblée rouge : la session corrige, et le lot corrigé repasse la porte complète', () => {
    const { repo, trace } = depotVitest(1, AJOUTE, '! test -f corrige.txt'), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt'), commite('corrige.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'liee fait.txt src/b0.ts', 'complete']);
    expect(l.join('\n')).toContain('porte rouge : reprise de la session pour corriger');
    expect(e.portes?.map((p) => [p.ciblee, p.ok])).toEqual([[false, true], [true, false], [false, true]]);
  });

  it('porte dont aucune commande liée ne se dérive (ni run.fastGate, ni « vitest run ») : porte complète rejouée, la ligne le dit', () => {
    const repo = depot(), compte = join(repo, '..', 'porte.compte'), { l, out } = io();
    const lead = `mkdir -p ${repo}/src && echo x > ${repo}/src/b.ts && git -C ${repo} add src && git -C ${repo} ${ID} commit -qm lead`;
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt && echo x >> ${compte} && ( test -f ${repo}/src/b.ts || { ${lead}; } )\n`);
    git(repo, 'add', '.'); git(repo, ...ID.split(' '), 'commit', '-qm', 'porte');
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(readFileSync(compte, 'utf8')).toBe('x\nx\n');
    expect(l.join('\n')).toContain('porte ciblée après avance disjointe de la cible (L1149) : suite complète jouée — aucune commande liée');
    expect(e.portes?.map((p) => p.ciblee)).toEqual([false, false]);
  });
});
