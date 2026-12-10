// L1044 : un lot à critère ouvert porte une liste finie de cas (`cas:`) avant le code, et un lot ne couvre qu'un outil — `raf start` le dit.
// Un `it` par cas d'acceptation du lot.
import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { commandesDocumentees } from '../src/plan/critere-ouvert-avis.js';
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
    expect(raf(planAvec('Tout changement est vu'), 'drop', 'L1').err).toBe('');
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
    expect([...commandesDocumentees(aide)].sort()).toEqual(['done', 'start', 'x', 'y']);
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
