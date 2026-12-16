// L1135 : les outils de la porte cherchés sur le PATH du run au lancement (scripts/outils-porte.mjs), et leur câblage dans scripts/environnement-run.mjs.
// Les PATH des tests sont minimaux (un dossier où bash seul est lié) : mvn peut exister sur la machine qui joue la suite.
import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { introuvables, outilsAbsents, outilsDeCommande, outilsDesCommandes, ouSontIls } from '../scripts/outils-porte.mjs';
import { perimeALaReprise, perimeAuLancement, perimeDuRun } from '../scripts/environnement-run.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const BASH = '/bin/bash';
/** Un profil lent sans outil du PATH (sleep n'y est pas) : builtins seuls. */
const LENT = 'while [ $SECONDS -lt 3 ]; do :; done\n';

/** Un PATH où seul bash est trouvé, un HOME dont le .bash_profile pose `profil`, et des outils posés dans `outils` (hors du PATH du run). */
function machine(profil = '') {
  const d = tempDir(), min = join(d, 'min'), home = join(d, 'home'), outils = join(d, 'outils');
  for (const x of [min, home, outils]) mkdirSync(x);
  symlinkSync(BASH, join(min, 'bash'));
  writeFileSync(join(home, '.bash_profile'), profil.replaceAll('@OUTILS', outils));
  const outil = (nom: string) => { writeFileSync(join(outils, nom), '#!/bin/sh\n'); chmodSync(join(outils, nom), 0o755); };
  return { d, min, home, outils, outil, env: { PATH: min, HOME: home, SHELL: BASH } as Record<string, string> };
}

describe('L1135 : les outils lus dans les commandes de la porte', () => {
  it.each([
    ['mvn -q test', ['mvn']],
    ['npm test && npx tsc --noEmit', ['npm', 'npx']],
    // la même commande écrite autrement : un seul nom
    ['FOO=1 "m"vn x; \'mvn\' y; m\\vn z', ['mvn']],
    ['env A=1 timeout 60 nice -n 5 gradle build', ['env', 'timeout', 'nice', 'gradle']],
    ['bash -c "gradle build | tee log"', ['bash', 'gradle', 'tee']],
    ['2>&1 mvn > out.log', ['mvn']],
    ['(cd sub && cargo test)', ['cd', 'cargo']],
    ['npm run build # puis rien', ['npm']],
    ['FOO="$X" mvn', ['mvn']],
    ['if test -f x; then make; fi', ['test', 'make']],
  ])('%j → %j', (commande, noms) => {
    expect(outilsDeCommande(commande)).toEqual(noms);
  });

  it.each([
    ['$MVN test'], ['~/bin/x'], ['case x in a) mvn;; esac'],
  ])('%j : rien de lisible sûrement, rien de cherché', (commande) => {
    expect(outilsDeCommande(commande)).toEqual([]);
  });

  it('une fonction définie par la commande n\'est pas un outil ; un heredoc arrête la lecture', () => {
    expect(outilsDeCommande('f() { mvn; }; f')).toEqual(['mvn']);
    expect(outilsDeCommande('cat <<EOF\nmvn\nEOF')).toEqual(['cat']);
  });

  it('les chemins (./mvnw, bin/x) vivent dans le dépôt : pas cherchés sur le PATH ; chaque outil garde les commandes qui l\'appellent', () => {
    const m = outilsDesCommandes(['./mvnw test', 'bin/x', 'mvn test', 'mvn -q', 'npx tsc']);
    expect([...m.entries()]).toEqual([['mvn', ['mvn test', 'mvn -q']], ['npx', ['npx tsc']]]);
  });
});

