import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { run } from '../src/cli.js';
import { checkFiche, critereNegatifManquant, SANS_CRITERE_NEGATIF } from '../src/spec.js';
import { git } from './session-harness.js';
import { ecritAcceptation } from './accept-helpers.js';
import { gitRepo, tempDir } from './helpers.js';
import { sceller } from './montage-sans-vague.js';
import { candidats, main, mesurer } from '../scripts/critere-negatif.mjs';
import { datePremierCommit, ficheAvantCritereNegatif, SEUIL_CRITERE_NEGATIF } from '../src/spec-montee.js';

// D-27 (2/2, L759) : chaque fiche et chaque jeu de tests d'acceptation porte au moins un critère négatif (ce qui ne doit PAS arriver) ;
// une fiche commitée d'avant la règle reçoit un avertissement, pas un refus (chemin de montée, revue du 01-12).

const root = join(import.meta.dirname, '..');
const lire = (f: string) => parse(readFileSync(join(root, f), 'utf8')) as any;
const ECRAN = 'docs/etudes/superpowers/specs/2026-10-10-etape-spec-fiche-exemple.yaml';
const BACK = 'docs/etudes/superpowers/specs/2026-10-11-etape-spec-back-fiche-exemple.yaml';
/** Une date d'avant le seuil du critère négatif (fiche d'avant la règle) et une d'après (fiche neuve). */
const AVANT = '2026-11-01T10:00:00+01:00';
const APRES = '2026-12-08T10:00:00+01:00';
/** `git add -A` puis un commit daté (date d'auteur et de commit), comme une fiche commitée ce jour-là. */
const commitDate = (repo: string, msg: string, date?: string) => {
  git(repo, 'add', '-A');
  execFileSync('git', ['commit', '-q', '-m', msg], { cwd: repo, stdio: 'ignore', env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) } });
};
/** L1327 : ce qu'une fiche d'écran neuve porte en plus, hors du sujet de ces tests. */
const L1327 = Object.fromEntries(['interactions', 'donnees', 'etats_donnees', 'hors_perimetre'].map((k) => [k, 'sans objet : le test porte sur le critère négatif']));
const sansNegatif = (f: any) => {
  for (const r of f.regles) delete r.negatif;
  return f;
};

describe('critereNegatifManquant et checkFiche : au moins un critère négatif par fiche (L759)', () => {
  it('une fiche d\'écran ou back sans règle negatif: true manque son critère négatif ; checkFiche ne le compte pas parmi ses écarts', () => {
    for (const f of [ECRAN, BACK]) {
      expect(critereNegatifManquant(lire(f))).toBeNull();
      expect(critereNegatifManquant(sansNegatif(lire(f)))).toBe(SANS_CRITERE_NEGATIF);
      expect(checkFiche(sansNegatif(lire(f)))).toEqual([]);
    }
  });

  it('negatif: false sur toutes les règles ne compte pas ; une seule règle negatif: true suffit', () => {
    const f = sansNegatif(lire(BACK));
    for (const r of f.regles) r.negatif = false;
    expect(critereNegatifManquant(f)).toBe(SANS_CRITERE_NEGATIF);
    f.regles.at(-1).negatif = true;
    expect(critereNegatifManquant(f)).toBeNull();
    expect(checkFiche(f)).toEqual([]);
  });

  it('negatif qui n\'est pas un booléen est un écart de checkFiche, et ne vaut pas critère négatif', () => {
    const f = sansNegatif(lire(ECRAN));
    f.regles[0].negatif = 'oui';
    expect(checkFiche(f)).toContain('R1 : negatif doit valoir true ou false');
    expect(critereNegatifManquant(f)).toBe(SANS_CRITERE_NEGATIF);
  });

  it('une fiche sans règle ne reçoit pas l\'écart en plus de « regles : liste non vide attendue »', () => {
    const f = lire(ECRAN);
    f.regles = [];
    expect(critereNegatifManquant(f)).toBeNull();
    expect(checkFiche(f)).toContain('regles : liste non vide attendue');
  });

  it('les fiches du dépôt, les exemples et les quatre gabarits portent chacun un critère négatif et restent valides', () => {
    const fiches = [
      ...readdirSync(join(root, 'docs/specs')).map((d) => `docs/specs/${d}/fiche.yaml`),
      ECRAN,
      BACK,
      'templates/fiche.yaml',
      'templates/fiche.en.yaml',
      'templates/fiche-back.yaml',
      'templates/fiche-back.en.yaml',
    ];
    expect(fiches.length).toBeGreaterThanOrEqual(54);
    for (const f of fiches) {
      const doc = lire(f);
      expect({ f, p: checkFiche(doc, f.endsWith('.en.yaml') ? 'en' : undefined) }).toEqual({ f, p: [] });
      expect({ f, manque: critereNegatifManquant(doc) }).toEqual({ f, manque: null });
    }
  });
});

