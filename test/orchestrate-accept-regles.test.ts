import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { parseAcceptation, redSha } from '../src/orchestrate/accept.js';
import { reglesDuLotPourBrief } from '../src/orchestrate/accept-regles.js';
import { gitRepo } from './helpers.js';
import { git } from './orchestrate-harness.js';
import { sceller } from './montage-sans-vague.js';

// L552 (fiche accept-regles-du-lot, issue #25) : sur une fiche partagée par plusieurs lots, les règles du lot sont celles de sa clé « regles », sinon celles
// que ses commits spec/docs touchent ; null = toutes. L852 (retrait des vagues R3) : jugé par reglesDuLotPourBrief (audit, briefs en aval), la lecture vivante
// des règles du lot ; le contrôle de l'étape accept (checkAcceptation, tests absents, clé « regles » invalide, noms des acceptations scellées voisines) est parti avec les vagues.

const DIR = 'docs/specs/x';
const FICHE = `${DIR}/fiche.yaml`;
const refsOf = (text: string) => [...text.matchAll(/L\d+/g)].map((m) => ({ lot: m[0] }));
const ctx = { dir: 'docs/specs', refsOf };
const IDS = ['R1', 'R2', 'R3', 'R4', 'R5'];

const commit = (repo: string, message: string, ...paths: string[]) => {
  git(repo, 'add', '--', ...paths);
  git(repo, 'commit', '-q', '-m', message, '--', ...paths);
};
const regle = (id: string, enonce = 'énoncé') => ({ id, cas: ['C1'], enonce, tests: [`${id} — cas`] });
const ecritFiche = (repo: string, enonces: Record<string, string> = {}, ids = IDS, texte?: (y: string) => string) => {
  mkdirSync(join(repo, DIR), { recursive: true });
  const y = stringify({ regles: ids.map((id) => regle(id, enonces[id])) });
  writeFileSync(join(repo, FICHE), texte ? texte(y) : y);
};
const ecritTests = (repo: string, file: string, ids: string[]) => {
  mkdirSync(join(repo, 'test'), { recursive: true });
  writeFileSync(join(repo, file), ids.map((id) => `it('${id} — cas', () => {});`).join('\n'));
};
/** Écrit acceptation-<lot>.json (scellée avec `scelle`) pour les fichiers donnés. */
const ecritAcc = (repo: string, lot: string, fichiers: string[], o: { scelle?: boolean; regles?: unknown; fiche?: string; nom?: string } = {}) => {
  const json = `${DIR}/${o.nom ?? `acceptation-${lot}.json`}`;
  writeFileSync(join(repo, json), JSON.stringify({ lot, fiche: o.fiche ?? FICHE, fichiers, vert: false, ...('regles' in o ? { regles: o.regles } : {}) }, null, 2));
  if (o.scelle) sceller(repo, json);
  return json;
};

/** L9 a écrit la fiche (5 règles) et son acceptation (non scellée, tous les noms) ; rien du lot L1 encore. */
function monde(o: { scelleL9?: boolean; testsL9?: string[]; fiche9?: string } = {}): string {
  const repo = gitRepo();
  ecritFiche(repo);
  ecritTests(repo, 'test/l9.test.ts', o.testsL9 ?? IDS);
  const j9 = ecritAcc(repo, 'L9', ['test/l9.test.ts'], { scelle: o.scelleL9, fiche: o.fiche9 });
  commit(repo, 'spec(L9): fiche', FICHE);
  commit(repo, 'test(L9): acceptation (rouge)', 'test/l9.test.ts', j9);
  return repo;
}
/** Le lot L1 amende des règles dans un commit de ce sujet. */
const amende = (repo: string, sujet: string, enonces: Record<string, string>, ids = IDS) => {
  const prev = parse(readFileSync(join(repo, FICHE), 'utf8')) as { regles: { id: string; enonce: string }[] };
  const cur: Record<string, string> = Object.fromEntries(prev.regles.map((r) => [r.id, r.enonce]));
  ecritFiche(repo, { ...cur, ...enonces }, ids);
  commit(repo, sujet, FICHE);
};
/** Les tests de L1 (ids donnés) et son acceptation, commités en test(L1). */
const testsL1 = (repo: string, ids: string[], o: { regles?: unknown } = {}) => {
  ecritTests(repo, 'test/l1.test.ts', ids);
  const json = ecritAcc(repo, 'L1', ['test/l1.test.ts'], 'regles' in o ? { regles: o.regles } : {});
  commit(repo, 'test(L1): acceptation (rouge)', 'test/l1.test.ts', json);
  return json;
};
/** Les règles du lot L1 (triées), ou null : toutes. */
const regles = (repo: string, json: string, partage = ctx): string[] | null => {
  const s = reglesDuLotPourBrief({ repo, lot: 'L1', fiche: FICHE, acceptation: json, partage });
  return s ? [...s].sort() : null;
};

