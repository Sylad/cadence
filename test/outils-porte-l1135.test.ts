// L1135 : les outils de la porte cherchés sur le PATH du run au lancement (scripts/outils-porte.mjs), et leur câblage dans scripts/environnement-run.mjs.
// Les PATH des tests sont minimaux (un dossier où bash seul est lié) : mvn peut exister sur la machine qui joue la suite.
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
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
    // revue du 16-12 : sans pipefail, gradle absent ne fait pas échouer le tube (tee donne le code)
    ['bash -c "gradle build | tee log"', ['bash', 'tee']],
    ['bash -c "set -o pipefail; gradle build | tee log"', ['bash', 'gradle', 'tee']],
    ['2>&1 mvn > out.log', ['mvn']],
    ['(cd sub && cargo test)', ['cd', 'cargo']],
    ['npm run build # puis rien', ['npm']],
    ['FOO="$X" mvn', ['mvn']],
    // revue du 16-12, mineur 1 : une arithmétique et un test [[ ]] ne sont pas des commandes
    ['(( 1 )) && make', ['make']],
    ['[[ a == b && c == d ]] && make', ['make']],
    ['(( 1 )); [[ -f x ]]', []],
    // revue du 16-12, mineur 2 : le script que la commande appelle n'est pas ouvert, seul son lanceur est cherché
    ['npm test', ['npm']],
    ['bash scripts/porte-tests.sh', ['bash']],
    ['sh scripts/porte.sh', ['sh']],
    ['for i in 1 2; do mvn; done; npm t', ['npm']],
    ['diff <(a) <(b)', ['diff']],
    ['x <<< "mvn"\nnpm t', ['npm']],
  ])('%j → %j', (commande, noms) => {
    expect(outilsDeCommande(commande)).toEqual(noms);
  });

  it.each([
    ['$MVN test'], ['~/bin/x'], ['case x in a) mvn;; esac'], ['{ case x in a) mvn;; esac; }'],
    // joué sous condition : son absence ne fait pas échouer la porte à coup sûr
    ['if test -f x; then make; fi'], ['while mvn; do gradle; done'],
    // pas une commande entière : rien n'est deviné
    ['mvn test )'], ['mvn && )'], ['if mvn; then'], ['cat <<EOF\nmvn'],
  ])('%j : rien de lisible sûrement, rien de cherché', (commande) => {
    expect(outilsDeCommande(commande)).toEqual([]);
  });

  it('une fonction définie par la commande n\'est pas un outil ; un heredoc arrête la lecture', () => {
    expect(outilsDeCommande('f() { mvn; }; f')).toEqual(['mvn']);
    expect(outilsDeCommande('cat <<EOF\nmvn\nEOF')).toEqual(['cat']);
    expect(outilsDeCommande('cat <<-EOF > f\n\tmvn\n\tEOF\nnpm t')).toEqual(['npm']);
    expect(outilsDeCommande('function f { mvn; }\nf() { f; }\nf')).toEqual([]); // une fonction qui s'appelle : lue une fois, sans boucle
  });

  it('une étape qui installe des outils (pip install, npm i -g, corepack enable) : ni sa suite ni les étapes suivantes ne sont lues', () => {
    expect([...outilsDesCommandes(['mvn -v', 'pip install tox && tox', 'tox -e py']).keys()]).toEqual(['mvn', 'pip']);
    expect([...outilsDesCommandes(['npm i -g pnpm', 'pnpm test']).keys()]).toEqual(['npm']);
    expect([...outilsDesCommandes(['sudo corepack enable; yarn test']).keys()]).toEqual([]);
    // une installation locale ne pose rien sur le PATH : la suite reste cherchée
    expect([...outilsDesCommandes(['npm install && npx tsc', 'mvn test']).keys()]).toEqual(['npm', 'npx', 'mvn']);
  });

  it('PATH du run avec un dossier relatif : ce qui suit un cd n\'est pas cherché (les mêmes noms désignent d\'autres dossiers)', () => {
    expect(outilsDeCommande('ok && cd sub && mvn test', { pathRelatif: true })).toEqual(['ok']);
    expect(outilsDeCommande('env -C sub mvn test', { pathRelatif: true })).toEqual(['env']);
    expect(outilsDeCommande('env -C sub mvn test')).toEqual(['env', 'mvn']);
    expect(outilsDeCommande('ok && cd sub && mvn test')).toEqual(['ok', 'cd', 'mvn']);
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

// Revue du 16-12 : la vérification refusait des portes que bash joue vertes. Chaque forme est jouée par un vrai `bash -c` (comme la porte), mvn absent du
// PATH du run : un outil n'est dit absent que si la commande échoue ; le sens inverse (la forme voisine qui échoue, toujours refusée) suit chaque garde.
describe('L1135 : un outil n\'est dit absent que si la porte échoue sans lui (bash -c réel)', () => {
  /** PATH du run : bash, env, `ok` (sort 0) et `npm` ; mvn est dans @O, hors du PATH ; ./mvnw et ./env.sh (qui pose le PATH) dans le dossier du run. */
  function banc() {
    const m = machine('export PATH=@OUTILS:"$PATH"\n');
    const pose = (chemin: string, texte = '#!/bin/bash\n') => { writeFileSync(chemin, texte); chmodSync(chemin, 0o755); };
    symlinkSync('/usr/bin/env', join(m.min, 'env'));
    m.outil('mvn');
    for (const x of [join(m.min, 'ok'), join(m.min, 'npm'), join(m.d, 'mvnw')]) pose(x);
    pose(join(m.d, 'env.sh'), `export PATH=${m.outils}:"$PATH"\n`);
    return m;
  }
  const mesure = (m: ReturnType<typeof machine>, commande: string) => {
    const c = commande.replaceAll('@O', m.outils);
    const code = spawnSync(BASH, ['-c', c], { cwd: m.d, env: m.env, stdio: 'ignore' }).status;
    return { code, absents: outilsAbsents({ commandes: [c], cwd: m.d, env: m.env, qui: 'x' }).map((p) => p.outil) };
  };

  it.each([
    // les cinq formes du défaut majeur
    ['PATH=@O:$PATH mvn test'],
    ['env PATH=@O:$PATH mvn test'],
    ['export PATH=@O:$PATH && mvn test'],
    ['source ./env.sh && mvn test'],
    ['. ./env.sh && mvn test'],
    ['command -v mvn && mvn test || ./mvnw test'],
    ['if command -v mvn >/dev/null; then mvn test; else npm test; fi'],
    // mineur 1
    ['(( 1 )) && ok'],
    ['[[ a == a && c == c ]] && ok'],
    // une garde par règle : la commande est rattrapée, inversée, pas la dernière, sous condition, ou le PATH change avant elle
    ['mvn test || true'],
    ['mvn test; ok'],
    ['mvn test\nok'],
    ['mvn test | ok'],
    ['! mvn test'],
    ['mvn test & ok'],
    ['set -e; mvn test || true; ok'],
    ['set -e; mvn test && ok; ok'],
    ['set -e; if mvn test; then ok; fi; ok'],
    ['set -e; ! mvn test; ok'],
    ['set -e; set +e; mvn test; ok'],
    ['ok || set -e; mvn test; ok'],
    ['set -o pipefail; set +o pipefail; mvn test | ok'],
    ['[ -f absent.txt ] || exit 0; mvn test'],
    ['ok && exit; mvn test'],
    ['[ -f env.sh ] && exit 0; mvn test'],
    ['eval "PATH=@O:\\$PATH"; mvn test'],
    ['PATH=@O:$PATH; mvn test'],
    ['declare -x PATH=@O:$PATH; mvn test'],
    ['env -S "PATH=@O mvn" test || true; ok'],
    ['trap "exit 0" EXIT; mvn test'],
    ['command_not_found_handle() { return 0; }; mvn test'],
    ['bash -lc "mvn test"'],
    ['bash -c "mvn test; ok"'],
    ['f() { mvn test; }; ok'],
    ['f() { mvn test; }; f || ok'],
    ['while false; do mvn test; done'],
    ['case a in a) ok;; b) mvn test;; esac'],
    ['exec ok; mvn test'],
    ['ok <<EOF\nmvn test\nEOF'],
    ['ok "$(mvn test 2>/dev/null)"'],
    ['(mvn test); ok'],
    ['{ mvn test; ok; }'],
    ['time ok; command -v mvn; ok'],
    // arbitrage du 17-12 : sous set -e, la commande après un && d'une ligne non dernière n'est pas jouée quand sa garde échoue, et le shell continue
    ['set -e\ncommand -v mvn >/dev/null && mvn test\nok'],
    ['set -e; [ -f absent.txt ] && mvn test; ok'],
    ['set -e; { command -v mvn >/dev/null && mvn test; }; ok'],
    ['set -e; { command -v mvn >/dev/null && mvn test; ok; }; ok'],
    ['set -e; f() { command -v mvn >/dev/null && mvn test; ok; }; f; ok'],
    ['bash -ec "command -v mvn >/dev/null && mvn test; ok"'],
    ['set -e; (command -v mvn >/dev/null && mvn test; ok); ok'],
    ['set -e; command -v mvn >/dev/null && ok | mvn test; ok'],
    ['set -e; command -v mvn >/dev/null && bash -c "mvn test"; ok'],
  ])('%j : bash sort 0, rien n\'est refusé', (commande) => {
    expect(mesure(banc(), commande)).toEqual({ code: 0, absents: [] });
  });

  it.each([
    ['mvn test'],
    ['ok && mvn test'],
    ['mvn test && ok'],
    ['ok; mvn test'],
    ['ok\nmvn test'],
    ['ok | mvn test'],
    ['command -v ok && mvn test'],
    ['set -e; mvn test; ok'],
    ['set -e\nmvn test\nok'],
    ['set -o errexit; mvn test; ok'],
    ['set -eo pipefail; mvn test | ok'],
    ['bash -o pipefail -c "mvn test | ok"'],
    ['(set -e; mvn test; ok)'],
    ['set -e; (mvn test; ok); ok'],
    ['set -e; { mvn test; ok; }'],
    ['bash -ec "mvn test; ok"'],
    ['bash -c "mvn test"'],
    ['f() { mvn test; }; f'],
    ['FOO=1 env BAR=2 mvn test'],
    ['{ ok; } && (mvn test)'],
    ['if ok; then ok; fi; mvn test'],
    ['ok || ok && mvn test'],
    // arbitrage du 17-12, sens inverse : la chaîne dernière, le sous-shell, et la ligne non dernière d'un seul tube restent cherchés
    ['set -e; ok && mvn test'],
    ['set -e; command -v ok >/dev/null && mvn test'],
    ['set -e; (command -v ok >/dev/null && mvn test); ok'],
    ['set -e; ok; { command -v ok >/dev/null && mvn test; }'],
    ['set -e; { ok; mvn test; }; ok'],
    ['set -e; f() { mvn test; }; f; ok'],
    ['set -e; ok | mvn test; ok'],
    ['set -e; bash -c "command -v ok >/dev/null && mvn test"; ok'],
  ])('%j : bash échoue sans mvn, mvn est dit absent', (commande) => {
    const r = mesure(banc(), commande);
    expect(r.code).not.toBe(0);
    expect(r.absents).toEqual(['mvn']);
  });

  // Dans le doute, pas de recherche : ces portes sortent rouges sans mvn, mais la garde devant le && ne se lit pas statiquement (un `ok` qui échouerait
  // donnerait une porte verte). Elles ne sont plus refusées au lancement ; la porte, elle, le dira (mesuré : bash 5.3 sort 127 et 1).
  it.each([
    ['set -e; ok && mvn test; ok'],
    ['set -e; f() { command -v mvn >/dev/null && mvn test; }; f; ok'], // l'appel de f, commande simple, échoue : set -e arrête le shell
  ])('%j : bash échoue, mais après un && d\'une ligne non dernière sous set -e rien n\'est cherché', (commande) => {
    const r = mesure(banc(), commande);
    expect(r.code).not.toBe(0);
    expect(r.absents).toEqual([]);
  });

  it('PATH du run avec un dossier relatif : après un cd, le même nom est trouvé ailleurs — pas refusé ; sans cd, refusé', () => {
    const m = banc(), sub = join(m.d, 'sub');
    mkdirSync(join(sub, 'bin'), { recursive: true });
    writeFileSync(join(sub, 'bin', 'gradle'), '#!/bin/bash\n');
    chmodSync(join(sub, 'bin', 'gradle'), 0o755);
    m.env.PATH = `${m.min}:bin`;
    expect(mesure(m, 'cd sub && gradle build')).toEqual({ code: 0, absents: [] });
    expect(mesure(m, 'gradle build').absents).toEqual(['gradle']);
  });

  it('la page du run dit ce qui est cherché et ce qui ne l\'est pas (scripts appelés, commandes rattrapées, PATH posé par la porte)', () => {
    const page = readFileSync(join(__dirname, '..', 'docs', 'v2', '2026-11-09-cadence-run.md'), 'utf8');
    const p = page.split('\n').find((l) => l.startsWith('**Les outils de la porte sont cherchés au lancement (L1135).**')) ?? '';
    for (const dit of ['ferait échouer la porte à coup sûr', 'ne sont pas ouverts', '`npm test`', '`bash scripts/porte.sh`', '`||`', '`set -e`', 'pipefail', '`PATH=…`', '`source`',
      '`CADENCE_PORTE_ENV=jouer`', 'après un `&&` dans une ligne non dernière sous `set -e`']) expect(p).toContain(dit);
    expect(p).not.toContain('chaque outil nommé');
  });
});
