import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { compteurDuJour, jourDuProjet, ligneDuJour } from '../src/lead/jour.js';
import { toDay } from '../src/dates.js';
import { commit, gitRepo, NO_BACKGROUND_GIT, tempDir } from './helpers.js';

// L1186 (D-69, D-70) : le compteur du jour d'un dossier lead — livrés (delivered.date du jour), clos (done, finished du jour), poussés (clos, arrivés ce jour sur le distant, L1329 :
// test/lead-jour-pousses-l1329.test.ts ; un commit de travail est sur origin/main et aucun n'attend), en correction (ouvert, revue ou UX non conforme), conformes en attente de push.

const TODAY = toDay(new Date());
const HIER = toDay(new Date(Date.now() - 86_400_000));
const NOW = new Date().toISOString().slice(0, 19);
const lot = (id: string, status: string, extra = '') => `  - id: ${id}\n    title: "Titre ${id}"\n    status: ${status}\n    estimate: 1\n${extra}`;
const git = (dir: string, ...args: string[]) => execFileSync('git', [...NO_BACKGROUND_GIT, ...args], { cwd: dir, stdio: 'pipe' }).toString().trim();

/** Un projet natif dans `dir` (ou un dépôt neuf), plan commité ; `origin` nu à côté quand `distant`. */
function projet(lots: string, opts: { parent?: string; nom?: string; distant?: boolean } = {}): string {
  let dir: string;
  if (opts.parent) {
    dir = join(opts.parent, opts.nom ?? 'p');
    mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 'test@example.com');
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'commit.gpgsign', 'false');
  } else dir = gitRepo();
  mkdirSync(join(dir, '.cadence'));
  writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${lots}`);
  git(dir, 'add', '.');
  commit(dir, 'chore: plan', NOW);
  if (opts.distant) {
    const nu = tempDir();
    git(nu, 'init', '-q', '--bare', '-b', 'main');
    git(dir, 'remote', 'add', 'origin', nu);
    git(dir, 'push', '-q', 'origin', 'main');
  }
  return dir;
}
const pousse = (dir: string) => git(dir, 'push', '-q', 'origin', 'main');

describe('jourDuProjet — les comptes du plan (L1186)', () => {
  it('livrés, clos, en correction ; récurrents et clos d\'hier exclus', () => {
    const dir = projet(
      lot('L1', 'done', `    finished: ${TODAY}\n    delivered: { date: ${TODAY}, sha: abc1234 }\n`)
      + lot('L2', 'done', `    finished: ${TODAY}\n`)
      + lot('L3', 'done', `    finished: ${HIER}\n    delivered: { date: ${HIER}, sha: abc1234 }\n`)
      + lot('L4', 'doing', `    review: { date: ${TODAY}, verdict: "non conforme — 1 majeur" }\n`)
      + lot('L5', 'doing', `    ux: { date: ${TODAY}, verdict: "non conforme : bouton coupé" }\n`)
      + lot('L6', 'doing', `    review: { date: ${TODAY}, verdict: "conforme" }\n`)
      + lot('L7', 'done', `    every: 7\n    finished: ${TODAY}\n`)
      + lot('L8', 'done', `    finished: ${TODAY}\n    review: { date: ${TODAY}, verdict: "non conforme" }\n`),
    );
    const j = jourDuProjet(dir, TODAY);
    expect(j.livres).toEqual(['L1']);
    expect(j.clos).toEqual(['L1', 'L2', 'L8']);
    // un lot clos ne se corrige plus : seul un lot ouvert est « en correction »
    expect(j.enCorrection).toEqual(['L4', 'L5']);
    expect(j.distant).toBeNull();
    expect(j.pousses).toEqual([]);
    expect(j.aPousser).toEqual([]);
  });

  it('plan illisible : erreur dite, comptes vides, jamais d\'exception', () => {
    const dir = gitRepo();
    mkdirSync(join(dir, '.cadence'));
    writeFileSync(join(dir, '.cadence/raf.yaml'), 'version: 1\nlots: [ : :\n');
    const j = jourDuProjet(dir, TODAY);
    expect(j.erreur).toBeTruthy();
    expect(j.clos).toEqual([]);
  });
});

describe('jourDuProjet — poussés et en attente de push, lus sur origin sans réseau (L1186)', () => {
  it('clos, commit poussé : poussé ; commit local seulement : en attente ; après le push : poussé', () => {
    const dir = projet(lot('L1', 'done', `    finished: ${TODAY}\n`) + lot('L2', 'done', `    finished: ${TODAY}\n`), { distant: true });
    commit(dir, 'feat(L1): le travail', NOW);
    pousse(dir);
    commit(dir, 'feat(L2): le travail', NOW);
    let j = jourDuProjet(dir, TODAY);
    expect(j.distant).toBe('origin/main');
    expect(j.pousses).toEqual(['L1']);
    expect(j.aPousser).toEqual(['L2']);
    pousse(dir);
    j = jourDuProjet(dir, TODAY);
    expect(j.pousses).toEqual(['L1', 'L2']);
    expect(j.aPousser).toEqual([]);
  });

  it('lot à moitié poussé (une suite de revue reste locale) : en attente, pas encore poussé', () => {
    const dir = projet(lot('L1', 'done', `    finished: ${TODAY}\n`), { distant: true });
    commit(dir, 'feat(L1): le travail', NOW);
    pousse(dir);
    commit(dir, 'fix(L1): revue — suite', NOW);
    const j = jourDuProjet(dir, TODAY);
    expect(j.pousses).toEqual([]);
    expect(j.aPousser).toEqual(['L1']);
  });

  it('L11 contre L118 : deux ids dont l\'un préfixe l\'autre ne se confondent pas ; une sous-tâche L12/t1 compte pour L12', () => {
    const dir = projet(lot('L11', 'done', `    finished: ${TODAY}\n`) + lot('L118', 'done', `    finished: ${TODAY}\n`)
      + lot('L12', 'done', `    finished: ${TODAY}\n`), { distant: true });
    commit(dir, 'feat(L118): le travail', NOW);
    commit(dir, 'feat(L12/t1): une sous-tâche', NOW);
    pousse(dir);
    const j = jourDuProjet(dir, TODAY);
    expect(j.pousses).toEqual(['L118', 'L12']);
    expect(j.aPousser).toEqual([]);
  });

  it('commits plan: et registre: : ni poussé ni en attente (la clôture n\'est pas le travail)', () => {
    const dir = projet(lot('L1', 'done', `    finished: ${TODAY}\n`) + lot('L2', 'done', `    finished: ${TODAY}\n`), { distant: true });
    commit(dir, 'plan: L1 clos', NOW);
    pousse(dir);
    commit(dir, 'plan: L2 clos', NOW);
    commit(dir, 'registre: L2 libéré', NOW);
    const j = jourDuProjet(dir, TODAY);
    expect(j.pousses).toEqual([]);
    expect(j.aPousser).toEqual([]);
  });

  it('conformes en attente de push : un lot clos un autre jour compte aussi ; un lot ouvert ou non conforme, non', () => {
    const dir = projet(lot('L1', 'done', `    finished: ${HIER}\n`) + lot('L2', 'doing') + lot('L3', 'done', `    finished: ${HIER}\n    ux: { date: ${HIER}, verdict: "non conforme" }\n`), { distant: true });
    commit(dir, 'feat(L1): a', NOW);
    commit(dir, 'feat(L2): b', NOW);
    commit(dir, 'feat(L3): c', NOW);
    const j = jourDuProjet(dir, TODAY);
    expect(j.aPousser).toEqual(['L1']);
    expect(j.clos).toEqual([]);
  });

  it('donnée périmée : la référence origin/main locale fait foi — un push fait d\'un autre clone n\'est vu qu\'après un fetch', () => {
    const dir = projet(lot('L1', 'done', `    finished: ${TODAY}\n`), { distant: true });
    const nu = git(dir, 'remote', 'get-url', 'origin');
    commit(dir, 'feat(L1): le travail', NOW);
    // un autre clone pousse le même commit
    const autre = tempDir();
    git(autre, 'clone', '-q', dir, 'c');
    const c = join(autre, 'c');
    git(c, 'push', '-q', nu, 'main');
    expect(jourDuProjet(dir, TODAY).aPousser).toEqual(['L1']);
    git(dir, 'fetch', '-q', 'origin');
    const j = jourDuProjet(dir, TODAY);
    expect(j.aPousser).toEqual([]);
    expect(j.pousses).toEqual(['L1']);
  });

  it('branche distante par défaut origin/master quand main n\'existe pas ; locale HEAD sans branche du même nom', () => {
    const dir = projet(lot('L1', 'done', `    finished: ${TODAY}\n`));
    const nu = tempDir();
    git(nu, 'init', '-q', '--bare', '-b', 'master');
    git(dir, 'remote', 'add', 'origin', nu);
    git(dir, 'push', '-q', 'origin', 'main:master');
    commit(dir, 'feat(L1): local', NOW);
    const j = jourDuProjet(dir, TODAY);
    expect(j.distant).toBe('origin/master');
    expect(j.aPousser).toEqual(['L1']);
  });
});

describe('compteurDuJour et ligneDuJour (L1186)', () => {
  it('somme des projets du dossier ; un même id dans deux projets compte deux fois ; un illisible est dit', () => {
    const parent = tempDir();
    writeFileSync(join(parent, 'cadence.yaml'), 'lead: {}\n');
    projet(lot('L1', 'done', `    finished: ${TODAY}\n    delivered: { date: ${TODAY}, sha: abc1234 }\n`), { parent, nom: 'a' });
    projet(lot('L1', 'done', `    finished: ${TODAY}\n`), { parent, nom: 'b' });
    const c = join(parent, 'c');
    mkdirSync(join(c, '.cadence'), { recursive: true });
    writeFileSync(join(c, '.cadence/raf.yaml'), 'version: 1\nlots: [ : :\n');
    const k = compteurDuJour(parent, TODAY);
    expect(k.livres).toBe(1);
    expect(k.clos).toBe(2);
    expect(k.illisibles).toBe(1);
    expect(k.projets.map((p) => p.projet).sort()).toEqual(['a', 'b', 'c']);
    expect(ligneDuJour(k)).toBe('aujourd\'hui, en lots : livrés au plan 1 · clos au plan 2 · poussés sur le distant 0 · en correction 0 · 1 projet illisible');
  });

  it('dossier qui est lui-même un projet : son seul compte', () => {
    const dir = projet(lot('L1', 'done', `    finished: ${TODAY}\n`));
    const k = compteurDuJour(dir, TODAY);
    expect(k.projets).toHaveLength(1);
    expect(k.clos).toBe(1);
  });

  it('la ligne : quatre chiffres toujours, l\'attente de push seulement quand elle compte', () => {
    const z = { livres: 0, clos: 0, pousses: 0, enCorrection: 0, aPousser: 0, illisibles: 0 };
    expect(ligneDuJour(z)).toBe('aujourd\'hui, en lots : livrés au plan 0 · clos au plan 0 · poussés sur le distant 0 · en correction 0');
    expect(ligneDuJour({ ...z, livres: 2, clos: 3, pousses: 1, enCorrection: 4, aPousser: 5, illisibles: 2 }))
      .toBe('aujourd\'hui, en lots : livrés au plan 2 · clos au plan 3 · poussés sur le distant 1 · en correction 4 · conformes en attente de push : 5 · 2 projets illisibles');
  });
});

describe('cadence lead jour [dossier] [--json] (L1186)', () => {
  const cad = async (cwd: string, ...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(argv, { cwd, env: { RAF_TODAY: TODAY }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date() });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  it('la ligne puis un projet par ligne quand il compte ; --json : le compteur entier', async () => {
    const parent = tempDir();
    writeFileSync(join(parent, 'cadence.yaml'), 'lead: {}\n');
    projet(lot('L1', 'done', `    finished: ${TODAY}\n`), { parent, nom: 'a' });
    projet(lot('L1', 'todo'), { parent, nom: 'b' });
    const r = await cad(join(parent, 'a'), 'lead', 'jour');
    expect(r.code).toBe(0);
    expect(r.out).toBe(`aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0\n  a : clos L1`);
    const j = await cad(parent, 'lead', 'jour', '--json');
    expect(JSON.parse(j.out)).toMatchObject({ jour: TODAY, clos: 1, dossier: parent, ligne: 'aujourd\'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0' });
  });
  it('docs/lead.md : l\'exemple est une sortie possible — des ids par rubrique, aucune rubrique vide, et la première ligne en est la somme', () => {
    const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'lead.md'), 'utf8');
    const bloc = /## lead jour\n[\s\S]*?```text\n([\s\S]*?)```/.exec(doc)![1]!.trimEnd().split('\n');
    const MOTS = ['livrés', 'clos', 'poussés', 'en correction', 'en attente de push'] as const;
    const sommes = Object.fromEntries(MOTS.map((m) => [m, 0])) as Record<(typeof MOTS)[number], number>;
    expect(bloc.length).toBeGreaterThan(1);
    for (const l of bloc.slice(1)) {
      const m = /^ {2}[\w-]+ : (.+)$/.exec(l);
      expect(m, l).not.toBeNull();
      const mots = m![1]!.split(' · ').map((part) => {
        const r = new RegExp(`^(${MOTS.join('|')}) (L\\d+(?:, L\\d+)*)$`).exec(part);
        expect(r, `${l} — « ${part} »`).not.toBeNull(); // « en correction 0 » : un nombre n'est pas un id, une rubrique vide n'est pas écrite
        sommes[r![1] as (typeof MOTS)[number]] += r![2]!.split(', ').length;
        return MOTS.indexOf(r![1] as (typeof MOTS)[number]);
      });
      expect(mots, l).toEqual([...mots].sort((x, y) => x - y)); // l'ordre des rubriques de la commande
      expect(new Set(mots).size, l).toBe(mots.length);
    }
    expect(bloc[0]).toBe(ligneDuJour({ livres: sommes['livrés'], clos: sommes.clos, pousses: sommes['poussés'], enCorrection: sommes['en correction'],
      aPousser: sommes['en attente de push'], illisibles: 0 }));
  });

  it('dossier introuvable ou argument en trop : refus dit', async () => {
    const d = tempDir();
    expect((await cad(d, 'lead', 'jour', 'absent')).err).toContain('dossier introuvable');
    expect((await cad(d, 'lead', 'jour', 'a', 'b')).err).toContain('usage : cadence lead jour');
  });
});
