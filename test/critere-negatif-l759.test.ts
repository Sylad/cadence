import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

// D-27 (2/2, L759) : chaque fiche et chaque jeu de tests d'acceptation porte au moins un critère négatif (ce qui ne doit PAS arriver) ;
// une fiche commitée d'avant la règle reçoit un avertissement, pas un refus (chemin de montée, revue du 01-12).

const root = join(import.meta.dirname, '..');
const lire = (f: string) => parse(readFileSync(join(root, f), 'utf8')) as any;
const ECRAN = 'docs/etudes/superpowers/specs/2026-10-10-etape-spec-fiche-exemple.yaml';
const BACK = 'docs/etudes/superpowers/specs/2026-10-11-etape-spec-back-fiche-exemple.yaml';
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
function depot(change: (repo: string, a: ReturnType<typeof ecritAcceptation>) => void = () => {}) {
  const repo = gitRepo();
  const a = ecritAcceptation(repo);
  change(repo, a);
  sceller(repo, a.json);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'test(L1): acceptation scellée');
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
function depotFiche(o: { commitee: boolean; negatifCommite?: boolean }) {
  const repo = gitRepo();
  const fiche = 'docs/specs/ecran/fiche.yaml';
  mkdirSync(join(repo, 'docs/specs/ecran'), { recursive: true });
  const ecrit = (doc: any) => writeFileSync(join(repo, fiche), stringify(doc));
  if (o.commitee) {
    ecrit(o.negatifCommite ? lire(ECRAN) : sansNegatif(lire(ECRAN)));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'docs(L1): fiche');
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

  it('fiche déjà commitée sans critère négatif : code 0, résumé et avertissement ⚠ qui dit quoi ajouter', () => {
    const { repo, fiche } = depotFiche({ commitee: true });
    const r = cli(repo, 'spec', 'check', fiche);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`⚠ ${SANS_CRITERE_NEGATIF}`);
    expect(r.out).toContain('negatif: true');
    expect(r.out).toContain('fiche valide');
    expect(r.out).not.toContain('✗');
  });

  it('fiche commitée AVEC son critère négatif, retiré dans la copie de travail : refusée — la règle ne se perd pas une fois posée', () => {
    const { repo, fiche } = depotFiche({ commitee: true, negatifCommite: true });
    const r = cli(repo, 'spec', 'check', fiche);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`✗ ${SANS_CRITERE_NEGATIF}`);
  });

  it('fiche qui porte son critère négatif : valide, sans avertissement', () => {
    const { repo, fiche } = depotFiche({ commitee: false });
    writeFileSync(join(repo, fiche), readFileSync(join(root, ECRAN), 'utf8'));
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
    const { repo, a } = depot((repo, a) => retoucheFiche(repo, a.fiche, sansNegatif));
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.code).toBe(0);
    expect(r.err).toContain('⚠ L1 :');
    expect(r.err).toContain("n'a aucune règle « negatif: true »");
    expect(vertDe(repo, a.json)).toBe(true);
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

  it('un lot déjà vert sans empreintes (L526) n\'est pas rejugé : ses empreintes sont posées même sans critère négatif', () => {
    const repo = gitRepo();
    const a = ecritAcceptation(repo, { vert: true });
    retoucheFiche(repo, a.fiche, sansNegatif);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'docs(L1): fiche antérieure à L759');
    cli(repo, 'init', '--project', 'demo');
    cli(repo, 'add', 'Lot un');
    cli(repo, 'start', 'L1');
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  accept: "true"\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'plan: L1');
    const r = cli(repo, 'spec', 'green', 'L1');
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

  it('le classement du dépôt couvre toutes les paires du plan : aucune « à classer », et la part de la page de mesure est celle calculée', () => {
    const m = JSON.parse(main(['--json'], root));
    expect(m.aClasser).toEqual([]);
    const page = readFileSync(join(root, 'docs/mesures/critere-negatif-l759.md'), 'utf8');
    expect(page).toContain(`**${m.pris.length} lots sur ${m.echappes.length}, ${Math.round(m.part * 100)} %.**`);
  });
});
