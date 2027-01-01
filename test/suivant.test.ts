import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { commit as commiter, delaiSousCharge, gitRepo, tempDir } from './helpers.js';

// Le tirage (src/lead/suivant.ts). Titres des lots et sujets des commits : ceux du plan de cadence (.cadence/raf.yaml) et de son historique au
// 2027-01-01, les lots que `cadence suivant` lisait ce jour-là en 53 s (L1337).

let home: string;
const PATH = process.env.PATH;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(() => { process.env.PATH = PATH; });

const T0 = new Date('2027-01-01T18:00:00Z');

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2027-01-01', HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet dans son dépôt git, sous un dossier parent neuf ; `remplir` écrit ses lots, commités avec le plan. */
async function projet(remplir: (plan: Plan) => void): Promise<{ parent: string; dir: string }> {
  const parent = tempDir();
  const dir = gitRepo(parent);
  await cad(dir, 'init', '--project', 'cadence', '--no-hook');
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  remplir(plan);
  plan.save();
  execFileSync('git', ['add', '-A'], { cwd: dir });
  commit(dir, 'chore: plan');
  return { parent, dir };
}

const ecrire = (dir: string, fichier: string, texte: string): void => {
  mkdirSync(join(dir, fichier, '..'), { recursive: true });
  writeFileSync(join(dir, fichier), texte);
  execFileSync('git', ['add', '-A'], { cwd: dir });
};

/** Un `git` en tête du PATH, qui note chaque appel puis joue le vrai ; rend la lecture de ce qu'il a noté. */
function compterGit(): () => string[] {
  const bin = tempDir();
  const journal = join(bin, 'appels');
  const vrai = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(journal, '');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" | tr '\\n' ' ' >> '${journal}'\necho >> '${journal}'\nexec '${vrai}' "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH}`;
  return () => readFileSync(journal, 'utf8').split('\n').filter((l) => l.trim());
}

/** Un commit daté d'après la création des lots : plus vieux qu'eux, il ne leur serait pas compté. */
const commit = (dir: string, message: string): void => commiter(dir, message, '2027-01-01T10:00:00');

// L1121 : un projet que `moteur.affinite` n'ouvre qu'à d'autres machines porte `reserve` (vécu 09-12 : cadence, délégué seulement, désigné sur Big-Blue).
// La machine courante est celle dont l'état est `registre` : sans elle, rien ne dit où l'on est, et rien n'est réservé.
describe('cadence suivant : projet réservé à une autre machine (L1121)', () => {
  const moteur = (affinite: string, etat = 'registre') => `priority: [cadence, alfred]
moteur:
  affinite: ${affinite}
  machines:
    - { id: big-blue, lancer: 'true', etat: ${etat} }
    - { id: dark, lancer: 'true', etat: 'echo []' }
    - { id: mini, lancer: 'true', etat: 'echo []' }
