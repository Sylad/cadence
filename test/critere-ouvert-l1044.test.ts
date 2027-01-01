// L1044 : un lot à critère ouvert porte une liste finie de cas (`cas:`) avant le code, et un lot ne couvre qu'un outil — `raf start` le dit.
// Un `it` par cas d'acceptation du lot.
import { describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { commandesDocumentees, marqueurOuvert } from '../src/plan/critere-ouvert-avis.js';
import { parse } from 'yaml';
import { holdRepo } from '../src/repo/repo-held.js';
import { gitRepo } from './helpers.js';

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-10' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-10T09:30:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un plan d'un lot L1 dont l'entrée reçoit en plus les lignes YAML données (indentées sous le lot). */
function planAvec(title: string, extra: string[] = []): string {
  const dir = gitRepo();
  raf(dir, 'init', '--project', 'demo');
  raf(dir, 'add', 'x');
  const file = join(dir, '.cadence/raf.yaml');
  const yaml = readFileSync(file, 'utf8').replace(/title: x\n/, `title: ${JSON.stringify(title)}\n${extra.map((l) => `    ${l}\n`).join('')}`);
  writeFileSync(file, yaml);
  return dir;
}

describe('L1044 — critère ouvert au raf start', () => {
  it('C1 : marqueur dans le titre sans cas: → avis sur stderr, le lot démarre quand même', () => {
    const dir = planAvec('Golden master : jamais un faux zéro sur les commandes');
    const r = raf(dir, 'start', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).toBe('L1 → doing');
    expect(r.err).toMatch(/^raf: L1 : critère ouvert \(« jamais un faux »\) sans liste finie de cas d'acceptation — écrire la section cas: de sa fiche \(ecran\.lot: L1\) ou la clé cas: du lot/);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('status: doing');
  });

  it('C2 : marqueur dans le goal ou une note, sans casse ni apostrophe typographique, est lu aussi', () => {
    expect(raf(planAvec('Golden', ['goal: "Tout Changement de sortie est vu"']), 'start', 'L1').err).toMatch(/« tout changement »/);
    expect(raf(planAvec('Golden', ['notes:', '  - { date: 2026-12-03, text: "chaque  commande documentée" }']), 'start', 'L1').err).toMatch(/« chaque commande »/);
  });

  it('C3 : le même lot avec une liste finie de cas → aucun avis, et raf show liste les cas', () => {
    const dir = planAvec('cadence release : jamais un faux zéro', ['cas: ["aucun fragment : refus", "un Fixed : patch"]']);
    const r = raf(dir, 'start', 'L1');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    const show = raf(dir, 'show', 'L1').out;
    expect(show).toContain('cas 1 : aucun fragment : refus');
    expect(show).toContain('cas 2 : un Fixed : patch');
  });

  it('C4 : critère ouvert sur plusieurs outils → avis « couper un lot par outil », même avec des cas', () => {
    const dir = planAvec('Tout changement de cadence run et de cadence release est vu', ['cas: ["raf start sans cas : avis"]']);
    const r = raf(dir, 'start', 'L1');
    expect(r.err).toBe('raf: L1 : critère ouvert sur plusieurs outils (cadence run, cadence release, raf start) — couper un lot par outil (docs/raf.md#open-criterion-a-finite-list-of-cases-l1044)');
  });

  it('C5 : un outil seul, cité deux fois, n\'est pas « plusieurs outils »', () => {
    const r = raf(planAvec('Tout changement de cadence run', ['cas: ["cadence run sans pièce : refus"]']), 'start', 'L1');
    expect(r.err).toBe('');
  });

  it('C6 : lot sans marqueur → aucun avis, même sans cas: et avec plusieurs outils', () => {
    expect(raf(planAvec('cadence run et cadence release : le niveau suit le CHANGELOG'), 'start', 'L1').err).toBe('');
  });

  it('C7 : sous-lot (L1/t1) → aucun avis', () => {
    const dir = planAvec('Tout changement est vu');
    raf(dir, 'add', 'étape', '--parent', 'L1');
    expect(raf(dir, 'start', 'L1/t1').err).toBe('');
  });

  it('C8 : cas: mal formé → problème de raf check, la clé est ignorée (avis de lot sans cas)', () => {
    for (const bad of ['cas: "un seul texte"', 'cas: []', 'cas: ["ok", ""]', 'cas: [1, 2]']) {
      const dir = planAvec('Tout changement est vu', [bad]);
      const check = raf(dir, 'check');
      expect(check.code, bad).toBe(1);
      expect(check.out + check.err, bad).toMatch(/cas : une liste de cas d'acceptation attendue/);
      expect(raf(dir, 'start', 'L1').err, bad).toMatch(/sans liste finie de cas/);
    }
  });

  it('C9 : raf done et raf drop ne disent rien du critère (le même lot au start, lui, est signalé)', () => {
    expect(raf(planAvec('Tout changement est vu'), 'start', 'L1').err).toMatch(/sans liste finie de cas/);
    const done = raf(planAvec('Tout changement est vu'), 'done', 'L1', '--force');
    expect(done.out).toContain('L1 → done');
    expect(done.err).not.toMatch(/critère ouvert/);
    expect(raf(planAvec('Tout changement est vu'), 'drop', 'L1', '--reason', 'plus utile').err).toBe('');
  });
});

/** Une fiche back minimale `docs/specs/<écran>/fiche.yaml` reliée au lot par `ecran.lot` (ou `sujet.lot`), avec `n` cas. */
function ficheAvec(dir: string, n: number, lien: 'ecran' | 'sujet' = 'ecran', lot = 'L1', base = 'docs/specs'): void {
  const cas = Array.from({ length: n }, (_, i) => `  - { id: C${i + 1}, titre: "cas ${i + 1}" }`).join('\n');
  mkdirSync(join(dir, base, 'golden'), { recursive: true });
  writeFileSync(join(dir, base, 'golden', 'fiche.yaml'), `${lien}:\n  lot: ${lot}\ncas:${n ? `\n${cas}` : ' []'}\n`);
}

describe('L1044 revue r1 — la fiche du lot porte les cas', () => {
  it('C10 : fiche reliée par ecran.lot avec 6 cas → aucun avis « sans cas », le lot démarre', () => {
    const dir = planAvec('Golden master : jamais un faux zéro');
    ficheAvec(dir, 6);
    const r = raf(dir, 'start', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).toBe('L1 → doing');
    expect(r.err).toBe('');
  });

  it('C11 : fiche reliée par sujet.lot → lue aussi', () => {
    const dir = planAvec('Golden master : jamais un faux zéro');
    ficheAvec(dir, 2, 'sujet');
    expect(raf(dir, 'start', 'L1').err).toBe('');
  });

  it('C12 : fiche d\'un autre lot, ou fiche du lot sans cas → avis, qui nomme la fiche avant la clé du lot', () => {
    const autre = planAvec('Golden master : jamais un faux zéro');
    ficheAvec(autre, 6, 'ecran', 'L2');
    expect(raf(autre, 'start', 'L1').err).toMatch(/sans liste finie de cas d'acceptation — écrire la section cas: de sa fiche \(ecran\.lot: L1\) ou la clé cas: du lot/);
    const vide = planAvec('Golden master : jamais un faux zéro');
    ficheAvec(vide, 0);
    expect(raf(vide, 'start', 'L1').err).toMatch(/sans liste finie de cas/);
  });

  it('C13 : le dossier des fiches suit porte.spec.dir de cadence.yaml', () => {
    const avec = (porte: boolean) => {
      const dir = planAvec('Golden master : jamais un faux zéro');
      ficheAvec(dir, 1, 'ecran', 'L1', 'specs');
      if (porte) writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  spec:\n    dir: specs\n');
      return raf(dir, 'start', 'L1').err;
    };
    expect(avec(false)).toMatch(/sans liste finie de cas/);
    expect(avec(true)).toBe('');
  });
});

describe('L1044 revue r1 — un outil est une commande documentée', () => {
  it('C14 : « cadence peut lire » n\'est pas un outil : un seul outil (cadence run), aucun avis', () => {
    expect(raf(planAvec('Tout changement de la liste que cadence peut lire, et cadence run', ['cas: ["un"]']), 'start', 'L1').err).toBe('');
  });

  it('C15 : deux commandes documentées, dont une en 2e colonne de l\'aide (« raf start <id>   raf done <id>   raf drop <id> ») → avis plusieurs outils', () => {
    expect(raf(planAvec('Tout changement de raf drop et de cadence run', ['cas: ["un"]']), 'start', 'L1').err).toMatch(/plusieurs outils \(raf drop, cadence run\)/);
  });
});

describe('L1044 revue r1 — commandes lues dans l\'aide', () => {
  it('C17 : début de ligne, 2e colonne et alternatives a|b comptent ; la prose de l\'aide, non', () => {
    const aide = 'titre : cadence fait\n  raf start <id>        raf done <id>\n  cadence x|y   ce que cadence peut lire, raf le dit\n';
    expect([...commandesDocumentees(aide)].sort()).toEqual(['cadence x', 'cadence y', 'raf done', 'raf start']);
  });
});

describe('L1044 revue r1 — plan tenu par un autre outil', () => {
  it('C16 : la clé cas mappée par plan.fields est lue (raf show la liste) ; sans mappage, rien', () => {
    const dir = gitRepo();
    const config = (cas: string) => `plan:\n  path: suivi/taches.yaml\n  project: demo\n  lots: taches\n  fields:\n    title: titre\n${cas}`;
    mkdirSync(join(dir, 'suivi'), { recursive: true });
    writeFileSync(join(dir, 'suivi/taches.yaml'), 'taches:\n  - { id: L1, titre: "Tout changement est vu", status: todo, acceptation: ["aucun fragment : refus"] }\n');
    writeFileSync(join(dir, 'cadence.yaml'), config('    cas: acceptation\n'));
    expect(raf(dir, 'show', 'L1').out).toContain('cas 1 : aucun fragment : refus');
    writeFileSync(join(dir, 'cadence.yaml'), config(''));
    expect(raf(dir, 'show', 'L1').out).not.toContain('cas 1');
  });
});

// Revue r2 (.cadence/revues/cadence-L1044.md) : un test par scénario de la revue, Claude puis Codex.
describe('L1044 revue r2 — import d\'un plan étranger qui porte des cas', () => {
  const config = (cas: string) => `plan:\n  path: suivi/taches.yaml\n  project: demo\n  lots: taches\n  fields:\n    title: titre\n${cas}`;
  const projet = (source: string, cas: string) => {
    const dir = gitRepo();
    mkdirSync(join(dir, 'suivi'), { recursive: true });
    writeFileSync(join(dir, 'suivi/taches.yaml'), source);
    writeFileSync(join(dir, 'cadence.yaml'), config(cas));
    return dir;
  };
  const natif = (dir: string) => (parse(readFileSync(join(dir, 'tmp/natif.yaml'), 'utf8')) as { lots: Record<string, unknown>[] }).lots;

  it('R2-1 (Claude, majeur 1) : la clé mappée est recopiée en cas: natif, et revient sous sa clé d\'origine', () => {
    const dir = projet('taches:\n  - { id: L1, titre: "Tout changement est vu", status: todo, acceptation: ["aucun fragment : refus", "un Fixed : patch"] }\n', '    cas: acceptation\n');
    const r = raf(dir, 'import', '--from-config', '--verify', '--out', 'tmp/natif.yaml');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/sans perte/);
    expect(natif(dir)[0]!.cas).toEqual(['aucun fragment : refus', 'un Fixed : patch']);
    expect(natif(dir)[0]).not.toHaveProperty('acceptation');
    expect(raf(dir, 'import', '--from-config', '--out', '.cadence/raf.yaml', '--force').code).toBe(0);
    writeFileSync(join(dir, 'origine.yaml'), config('    cas: acceptation\n'));
    writeFileSync(join(dir, 'cadence.yaml'), '');
    expect(raf(dir, 'import', '--to-config', '--config', 'origine.yaml', '--out', 'tmp/retour.yaml').code).toBe(0);
    const retour = (parse(readFileSync(join(dir, 'tmp/retour.yaml'), 'utf8')) as { taches: Record<string, unknown>[] }).taches;
    expect(retour[0]!.acceptation).toEqual(['aucun fragment : refus', 'un Fixed : patch']);
  });

  it('R2-2 (Codex) : cas: null non mappé n\'est pas refusé comme clé native, il reste nul et le contrôle dit sans perte', () => {
    const dir = projet('taches:\n  - { id: L1, titre: "Lot", status: todo, cas: null }\n', '');
    const sec = raf(dir, 'import', '--from-config', '--dry-run', '--out', 'tmp/natif.yaml');
    expect(sec.code, sec.err).toBe(0);
    const r = raf(dir, 'import', '--from-config', '--verify', '--out', 'tmp/natif.yaml');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/sans perte/);
    expect(natif(dir)[0]!.cas).toBeNull();
    // Une liste sous `cas` non mappée est lue sous son propre nom : recopiée.
    const liste = projet('taches:\n  - { id: L1, titre: "Lot", status: todo, cas: ["x"] }\n', '');
    expect(raf(liste, 'import', '--from-config', '--verify', '--out', 'tmp/natif.yaml').code).toBe(0);
    expect(natif(liste)[0]!.cas).toEqual(['x']);
  });
});

describe('L1044 revue r2 — une lecture des fiches qui casse ne fait pas échouer raf start', () => {
  it('R2-3 (Claude mineur 3, Codex) : docs/specs est un fichier → code 0, lot doing, l\'avis « sans cas » seul', () => {
    const dir = planAvec('Golden master : jamais un faux zéro');
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs/specs'), 'pas un dossier\n');
    const r = raf(dir, 'start', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).toBe('L1 → doing');
    expect(r.err).toMatch(/^raf: L1 : critère ouvert \(« jamais un faux »\) sans liste finie de cas/);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('status: doing');
  });

  it.skipIf(process.getuid?.() === 0)('R2-3b : dossier des fiches illisible → code 0, l\'avis dit que la vérification n\'a pas eu lieu et que le lot est démarré', () => {
    const dir = planAvec('Golden master : jamais un faux zéro');
    mkdirSync(join(dir, 'docs/specs'), { recursive: true });
    chmodSync(join(dir, 'docs/specs'), 0o000);
    try {
      const r = raf(dir, 'start', 'L1');
      expect(r.code).toBe(0);
      expect(r.out).toBe('L1 → doing');
      expect(r.err).toMatch(/^raf: L1 : critère ouvert non vérifié \(.*EACCES.*\) — le lot est bien passé à doing$/);
    } finally {
      chmodSync(join(dir, 'docs/specs'), 0o755);
    }
  });
});

describe('L1044 revue r2 — raf start mis en attente sur une branche tenue', () => {
  it('R2-4 (Codex) : l\'avis est dit à la mise en attente, puis à l\'application quand le lot passe à doing', () => {
    const dir = planAvec('Golden master : jamais un faux zéro');
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    let attente;
    try {
      attente = raf(dir, 'start', 'L1');
    } finally {
      unhold();
    }
    expect(attente.code, attente.err).toBe(0);
    expect(attente.out).toMatch(/mis en attente/);
    expect(attente.err).toMatch(/^raf: L1 : critère ouvert \(« jamais un faux »\) sans liste finie de cas/m);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).not.toContain('status: doing');
    const app = raf(dir, 'attente', 'appliquer');
    expect(app.code, app.out + app.err).toBe(0);
    expect(app.out).toMatch(/L1 → doing/);
    expect(app.err).toMatch(/^raf: L1 : critère ouvert \(« jamais un faux »\) sans liste finie de cas/m);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('status: doing');
  });
});

/** Une fiche `docs/specs/golden/fiche.yaml` du lot L1 dont la section cas: est le YAML donné. */
function ficheBrute(dir: string, cas: string): void {
  mkdirSync(join(dir, 'docs/specs/golden'), { recursive: true });
  writeFileSync(join(dir, 'docs/specs/golden/fiche.yaml'), `sujet:\n  lot: L1\ncas: ${cas}\n`);
}

describe('L1044 revue r2 — les cas de la fiche comptent pour les outils, et seulement s\'ils sont des cas', () => {
  it('R2-5 (Codex) : lot sur cadence run, cas de fiche sur cadence release → avis « plusieurs outils »', () => {
    const dir = planAvec('Tout changement de cadence run est vu');
    ficheBrute(dir, '[{ id: C1, titre: "cadence release sans fragment : refus", nominal: ["raf start L1"] }]');
    expect(raf(dir, 'start', 'L1').err).toBe('raf: L1 : critère ouvert sur plusieurs outils (cadence run, cadence release, raf start) — couper un lot par outil (docs/raf.md#open-criterion-a-finite-list-of-cases-l1044)');
  });

  it('R2-6 (Codex) : fiche liée avec cas: [null], [{}] ou un cas sans titre → l\'avis « sans cas » reste', () => {
    for (const cas of ['[null]', '[{}]', '[{ id: C1, titre: "  " }]', '["un texte"]']) {
      const dir = planAvec('Golden master : jamais un faux zéro');
      ficheBrute(dir, cas);
      expect(raf(dir, 'start', 'L1').err, cas).toMatch(/sans liste finie de cas/);
    }
  });
});

describe('L1044 revue r2 — un outil est une commande documentée sous cet outil', () => {
  it('R2-7 (Codex, Claude mineur 2) : « raf list » et « cadence list », « cadence release (raf release) » ne font qu\'un outil réel → aucun avis', () => {
    expect(raf(planAvec('Tout changement de raf list et cadence list', ['cas: ["un"]']), 'start', 'L1').err).toBe('');
    expect(raf(planAvec('Tout changement de cadence release (raf release)', ['cas: ["un"]']), 'start', 'L1').err).toBe('');
    // Deux outils réels gardent l'avis.
    expect(raf(planAvec('Tout changement de raf list et cadence release', ['cas: ["un"]']), 'start', 'L1').err).toMatch(/plusieurs outils \(raf list, cadence release\)/);
  });
});

describe('L1044 revue r2 — un marqueur est cherché dans chaque texte à part', () => {
  it('R2-8 (Codex) : titre « Comparer tout » et note « Changement planifié » → aucun avis ; le marqueur entier dans une note, si', () => {
    expect(raf(planAvec('Comparer tout', ['notes:', '  - { date: 2026-12-03, text: "Changement planifié pour demain" }']), 'start', 'L1').err).toBe('');
    expect(raf(planAvec('Comparer tout', ['goal: "changement de sortie"']), 'start', 'L1').err).toBe('');
    expect(raf(planAvec('Comparer', ['notes:', '  - { date: 2026-12-03, text: "Tout changement planifié" }']), 'start', 'L1').err).toMatch(/« tout changement »/);
  });
});

describe('L1044 passe 4 — revue du 10-12', () => {
  it('P4-1 (majeur 1) : un lot sans critère ouvert dont une note dit « dans tous les cas » → aucun avis ; les deux notes réelles du plan non plus', () => {
    const note = 'Revue — mineur : la grille s\'applique dans tous les cas.';
    expect(raf(planAvec('Golden master', ['notes:', `  - { date: 2026-12-10, text: ${JSON.stringify(note)} }`]), 'start', 'L1').err).toBe('');
    const reel = readFileSync(join(__dirname, '../.cadence/raf.yaml'), 'utf8').split('\n')
      .filter((l) => /retiré dans tous les cas|s'applique dans tous les cas/.test(l));
    expect(reel.length).toBeGreaterThanOrEqual(2);
    for (const l of reel) expect(marqueurOuvert(l), l).toBeNull();
    expect(marqueurOuvert('En tous les cas, rien.')).toBeNull();
  });

  it('P4-1b : mots entiers — « many changes », « install commands », « atous les cas » ne portent aucun marqueur ; le marqueur seul, si', () => {
    for (const t of ['many changes to the help', 'install commands first', 'atous les cas', 'tout changements']) expect(marqueurOuvert(t), t).toBeNull();
    expect(raf(planAvec('Golden : many changes to install commands'), 'start', 'L1').err).toBe('');
    expect(marqueurOuvert('Any change of output is seen')).toBe('any change');
    expect(marqueurOuvert('run all commands.')).toBe('all commands');
    expect(marqueurOuvert('« tous les cas » listés')).toBe('tous les cas');
    // Une locution exclue n'efface que sa propre occurrence : le marqueur ailleurs dans le même texte reste.
    expect(marqueurOuvert('dans tous les cas, couvrir tous les cas')).toBe('tous les cas');
  });

  it('P4-2 (mineur 2) : une commande après « | » dans l\'aide compte — cadence migrate et cadence run → avis plusieurs outils', () => {
    expect(commandesDocumentees(raf(gitRepo(), '--help').out).has('cadence migrate')).toBe(true);
    expect([...commandesDocumentees('  raf migrate [--x] | cadence migrate [--x]   texte | ce que raf dit\n')].sort()).toEqual(['cadence migrate', 'raf migrate']);
    expect(raf(planAvec('Tout changement de cadence migrate et de cadence run', ['cas: ["un"]']), 'start', 'L1').err).toMatch(/plusieurs outils \(cadence migrate, cadence run\)/);
  });

  it('P4-3 (mineur 3) : la carte ne dit plus que les commandes viennent des tables de run', () => {
    const carte = readFileSync(join(__dirname, '../.cadence/carte.md'), 'utf8');
    const debut = carte.indexOf('## raf start : lot à critère ouvert (L1044');
    expect(debut).toBeGreaterThan(-1);
    const fin = carte.indexOf('\n## ', debut + 3);
    const section = carte.slice(debut, fin === -1 ? undefined : fin);
    expect(section).toMatch(/lue seulement dans `HELP`/);
    expect(section).not.toMatch(/tables de `?run/);
  });

  it.skipIf(process.getuid?.() === 0)('P4-4 (mineur 4) : mis en attente avec un dossier de fiches illisible → l\'avis dit le start en attente, pas « passé à doing » ; à l\'application, passé à doing', () => {
    const dir = planAvec('Golden master : jamais un faux zéro');
    mkdirSync(join(dir, 'docs/specs'), { recursive: true });
    chmodSync(join(dir, 'docs/specs'), 0o000);
    try {
      const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
      let attente;
      try {
        attente = raf(dir, 'start', 'L1');
      } finally {
        unhold();
      }
      expect(attente.code, attente.err).toBe(0);
      expect(attente.out).toMatch(/mis en attente/);
      expect(attente.err).toMatch(/^raf: L1 : critère ouvert non vérifié \(.*EACCES.*\) — le start reste en attente, le lot n'est pas encore démarré$/m);
      expect(attente.err).not.toMatch(/passé à doing/);
      expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).not.toContain('status: doing');
      const app = raf(dir, 'attente', 'appliquer');
      expect(app.code, app.out + app.err).toBe(0);
      expect(app.err).toMatch(/^raf: L1 : critère ouvert non vérifié \(.*EACCES.*\) — le lot est bien passé à doing$/m);
      expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('status: doing');
    } finally {
      chmodSync(join(dir, 'docs/specs'), 0o755);
    }
  });
});