describe('L1135 : la recherche sur le PATH du run', () => {
  it('bash -c dans le dossier du run : builtins et outils du PATH trouvés, les autres absents', () => {
    const m = machine();
    m.outil('mvn');
    expect(introuvables(['cd', 'test', 'mvn', 'gradle'], { cwd: m.d, env: m.env })).toEqual({ absents: ['mvn', 'gradle'] });
    expect(introuvables(['cd', 'mvn'], { cwd: m.d, env: { ...m.env, PATH: `${m.min}:${m.outils}` } })).toEqual({ absents: [] });
  });

  it('un BASH_ENV bavard ne fait pas d\'un mot de sa sortie un outil absent', () => {
    const m = machine(), bavard = join(m.d, 'bavard');
    writeFileSync(bavard, 'echo mvn; echo "cadence-outil:faux"\n');
    expect(introuvables(['cd'], { cwd: m.d, env: { ...m.env, BASH_ENV: bavard } })).toEqual({ absents: [] });
  });

  it('dossier du run absent : illisible, aucun outil dit absent', () => {
    const m = machine();
    expect(introuvables(['mvn'], { cwd: join(m.d, 'parti'), env: m.env })).toMatchObject({ absents: [], illisible: expect.stringContaining('absent') });
  });

  it('bash absent du PATH du run : la porte (bash -c) ne jouerait rien, bash est l\'outil absent', () => {
    const m = machine(), vide = join(m.d, 'vide');
    mkdirSync(vide);
    expect(introuvables(['mvn'], { cwd: m.d, env: { ...m.env, PATH: vide } })).toEqual({ absents: ['bash'] });
  });

  it('un shell de connexion trouve l\'outil sur le PATH que pose son profil', () => {
    const m = machine('export PATH=@OUTILS:"$PATH"\n');
    m.outil('mvn');
    const r = ouSontIls(['mvn', 'gradle'], { env: m.env });
    expect(r.lu).toBe(true);
    expect([...r.trouves.entries()]).toEqual([['mvn', join(m.outils, 'mvn')]]);
  });

  it('un shell de connexion trop lent n\'est pas lu, et le délai le coupe (un shell interactif ignore SIGTERM)', () => {
    const m = machine(LENT), t = Date.now();
    expect(ouSontIls(['mvn'], { env: m.env, delaiMs: 300 })).toEqual({ trouves: new Map(), lu: false });
    expect(Date.now() - t).toBeLessThan(2_500); // deux shells ($SHELL puis bash), 300 ms chacun ; sans SIGKILL, 3 s chacun
  });
});

describe('L1135 : le problème et sa remise à niveau, vrais dans chaque cas', () => {
  const qui = 'cadence run x (lancement)';

  it('installé hors du PATH du run : la commande qui ajoute son dossier, avec la commande de la porte qui l\'appelle', () => {
    const m = machine('export PATH=@OUTILS:"$PATH"\n');
    m.outil('mvn');
    const p = outilsAbsents({ commandes: ['mvn -q verify', 'npm test'], cwd: m.d, env: m.env, qui });
    expect(p).toEqual([{
      outil: 'mvn',
      probleme: 'mvn introuvable sur le PATH du run (appelé par la porte : « mvn -q verify »)',
      remede: `export PATH=${m.outils}:"$PATH" dans le shell qui lance cadence run (un shell de connexion trouve mvn en ${join(m.outils, 'mvn')}, hors du PATH du run)`,
    }, expect.objectContaining({ outil: 'npm' })]);
  });

  it('introuvable aussi dans un shell de connexion lu : installer', () => {
    const m = machine();
    const [p] = outilsAbsents({ commandes: ['mvn test'], cwd: m.d, env: m.env, qui });
    expect(p.remede).toBe('installer mvn (introuvable aussi dans un shell de connexion) ou ajouter son dossier au PATH du shell qui lance cadence run');
  });

  it('shell de connexion non lu (délai) : le remède ne dit pas « introuvable aussi »', () => {
    const m = machine(LENT);
    const [p] = outilsAbsents({ commandes: ['mvn test'], cwd: m.d, env: m.env, qui, delaiMs: 800 });
    expect(p.remede).toContain('shell de connexion non lu');
    expect(p.remede).not.toContain('introuvable aussi');
  });

  it('recherche impossible : dite par out, aucun problème (la porte dira s\'il en manque un)', () => {
    const m = machine(), l: string[] = [];
    expect(outilsAbsents({ commandes: ['mvn test'], cwd: join(m.d, 'parti'), env: m.env, qui, out: (x) => l.push(x) })).toEqual([]);
    expect(l).toEqual([expect.stringMatching(/^cadence run x \(lancement\) : outils de la porte non vérifiés sur le PATH \(dossier .* absent\)/)]);
  });

  it('commande longue résumée ; un nom sans commande (reprise) dit appelé par la porte du run', () => {
    const m = machine();
    const [p] = outilsAbsents({ commandes: [`mvn ${'-Dx=1 '.repeat(30)}`], cwd: m.d, env: m.env, qui });
    expect(p.probleme.length).toBeLessThan(160);
    expect(p.probleme).toContain('…');
    expect(outilsAbsents({ noms: ['gradle'], cwd: m.d, env: m.env, qui })[0].probleme).toBe('gradle introuvable sur le PATH du run (appelé par la porte du run)');
  });
});