describe('L552 R1/R2 — fiche partagée : seules les règles du lot', () => {
  it('R1 — fiche partagée, lot qui amende 2 règles sur 5 : ces deux règles', () => {
    const repo = monde();
    amende(repo, 'spec(L1): règles 2 et 3 amendées', { R2: 'nouveau', R3: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R3']))).toEqual(['R2', 'R3']);
  });

  it('R2 — un commit spec(<lot>) compte', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R1']))).toEqual(['R2']);
  });

  it('R2 — un commit docs(<lot>) compte', () => {
    const repo = monde();
    amende(repo, 'docs(L1): réponse du lead sur R4', { R4: 'tranché' });
    expect(regles(repo, testsL1(repo, ['R1']))).toEqual(['R4']);
  });

  it('R2 — un commit test(<lot>) qui touche la fiche ne compte pas', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    amende(repo, 'test(L1): fiche touchée au passage', { R3: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });

  it('R2 — un commit d\'un autre lot ne compte pas (la portée est lue comme citedRefs)', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    amende(repo, 'docs(L7): autre lot', { R3: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
});

describe('L552 R3/R5/R6 — ce qu\'est une règle du lot et le repli sûr', () => {
  it('R3 — règle ajoutée : du lot', () => {
    const repo = monde();
    ecritFiche(repo, {}, [...IDS, 'R6']);
    commit(repo, 'spec(L1): R6 ajoutée', FICHE);
    expect(regles(repo, testsL1(repo, ['R1']))).toEqual(['R6']);
  });

  it('R3 — règle modifiée dans un commit docs(<lot>) : du lot', () => {
    const repo = monde();
    amende(repo, 'docs(L1): R5 précisée', { R5: 'précisé' });
    expect(regles(repo, testsL1(repo, ['R1']))).toEqual(['R5']);
  });

  it('R3 — règle inchangée ou reformatée seulement : pas du lot', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    ecritFiche(repo, { R2: 'nouveau' }, IDS, (y) => `# commentaire\n${y.replace(/^/gm, '').replace(/enonce: /g, 'enonce:   ')}`);
    commit(repo, 'spec(L1): mise en forme', FICHE);
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });

  it('R3 — règles du lot réparties sur deux commits : leur union', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    amende(repo, 'docs(L1): R3', { R3: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R1']))).toEqual(['R2', 'R3']);
  });

  it('R5 — aucun commit du lot sur la fiche partagée : toutes les règles', () => {
    const repo = monde();
    expect(regles(repo, testsL1(repo, ['R2']))).toBeNull();
  });

  it('R5 — historique de la fiche illisible : toutes les règles', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    const json = testsL1(repo, ['R2']);
    const premier = git(repo, 'rev-list', '--max-parents=0', 'HEAD').trim();
    rmSync(join(repo, '.git/objects', premier.slice(0, 2), premier.slice(2)));
    expect(regles(repo, json)).toBeNull();
  });

  it('R6 — commits du lot sur la fiche sans règle touchée : toutes les règles', () => {
    const repo = monde();
    ecritFiche(repo, {}, IDS, (y) => `# relu\n${y}`);
    commit(repo, 'spec(L1): commentaire', FICHE);
    expect(regles(repo, testsL1(repo, ['R2']))).toBeNull();
  });
});

describe('L552 R4 — la clé « regles »', () => {
  const avec = (valeur: unknown) => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    return regles(repo, testsL1(repo, ['R2'], { regles: valeur }));
  };
  it('R4 — regles qui n\'est pas une liste non vide d\'ids : ignorée, les commits du lot décident', () => {
    expect(avec('R2')).toEqual(['R2']);
    expect(avec([])).toEqual(['R2']);
    expect(avec([2])).toEqual(['R2']);
    expect(avec([''])).toEqual(['R2']);
  });
  it('R4 — une liste valide prime sur les commits, sur fiche partagée', () => {
    expect(avec(['R2', 'R4'])).toEqual(['R2', 'R4']);
  });
});

describe('L552 R8/R12 — les autres acceptations de la fiche', () => {
  it('R8 — autre acceptation non scellée sur la même fiche : la fiche est partagée', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
  it('R8 — autre acceptation scellée sur la même fiche : la fiche est partagée aussi', () => {
    const repo = monde({ scelleL9: true });
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
  it('R8 — autre acceptation sur une autre fiche : fiche non partagée', () => {
    const repo = monde();
    const autre = join(repo, DIR, 'acceptation-L9.json');
    writeFileSync(autre, JSON.stringify({ lot: 'L9', fiche: `${DIR}/autre.yaml`, fichiers: ['test/l9.test.ts'], vert: false }));
    commit(repo, 'test(L9): autre fiche', `${DIR}/acceptation-L9.json`);
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toBeNull();
  });
  it('R8 — la propre acceptation du lot ne partage pas la fiche', () => {
    const repo = gitRepo();
    ecritFiche(repo);
    commit(repo, 'spec(L1): fiche', FICHE);
    ecritTests(repo, 'test/l1.test.ts', ['R2']);
    const json = ecritAcc(repo, 'L1', ['test/l1.test.ts']);
    const ancien = ecritAcc(repo, 'L1', ['test/l1.test.ts'], { nom: 'acceptation.json' });
    commit(repo, 'test(L1): rouge', 'test/l1.test.ts', json, ancien);
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, json)).toBeNull();
  });
  it('R12 — acceptation voisine illisible : ignorée, la fiche reste partagée par L9', () => {
    const repo = monde();
    writeFileSync(join(repo, DIR, 'acceptation-L8.json'), '{ pas du json');
    const sansFichier = ecritAcc(repo, 'L7', ['test/disparu.test.ts'], { scelle: false });
    const scellee = JSON.parse(readFileSync(join(repo, sansFichier), 'utf8'));
    writeFileSync(join(repo, sansFichier), JSON.stringify({ ...scellee, empreintes: { 'test/disparu.test.ts': 'abc' } }));
    commit(repo, 'test(L8): voisines', `${DIR}/acceptation-L8.json`, sansFichier);
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R1']))).toEqual(['R2']);
  });
});

describe('L552 R9/R10 — lecture, verrou, fiche seule', () => {
  it('R9 — la clé regles se lit avec l\'acceptation', () => {
    const repo = monde();
    const json = testsL1(repo, ['R2'], { regles: ['R2'] });
    expect((parseAcceptation(readFileSync(join(repo, json), 'utf8')) as { regles?: unknown }).regles).toEqual(['R2']);
  });
  it('R9 — la clé regles modifiée après le commit rouge change le commit rouge', () => {
    const repo = monde();
    const json = testsL1(repo, ['R2'], { regles: ['R2'] });
    const rouge = redSha(repo, json);
    const doc = JSON.parse(readFileSync(join(repo, json), 'utf8'));
    writeFileSync(join(repo, json), JSON.stringify({ ...doc, regles: ['R3'] }, null, 2));
    commit(repo, 'test(L1): regles changé', json);
    expect(redSha(repo, json)).not.toBe(rouge);
  });
  it('R10 — fiche à un seul lot, sans regles : toutes les règles', () => {
    const repo = gitRepo();
    ecritFiche(repo);
    commit(repo, 'spec(L1): fiche', FICHE);
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toBeNull();
  });
  it('R10 — fiche à un seul lot, regles déclarée : la liste est appliquée', () => {
    const repo = gitRepo();
    ecritFiche(repo);
    commit(repo, 'spec(L1): fiche', FICHE);
    expect(regles(repo, testsL1(repo, ['R2'], { regles: ['R2', 'R3'] }))).toEqual(['R2', 'R3']);
  });
});

// L852 (revue r1) : les bords de l'ancienne sonde orchestrate-accept-regles-bords, réécrits sur reglesDuLotPourBrief. Chaque cas échoue quand on retire la branche
// qu'il couvre (mutation nommée dans le cas).
describe('L552 R2 — bords du sujet des commits du lot', () => {
  it('R2 bord — sujet « docs(L1)!: » (rupture) compte (mutation : « !? » retiré du motif)', () => {
    const repo = monde();
    amende(repo, 'docs(L1)!: R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
  it('R2 bord — sujet sans portée « spec: … L1 » : le lot est lu dans le message entier (mutation : portée obligatoire)', () => {
    const repo = monde();
    amende(repo, 'spec: fiche amendée pour L1', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
  it('R2 bord — portée multiple spec(L1,L2) compte pour L1 (mutation : portée sans virgule)', () => {
    const repo = monde();
    amende(repo, 'spec(L1,L2): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
  it('R2 bord — feat(L1) et fix(L1) qui touchent la fiche ne comptent pas : toutes les règles (mutation : tout type compte)', () => {
    const repo = monde();
    amende(repo, 'feat(L1): R2', { R2: 'nouveau' });
    amende(repo, 'fix(L1): R3', { R3: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toBeNull();
  });
});

describe('L552 R3 — bords de la comparaison des règles', () => {
  it('R3 bord — la même règle amendée deux fois par le lot ne compte qu\'une fois', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2 v1', { R2: 'un' });
    amende(repo, 'docs(L1): R2 v2', { R2: 'deux' });
    expect(regles(repo, testsL1(repo, []))).toEqual(['R2']);
  });
  it('R3 bord — règle amendée puis remise à son texte d\'origine : chaque commit du lot compte (mutation : écart global avant/après le lot)', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2 v1', { R2: 'un' });
    amende(repo, 'docs(L1): R2 rétablie', { R2: 'énoncé' });
    expect(regles(repo, testsL1(repo, []))).toEqual(['R2']);
  });
});

describe('L552 R8/R12 — bords des acceptations voisines', () => {
  it('R8 bord — la fiche du voisin écrite « ./docs/specs/x/fiche.yaml » désigne la même fiche (mutation : sans posix.normalize)', () => {
    const repo = monde({ fiche9: `./${FICHE}` });
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
  it('R8 bord — un second fichier d\'acceptation du même lot (acceptation-L1-bis.json) ne partage pas la fiche (mutation : lot non comparé)', () => {
    const repo = monde();
    git(repo, 'rm', '-q', '--', `${DIR}/acceptation-L9.json`);
    git(repo, 'commit', '-q', '-m', 'chore: retire L9');
    ecritTests(repo, 'test/l1b.test.ts', ['R1']);
    const bis = ecritAcc(repo, 'L1', ['test/l1b.test.ts'], { nom: 'acceptation-L1-bis.json' });
    commit(repo, 'test(L1): bis', 'test/l1b.test.ts', bis);
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toBeNull();
  });
  it('R8 bord — spec.dir absent du dépôt : pas de plantage, fiche non partagée, toutes les règles (mutation : non partagée jugée partagée)', () => {
    const repo = monde();
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']), { dir: 'nulle/part', refsOf })).toBeNull();
  });
  it('R12 bord — voisin dont la clé fiche n\'est pas une chaîne : sauté, la fiche reste partagée par L9 (mutation : fiche non vérifiée par parseAcceptation)', () => {
    const repo = monde();
    writeFileSync(join(repo, DIR, 'acceptation-L8.json'), JSON.stringify({ lot: 'L8', fiche: 3, fichiers: ['test/l8.test.ts'], vert: false }));
    commit(repo, 'test(L8): bizarre', `${DIR}/acceptation-L8.json`);
    amende(repo, 'spec(L1): R2', { R2: 'nouveau' });
    expect(regles(repo, testsL1(repo, ['R2']))).toEqual(['R2']);
  });
});