`;
  /** Ce que rendent `suivant` et `suivant --tous` (JSON, et texte du premier) sur deux projets d'un lot, sous ce cadence.yaml. */
  async function lus(yaml: string) {
    const parent = tempDir();
    for (const nom of ['cadence', 'alfred']) {
      const dir = join(parent, nom);
      mkdirSync(join(dir, '.cadence'), { recursive: true });
      execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
      writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: ${nom}\nprefix: L\nsince: 2026-12-01\nlots:\n  - id: L1\n    title: Un\n    status: todo\n    created: 2026-12-01\n`);
    }
    writeFileSync(join(parent, 'cadence.yaml'), yaml);
    const lire = async (...a: string[]) => {
      const out: string[] = [];
      await run(['suivant', ...a, parent], { cwd: parent, env: { RAF_TODAY: '2026-12-09', CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => new Date('2026-12-09T18:37:00Z') });
      return out.join('\n');
    };
    const next = (JSON.parse(await lire('--json')) as { next: { project: string; reserve?: string[] } }).next;
    const tous = (JSON.parse(await lire('--tous', '--json')) as { lots: { project: string; reserve?: string[] }[] }).lots;
    return { next: [next.project, next.reserve], tous: tous.map((l) => [l.project, l.reserve]), texte: await lire(), texteTous: await lire('--tous') };
  }

  it('délégué seulement : reserve nomme les machines permises, en JSON comme en texte ; un projet libre n\'en porte pas', async () => {
    const l = await lus(moteur('{ cadence: [dark, mini] }'));
    expect(l.next).toEqual(['cadence', ['dark', 'mini']]);
    expect(l.tous).toEqual([['cadence', ['dark', 'mini']], ['alfred', undefined]]);
    expect(l.texte.split('\n')[0]).toMatch(/ · à lancer sur dark ou mini seulement \(moteur\.affinite\)$/);
    expect(l.texteTous.split('\n')[0]).toMatch(/^1\. cadence:L1 .* · à lancer sur dark ou mini seulement \(moteur\.affinite\)$/);
    expect(l.texteTous.split('\n')[1]).toBe('2. alfred:L1 · Un · neuf');
  });

  it('la machine courante est permise, ou aucune machine n\'est la courante (état lu par commande) : rien de réservé', async () => {
    expect((await lus(moteur('{ cadence: [dark, big-blue] }'))).next).toEqual(['cadence', undefined]);
    expect((await lus(moteur('{ cadence: [dark] }', "'echo []'"))).next).toEqual(['cadence', undefined]);
  });

  /** Les sondes de big-blue et de dark, au format de /api/machines (docs/lead.md), `big-blue` la plus libre ; `dark` : son processeur, ou absente. */
  const sondes = (dark: number | null) => {
    const m = (id: string, cpuPercent: number) => ({ id, systems: [{ os: 'linux', up: true, cpuPercent, memory: { availableBytes: 40 * 2 ** 30 }, temperatures: { cpuCelsius: 50 }, loadAverage: [1, 1, 1], cores: 20 }] });
    const json = JSON.stringify({ machines: [m('big-blue', 5), ...(dark === null ? [] : [m('dark', dark)])] });
    return `lancement:\n  sondes: ${JSON.stringify(`echo '${json}'`)}\n`;
  };
  const choisi = async (affinite: string, dark: number | null) => {
    const parent = tempDir();
    const dir = join(parent, 'cadence');
    mkdirSync(join(dir, '.cadence'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    writeFileSync(join(dir, '.cadence/raf.yaml'), 'version: 1\nproject: cadence\nprefix: L\nsince: 2026-12-01\nlots:\n  - id: L1\n    title: Un\n    status: todo\n    created: 2026-12-01\n');
    writeFileSync(join(parent, 'cadence.yaml'), moteur(affinite) + sondes(dark));
    return (await cad(parent, 'suivant')).out.split('\n');
  };

  it('avec la clé lancement:, la machine se choisit parmi celles du projet ; occupées, on attend ; sans sonde, aucune n\'est nommée', async () => {
    const libre = await choisi('{ cadence: [dark] }', 30);
    expect(libre[0]).toMatch(/^cadence:L1 .* · sur dark · à lancer sur dark seulement \(moteur\.affinite\)$/);
    expect(libre).toContainEqual(expect.stringMatching(/machine big-blue : .* — écartée : hors de moteur\.affinite du projet$/));
    const occupee = await choisi('{ cadence: [dark] }', 99);
    expect(occupee[0]).toMatch(/^rien : attendre, aucune machine de moteur\.affinite \(dark\) sous les seuils \(cadence:L1 attend\)/);
    const muette = await choisi('{ cadence: [dark] }', null);
    expect(muette[0]).toMatch(/ sur 3 · à lancer sur dark seulement \(moteur\.affinite\)$/);
    expect((await choisi('{ alfred: [dark] }', 30))[0]).toMatch(/ · sur big-blue$/);
  });
});