const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

function cli(repo: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-01' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-01T10:00:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** L1 en cours, acceptation scellée à vert: false et commande d'acceptation verte ; `change` retouche la fiche, les tests ou l'acceptation avant le scellé. */
/** `date` : la fiche et l'acceptation sont commitées ce jour-là (premier commit de la fiche compris), le plan ensuite à la date du jour. */
function depot(change: (repo: string, a: ReturnType<typeof ecritAcceptation>) => void = () => {}, date?: string) {
  const repo = gitRepo();
  const avant = { a: process.env.GIT_AUTHOR_DATE, c: process.env.GIT_COMMITTER_DATE };
  if (date) process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = date;
  let a: ReturnType<typeof ecritAcceptation>;
  try {
    a = ecritAcceptation(repo);
    change(repo, a);
    sceller(repo, a.json);
    commitDate(repo, 'test(L1): acceptation scellée', date);
  } finally {
    for (const [k, v] of [['GIT_AUTHOR_DATE', avant.a], ['GIT_COMMITTER_DATE', avant.c]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  cli(repo, 'init', '--project', 'demo');
  cli(repo, 'add', 'Lot un');
  cli(repo, 'start', 'L1');
  writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  accept: "true"\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'plan: L1');
  return { repo, a };
}

const vertDe = (repo: string, json: string) => JSON.parse(readFileSync(join(repo, json), 'utf8')).vert;
const retoucheFiche = (repo: string, fiche: string, f: (doc: any) => void) => {
  const doc = parse(readFileSync(join(repo, fiche), 'utf8'));
  f(doc);
  writeFileSync(join(repo, fiche), stringify(doc));
};

/** Un dépôt avec la fiche d'écran exemple à `docs/specs/ecran/fiche.yaml`, commitée ou non, avec ou sans critère négatif. */
function depotFiche(o: { commitee: boolean; negatifCommite?: boolean; date?: string }) {
  const repo = gitRepo();
  const fiche = 'docs/specs/ecran/fiche.yaml';
  mkdirSync(join(repo, 'docs/specs/ecran'), { recursive: true });
  const ecrit = (doc: any) => writeFileSync(join(repo, fiche), stringify({ ...doc, ...L1327 }));
  if (o.commitee) {
    ecrit(o.negatifCommite ? lire(ECRAN) : sansNegatif(lire(ECRAN)));
    commitDate(repo, 'docs(L1): fiche', o.date ?? AVANT);
  }
  ecrit(sansNegatif(lire(ECRAN)));
  return { repo, fiche };
}

describe('cadence spec check : refus sur une fiche neuve, avertissement sur une fiche d\'avant la règle (L759)', () => {
  it('fiche neuve (pas encore commitée) sans critère négatif : refusée, code 1, ligne ✗', () => {
    const { repo, fiche } = depotFiche({ commitee: false });
    const r = cli(repo, 'spec', 'check', fiche);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`✗ ${SANS_CRITERE_NEGATIF}`);
    expect(r.out).toContain('1 écart(s)');
    expect(r.out).not.toContain('fiche valide');
  });

  it('fiche hors de tout dépôt git sans critère négatif : refusée (jamais prise pour une fiche d\'avant)', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'fiche.yaml'), stringify(sansNegatif(lire(ECRAN))));
    const r = cli(dir, 'spec', 'check', 'fiche.yaml');
    expect(r.code).toBe(1);
    expect(r.out).toContain(`✗ ${SANS_CRITERE_NEGATIF}`);
  });

  it('fiche commitée avant le seuil sans critère négatif : code 0, résumé et avertissement ⚠ qui dit quoi ajouter', () => {
    const { repo, fiche } = depotFiche({ commitee: true });
    const r = cli(repo, 'spec', 'check', fiche);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`⚠ ${SANS_CRITERE_NEGATIF}`);
    expect(r.out).toContain(`commitée avant le ${SEUIL_CRITERE_NEGATIF}`);
    expect(r.out).toContain('negatif: true');
    expect(r.out).toContain('fiche valide');
    expect(r.out).not.toContain('✗');
  });

  // L759/t1 : HEAD seul ne suffit pas comme repère — une fiche neuve commitée sans critère négatif serait passée pour une fiche d'avant.
  it('fiche neuve COMMITÉE sans critère négatif (premier commit le jour du seuil ou après) : refusée, code 1, jamais un simple ⚠', () => {
    for (const date of [APRES, `${SEUIL_CRITERE_NEGATIF}T00:30:00+01:00`]) {
      const { repo, fiche } = depotFiche({ commitee: true, date });
      const r = cli(repo, 'spec', 'check', fiche);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`✗ ${SANS_CRITERE_NEGATIF}`);
      expect(r.out).not.toContain('⚠');
    }
  });

  it('fiche d\'avant le seuil retouchée ou renommée après lui : reste d\'avant (date du premier commit, renommage suivi)', () => {
    const { repo, fiche } = depotFiche({ commitee: true });
    writeFileSync(join(repo, fiche), `${readFileSync(join(repo, fiche), 'utf8')}# retouche\n`);
    commitDate(repo, 'docs(L1): retouche', APRES);
    git(repo, 'mv', fiche, 'docs/specs/ecran/fiche-renommee.yaml');
    commitDate(repo, 'docs(L1): renommage', APRES);
    expect(datePremierCommit(join(repo, 'docs/specs/ecran/fiche-renommee.yaml'))).toBe('2026-11-01');
    const r = cli(repo, 'spec', 'check', 'docs/specs/ecran/fiche-renommee.yaml');
    expect(r.code).toBe(0);
    expect(r.out).toContain(`⚠ ${SANS_CRITERE_NEGATIF}`);
  });

  it('clone superficiel dont l\'historique s\'arrête sur la fiche : date illisible, avertie plutôt que refusée à tort', () => {
    const { repo, fiche } = depotFiche({ commitee: true, date: APRES });
    const clone = join(tempDir(), 'clone');
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${repo}`, clone], { stdio: 'ignore' });
    expect(datePremierCommit(join(clone, fiche))).toBe('inconnu');
    expect(ficheAvantCritereNegatif(join(clone, fiche))).toBe(true);
    expect(ficheAvantCritereNegatif(join(repo, fiche))).toBe(false);
  });

  it('fiche commitée AVEC son critère négatif, retiré dans la copie de travail : refusée — la règle ne se perd pas une fois posée', () => {
    const { repo, fiche } = depotFiche({ commitee: true, negatifCommite: true });
    const r = cli(repo, 'spec', 'check', fiche);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`✗ ${SANS_CRITERE_NEGATIF}`);
  });

  it('fiche qui porte son critère négatif : valide, sans avertissement', () => {
    const { repo, fiche } = depotFiche({ commitee: false });
    writeFileSync(join(repo, fiche), stringify({ ...lire(ECRAN), ...L1327 }));
    const r = cli(repo, 'spec', 'check', fiche);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('⚠');
    expect(r.out).toContain('fiche valide');
  });
});

describe('cadence spec qa : une fiche d\'avant la règle dérive toujours sa section (L759)', () => {
  it('fiche sans critère négatif : la section sort sur la sortie standard, code 0, l\'avertissement va sur la sortie d\'erreur', () => {
    const { repo, fiche } = depotFiche({ commitee: true });
    const r = cli(repo, 'spec', 'qa', fiche);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^## \//);
    expect(r.out).not.toContain('⚠');
    expect(r.err).toBe(`⚠ ${SANS_CRITERE_NEGATIF}`);
  });

  it('la section est la même avec ou sans critère négatif', () => {
    const { repo, fiche } = depotFiche({ commitee: true });
    const sans = cli(repo, 'spec', 'qa', fiche).out;
    writeFileSync(join(repo, fiche), readFileSync(join(root, ECRAN), 'utf8'));
    const avec = cli(repo, 'spec', 'qa', fiche);
    expect(avec.err).toBe('');
    expect(avec.out).toBe(sans);
  });
});

describe('cadence spec green : un jeu d\'acceptation rouge sans critère négatif reste rouge (L759)', () => {
  it('le jeu porte le test de la règle negatif: true : vert', () => {
    const { repo, a } = depot();
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(vertDe(repo, a.json)).toBe(true);
  });

  it('fiche d\'avant la règle (aucune règle negatif: true) : avertissement sur la sortie d\'erreur, le jeu passe quand même au vert', () => {
    const { repo, a } = depot((repo, a) => retoucheFiche(repo, a.fiche, sansNegatif), AVANT);
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.code).toBe(0);
    expect(r.err).toContain('⚠ L1 :');
    expect(r.err).toContain("n'a aucune règle « negatif: true »");
    expect(vertDe(repo, a.json)).toBe(true);
  });

  it('fiche neuve commitée sans aucune règle negatif: true (L759/t1) : refus, code 2, le fichier reste à vert: false', () => {
    const { repo, a } = depot((repo, a) => retoucheFiche(repo, a.fiche, sansNegatif), APRES);
    const head = git(repo, 'rev-parse', 'HEAD');
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.code).toBe(2);
    expect(r.err).toContain('fiche neuve');
    expect(r.err).not.toContain('⚠');
    expect(vertDe(repo, a.json)).toBe(false);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('fiche qui a un critère négatif, aucun parmi les règles du lot : refus, le fichier reste à vert: false et rien n\'est commité', () => {
    const { repo, a } = depot((repo, a) => {
      const doc = JSON.parse(readFileSync(join(repo, a.json), 'utf8'));
      const neg = (parse(readFileSync(join(repo, a.fiche), 'utf8')).regles as any[]).find((r) => r.negatif === true).id;
      doc.regles = neg === 'R1' ? ['R3'] : ['R1'];
      writeFileSync(join(repo, a.json), JSON.stringify(doc, null, 2));
    });
    const head = git(repo, 'rev-parse', 'HEAD');
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/aucun critère négatif parmi les règles que le lot doit \(règles du lot : R[13]\)/);
    expect(r.err).toContain('reste à vert: false');
    expect(vertDe(repo, a.json)).toBe(false);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('les fichiers listés n\'ont aucun test de la règle négative : refus qui nomme les tests attendus', () => {
    const { repo, a } = depot((repo, a) => {
      const negatifs = (parse(readFileSync(join(repo, a.fiche), 'utf8')).regles as any[]).filter((r) => r.negatif === true).flatMap((r) => r.tests as string[]);
      const texte = readFileSync(join(repo, a.test), 'utf8').split('\n').filter((l) => !negatifs.some((n) => l.includes(n))).join('\n');
      writeFileSync(join(repo, a.test), texte);
    });
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.code).toBe(2);
    expect(r.err).toContain('aucun test d\'un critère négatif dans les fichiers listés');
    expect(r.err).toMatch(/« R\d+ — /);
    expect(vertDe(repo, a.json)).toBe(false);
  });

  // La fiche a un critère négatif mais les fichiers listés n'en ont aucun test : un jeu rouge serait refusé (code 2) ; s'il est déjà vert, il ne
  // doit pas être rejugé. Sans la garde sur `vert`, ce test échoue (une fiche sans aucune règle négative ne donnerait qu'un ⚠ et passerait).
  it('un lot déjà vert sans empreintes (L526) n\'est pas rejugé : ses empreintes sont posées même sans test de critère négatif', () => {
    const repo = gitRepo();
    const a = ecritAcceptation(repo, { vert: true });
    const negatifs = (parse(readFileSync(join(repo, a.fiche), 'utf8')).regles as any[]).filter((r) => r.negatif === true).flatMap((r) => r.tests as string[]);
    expect(negatifs.length).toBeGreaterThan(0);
    writeFileSync(join(repo, a.test), readFileSync(join(repo, a.test), 'utf8').split('\n').filter((l) => !negatifs.some((n) => l.includes(n))).join('\n'));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'docs(L1): fiche et tests');
    cli(repo, 'init', '--project', 'demo');
    cli(repo, 'add', 'Lot un');
    cli(repo, 'start', 'L1');
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  accept: "true"\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'plan: L1');
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.err).not.toContain('critère négatif');
    expect(r.code).toBe(0);
    expect(JSON.parse(readFileSync(join(repo, a.json), 'utf8')).empreintes).toBeTruthy();
  });
});

describe('mesure du lot : scripts/critere-negatif.mjs (L759)', () => {
  const lots = [
    { id: 'L1', spec: true, status: 'done', created: '2026-10-01', finished: '2026-10-02', title: 'écran' },
    { id: 'L2', screen: 'page', status: 'done', created: '2026-10-01', finished: '2026-10-05', title: 'page' },
    { id: 'L3', status: 'done', created: '2026-10-02', title: 'faux incident de L1' },
    { id: 'L4', status: 'todo', created: '2026-10-01', title: 'vu avant la fin de L2' },
    { id: 'L5', status: 'todo', created: '2026-10-06', title: 'test instable de L2, et L1' },
    { id: 'L6', status: 'todo', created: '2026-10-06', title: 'cite L3 qui n\'est pas spec' },
  ];

  it('candidats : un lot spec fini et un lot ouvert le jour de sa fin ou après qui le cite — ni avant sa fin, ni un lot non spec', () => {
    expect(candidats(lots)).toEqual([
      { lot: 'L1', fini: '2026-10-02', suite: 'L3' },
      { lot: 'L2', fini: '2026-10-05', suite: 'L5' },
      { lot: 'L1', fini: '2026-10-02', suite: 'L5' },
    ]);
  });

  it('mesure : lots spec pris par un critère négatif sur lots spec à défaut échappé ; une paire non classée reste hors mesure', () => {
    const c = { 'L1>L3': { echappe: true, negatif: true }, 'L2>L5': { echappe: true, negatif: false } };
    const m = mesurer(candidats(lots), c);
    expect(m).toMatchObject({ echappes: ['L1', 'L2'], pris: ['L1'], part: 0.5, aClasser: ['L1>L5'] });
    expect(mesurer(candidats(lots), c, '2026-10-03')).toMatchObject({ echappes: ['L2'], pris: [], part: 0 });
    expect(mesurer([], {}).part).toBeNull();
  });

  // L759/t2 : sur un plan figé au 07-12, pas sur le plan vivant — un lot ouvert demain qui cite un lot spec fini ne met pas la suite au rouge.
  const FIGE = join(root, 'test/fixtures/critere-negatif-l759');
  const mesureFigee = () => JSON.parse(main(['--json', '--plan', join(FIGE, 'plan.yaml'), '--archive', join(FIGE, 'sans-archive')], root));

  it('le classement du dépôt couvre toutes les paires du plan figé au 07-12 : aucune « à classer », et la part de la page de mesure est celle calculée', () => {
    const m = mesureFigee();
    expect(m.paires).toBe(45);
    expect(m.aClasser).toEqual([]);
    const page = readFileSync(join(root, 'docs/mesures/critere-negatif-l759.md'), 'utf8');
    expect(page).toContain(`**${m.pris.length} lots sur ${m.echappes.length}, ${Math.round(m.part * 100)} %.**`);
  });

  it('un lot neuf du plan qui cite un lot spec fini sans être classé ne change pas le résultat du test : la mesure lit le plan qu\'on lui donne', () => {
    const dir = tempDir();
    const fige = parse(readFileSync(join(FIGE, 'plan.yaml'), 'utf8'));
    fige.lots.push({ id: 'L9999', status: 'todo', created: '2026-12-08', title: 'suite de L456' });
    writeFileSync(join(dir, 'raf.yaml'), stringify(fige));
    const vivant = JSON.parse(main(['--json', '--plan', join(dir, 'raf.yaml'), '--archive', join(dir, 'sans-archive')], root));
    expect(vivant.aClasser).toEqual(['L456>L9999']);
    expect(mesureFigee().aClasser).toEqual([]);
  });

  it('la page de mesure dit sa base : les 45 paires et les 6 lots spec à défaut échappé, peu pour conclure', () => {
    const m = mesureFigee();
    const page = readFileSync(join(root, 'docs/mesures/critere-negatif-l759.md'), 'utf8');
    expect(page).toContain(`${m.paires} paires`);
    expect(page).toContain(`seuls ${m.echappes.length} lots spec ont un défaut échappé`);
    expect(page).toMatch(/indicati|tendance/);
  });
});

describe('mineurs de la revue r1 (L759)', () => {
  it('orchestrate-budget-correction : negatif: true est sur une règle qui dit ce qui ne doit PAS arriver, et un de ses tests le vérifie', () => {
    const f = lire('docs/specs/orchestrate-budget-correction/fiche.yaml');
    const negatives = f.regles.filter((r: any) => r.negatif === true);
    expect(negatives.map((r: any) => r.id)).toEqual(['R5']);
    for (const r of negatives) {
      expect(r.enonce).toMatch(/il n'y a pas ce préfixe/);
      expect(r.tests.some((t: string) => /: pas de « correction non jouée »/.test(t))).toBe(true);
    }
  });

  it('agents/code-reviewer.md : la grille d\'une fiche et le mode fiche vérifient le critère négatif (constat majeur s\'il manque)', () => {
    const agent = readFileSync(join(root, 'agents/code-reviewer.md'), 'utf8');
    const lignes = agent.split('\n').filter((l) => l.includes('Negative criterion (L759)'));
    expect(lignes).toHaveLength(2);
    for (const l of lignes) {
      expect(l).toContain('`negatif: true`');
      expect(l).toMatch(/must NOT happen/);
      expect(l).toMatch(/\*major\*/);
      expect(l).toMatch(/positive behaviour/);
    }
  });
});