describe('L1135 : câblage dans le lancement, la porte et la reprise du run', () => {
  /** Un worktree sans package.json (rien à remettre à niveau par npm ci) : seuls les outils jouent. */
  const run = (m: ReturnType<typeof machine>) => {
    const worktree = join(m.d, 'wt');
    mkdirSync(worktree);
    return { id: 'r1', worktree, repo: worktree, etat: 'en-cours', cible: 'main' } as Record<string, unknown> & { id: string; worktree: string; repo: string; etat: string };
  };

  it('lancement : refusé avant la session, l\'outil et sa remise à niveau nommés, noté dans l\'état', () => {
    const m = machine(), e = run(m);
    const r = perimeAuLancement(e, () => {}, m.env, ['mvn -q verify']);
    expect(r).toContain('cadence run r1 (lancement) : environnement périmé, la porte du run le refuserait après le travail : aucune session lancée (0 $)');
    expect(r).toContain('  - mvn introuvable sur le PATH du run (appelé par la porte : « mvn -q verify »)');
    expect(r).toContain('    remise à niveau : installer mvn');
    expect(e.outils_absents).toEqual(['mvn']);
    expect(e.perime).toEqual([expect.objectContaining({ probleme: expect.stringContaining('mvn introuvable') })]);
  });

  it('lancement, CADENCE_PORTE_ENV=jouer : la session part, le manque est dit au journal', () => {
    const m = machine(), e = run(m), l: string[] = [];
    expect(perimeAuLancement(e, (x) => l.push(x), { ...m.env, CADENCE_PORTE_ENV: 'jouer' }, ['mvn test'])).toBeNull();
    expect(l.join('\n')).toContain('outil de la porte introuvable, session lancée quand même (CADENCE_PORTE_ENV=jouer)');
    expect(e.outils_absents).toBeUndefined();
  });

  it('lancement, tous les outils trouvés : rien à dire', () => {
    const m = machine(), e = run(m);
    expect(perimeAuLancement(e, () => {}, m.env, ['cd . && test -d .'])).toBeNull();
  });

  it('porte du run : la porte lue au commit du run appelle un outil absent → environnement périmé (pas un rouge que la session corrigerait)', () => {
    const m = machine(), e = run(m);
    const r = perimeDuRun(e, () => {}, m.env, ['gradle check']);
    expect(typeof r).toBe('string');
    expect(r).toContain('  - gradle introuvable sur le PATH du run (appelé par la porte : « gradle check »)');
    expect(r).toContain('cadence run --reponse r1 "environnement remis à niveau"');
    expect(e.outils_absents).toEqual(['gradle']);
  });

  it('reprise : PATH toujours sans l\'outil → refus sans session ; PATH corrigé dans le shell de la reprise → reprise, outils oubliés', () => {
    const m = machine(), e = { ...run(m), etat: 'environnement-perime', outils_absents: ['mvn'], perime: [{ probleme: 'x', remede: 'y' }] };
    m.outil('mvn');
    const refus = perimeALaReprise(e, () => {}, 'ok', m.env);
    expect(refus).toContain('cadence run r1 (reprise) : environnement toujours périmé');
    expect(refus).toContain('mvn introuvable sur le PATH du run (appelé par la porte du run)');
    expect(perimeALaReprise(e, () => {}, 'ok', { ...m.env, PATH: `${m.outils}:${m.min}` })).toBeNull();
    expect(e.outils_absents).toBeUndefined();
    expect(e.perime).toBeUndefined();
  });

  it('reprise après un autre périmé (npm) : sans outils notés, rien n\'est cherché', () => {
    const m = machine(), e = { ...run(m), etat: 'environnement-perime' };
    expect(perimeALaReprise(e, () => {}, 'ok', m.env)).toBeNull();
  });
});