describe('cadence suivant : le coût en appels git (L1337)', () => {
  /** Appels git permis à un tirage d'un projet, quel que soit le nombre de ses lots et de ses commits. */
  const PLAFOND = 50;

  /** `n` lots et `n` commits, de chaque forme que le tirage juge : commité sans run, en cours avec commits, commit de version seul, clos et revu, neuf. */
  const depot = async (n: number) => {
    const { parent, dir } = await projet((plan) => {
      for (let i = 1; i <= n; i++) {
        const id = plan.add(`Lot à part de l'arbitrage de L${1300 + i} (.cadence/revues/cadence-L${1300 + i}.md) : reprendre les défauts « à suivre » de sa relecture`, '2026-12-31', { estimate: 0.3 });
        if (i % 5 === 2) plan.setStatus(id, 'doing', '2026-12-31');
        if (i % 5 === 4) plan.setStatus(id, 'done', '2026-12-31');
      }
    });
    ecrire(dir, 'package.json', '{\n  "name": "cadence",\n  "version": "3.6.0"\n}\n');
    commit(dir, 'chore: paquet');
    for (let i = 1; i <= n; i++) {
      if (i % 5 === 3) {
        ecrire(dir, 'package.json', `{\n  "name": "cadence",\n  "version": "3.6.${i}"\n}\n`);
        commit(dir, `chore(L${i}): version 3.6.${i}`);
      } else if (i % 5 !== 0) {
        ecrire(dir, `src/lot ${i}.ts`, `export const lot = ${i};\n`);
        commit(dir, `fix(L${i}): la doc du banc dû montre la ligne que le moteur écrit`);
      } else {
        ecrire(dir, `src/commun-${i}.ts`, `export const commun = ${i};\n`);
        commit(dir, 'refactor: un geste joué par sa propre fonction');
      }
    }
    return parent;
  };

  it.each([[['suivant']], [['suivant', '--tous']]])('%j : 50 lots et 50 commits ne demandent pas un appel git de plus que 10, sous le plafond', async (argv) => {
    const compte = async (n: number) => {
      const parent = await depot(n);
      const appels = compterGit();
      const r = await cad(parent, ...argv, '--json');
      const faits = appels();
      process.env.PATH = PATH;
      const s = JSON.parse(r.out) as { next?: { lot: string }; lots?: { lot: string }[]; waiting: { lot: string }[] };
      // le tirage a bien jugé les lots : L3 (un commit de version n'est pas du travail) est tirable, L1 et L2 (commités) attendent leur revue
      expect((s.next ?? s.lots?.[0])?.lot).toBe('L3');
      expect(s.waiting).toHaveLength((n / 5) * 2);
      return faits;
    };
    const [dix, cinquante] = [await compte(10), await compte(50)];
    expect(dix.length, 'le faux git compte').toBeGreaterThan(3);
    expect(cinquante.length, cinquante.join('\n')).toBe(dix.length);
    expect(cinquante.length).toBeLessThanOrEqual(PLAFOND);
  }, delaiSousCharge(60_000));
});

describe('cadence suivant : le tirage saute l\'audit du tour, pas ses erreurs (L1337)', () => {
  it.each([
    ['docs', 'docs: nope\n'],
    ['news', 'news: { publicTitleMax: nope }\n'],
  ])('une clé %s: mal écrite saute le projet, avec le texte du tour', async (cle, yaml) => {
    const { parent, dir } = await projet((plan) => { plan.add('Porte distante, dépendances installées périmées', '2026-12-31', { estimate: 0.3 }); });
    const fichier = join(dir, 'cadence.yaml');
    expect(JSON.parse((await cad(parent, 'suivant', '--json')).out).next).toMatchObject({ lot: 'L1' });
    writeFileSync(fichier, yaml);
    const tour = JSON.parse((await cad(parent, 'lead', 'tour', '--json')).out) as { project: string; error?: string }[] | { rows: { error?: string }[] };
    const erreur = (Array.isArray(tour) ? tour : tour.rows)[0]!.error;
    const s = JSON.parse((await cad(parent, 'suivant', '--json')).out);
    expect(erreur).toContain(cle);
    expect(s.next).toBeNull();
    expect(s.skipped[0].reason).toContain(erreur);
  });

  it('un projet hors de git, ou que git ne lit plus, est sauté avec sa raison ; le suivant est tiré', async () => {
    const { parent, dir } = await projet((plan) => { plan.add('Porte distante, dépendances installées périmées', '2026-12-31', { estimate: 0.3 }); });
    for (const nom of ['a-hors-git', 'b-abime']) cpSync(dir, join(parent, nom), { recursive: true });
    rmSync(join(parent, 'a-hors-git/.git'), { recursive: true });
    writeFileSync(join(parent, 'b-abime/.git/packed-refs'), 'illisible\n');
    const s = JSON.parse((await cad(parent, 'suivant', '--json')).out);
    expect(s.skipped.map((x: { project: string }) => x.project)).toEqual(['a-hors-git', 'b-abime']);
    for (const x of s.skipped) expect(x.reason).toMatch(/^plan illisible : Command failed: git /);
    expect(s.next).toMatchObject({ project: 'depot', lot: 'L1' });
  });
});
