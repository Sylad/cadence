import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { markDelivered } from '../src/deliver/deliver-mark.js';
import { ecrireEtat, type Lance } from '../src/lead/moteur-etat.js';
import { deliveryLots, gateProgress } from '../src/plan/audit.js';
import { runOfPastPass } from '../src/plan/recurring.js';
import { cad, commit, depot, git, L746, L746_MORT, lePlan, lot, plan, suivant, texteDuPlan } from './recurrent-commun-l1290.js';
import { tempDir } from './helpers.js';

// L1290, défauts de la relecture : ce qui suit la clôture d'un passage (relance d'une récurrence morte, livraison, gate, issues, hooks), lot réel L746.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const DONE = '2026-12-30T12:00:00Z', APRES = '2026-12-30T12:01:00Z', RUN = '2026-11-17T07:18:46.000Z';
const REVUE = 'reviewSince: 2026-10-03\n';
const projet = (texte = L746, tete = '', yaml?: string): string => depot(join(tempDir(), 'cadence'), plan(texte, tete), yaml);
const L = (dir: string) => lePlan(dir).lot('L746');
const notes = (dir: string): string[] => L(dir).notes.map((n) => (n.pass ? `${n.text} : ${n.pass}` : n.text));

describe('L1290 — le run d\'une récurrence relancée est du passage clos', () => {
  /** L'état d'un run intégré du 17-11, tel que le registre des runs l'écrit. */
  function run(dir: string, debut: string): void {
    const runs = join(dir, '..', '.cadence-run');
    mkdirSync(runs, { recursive: true });
    writeFileSync(join(runs, 'x-r1.json'), JSON.stringify({ id: 'r1', repo: dir, lot: 'L746', etat: 'fini-sans-integration', debut, fin: debut, branche: 'main' }));
  }

  it('raf todo, ou last: posé à la main : le run du 17-11 ne retient pas le lot échu ; un run commencé depuis, si', async () => {
    const relance = projet(L746_MORT), main = projet(`${L746}    last: 2026-11-17\n`);
    run(relance, RUN);
    expect((await cad(relance, '2026-12-30T09:00:00Z', 'todo', 'L746')).code).toBe(0);
    run(main, RUN);
    for (const dir of [relance, main]) {
      expect((await suivant(join(dir, '..'), '2026-12-30T09:05:00Z')).next).toMatchObject({ lot: 'L746' });
      run(dir, '2026-12-30T08:00:00.000Z');
      expect((await suivant(join(dir, '..'), '2026-12-30T09:05:00Z')).next).toBeNull();
    }
  });

  it('le moteur, qui se souvient de son lancement du 17-11, relance le lot', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'etat.json'), '[]');
    writeFileSync(join(p, 'cadence.yaml'), `lead:\n  salon: on\nmoteur:\n  machines:\n    - { id: m1, places: 1, lancer: 'true', etat: 'cat ${p}/etat.json' }\n`);
    const dir = depot(join(p, 'cadence'), plan(L746_MORT));
    const lance: Lance = { projet: 'cadence', lot: 'L746', machine: 'm1', a: RUN, run: 'r1', depot: dir, fini: RUN };
    ecrireEtat(home, { lances: [lance], refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
    await cad(dir, '2026-12-30T09:00:00Z', 'todo', 'L746');
    expect((await cad(p, '2026-12-30T09:06:00Z', 'moteur', 'passe')).out).toContain('lancé cadence:L746 sur m1');
  });

  it('sans passed: ni last:, ou sans début lisible, un run n\'est jamais du passage clos', () => {
    expect(runOfPastPass({ every: 30 }, RUN)).toBe(false);
    expect(runOfPastPass({ every: 30, last: '2026-11-17' }, undefined)).toBe(false);
    expect(runOfPastPass({ every: 30, last: '2026-11-17' }, 'illisible')).toBe(false);
    expect(runOfPastPass({ last: '2026-11-17' }, RUN)).toBe(false);
    expect(runOfPastPass({ every: 30, last: '2026-11-17' }, '2026-11-18T12:00:00.000Z')).toBe(false);
  });
});

describe('L1290 — livrer un passage clos', () => {
  const livrable = (dir: string, sha: string, base: string) => deliveryLots(lePlan(dir), dir, sha, base).map(({ blocking, state }) => ({ blocking, state }));

  // Relecture de ce run (défaut 4) : passage redémarré le jour de sa clôture sans instant noté (`passed.opened` absent, démarrage hors raf start).
  it('un commit d\'avant la clôture, le lot redémarré le jour même sans heure de démarrage : il se livre comme du passage clos', async () => {
    const dir = projet(), base = git(dir, 'rev-parse', 'HEAD');
    const sha = commit(dir, 'chore(L746): dépendances', '2026-12-30T10:00:00Z', 'a.txt');
    await cad(dir, DONE, 'done', 'L746');
    await cad(dir, APRES, 'start', 'L746');
    writeFileSync(join(dir, '.cadence/raf.yaml'), texteDuPlan(dir).replace(/, opened: [^ }]+/, ''));
    expect(lePlan(dir).lot('L746')).toMatchObject({ status: 'doing', started: '2026-12-30', passed: { at: '2026-12-30T12:00:00.000Z' } });
    expect(lePlan(dir).lot('L746').passed?.opened).toBeUndefined();
    expect(livrable(dir, sha, base)).toEqual([{ blocking: false, state: 'passage du 2026-12-30 terminé' }]);
  });

  it('raf done puis le commit code + plan : la livraison passe, le post-commit ne redemande pas raf done', async () => {
    const dir = projet(), base = git(dir, 'rev-parse', 'HEAD');
    await cad(dir, '2026-12-30T09:00:00Z', 'start', 'L746');
    await cad(dir, DONE, 'done', 'L746');
    const sha = commit(dir, 'chore(L746): dépendances', APRES, 'a.txt');
    expect(livrable(dir, sha, base)).toEqual([{ blocking: false, state: 'passage du 2026-12-30 terminé' }]);
    expect((await cad(dir, APRES, 'hook', 'post-commit')).err).toBe('raf: L746 est récurrent (prochain dans 30 j), passage du 2026-12-30 fait');
    commit(dir, 'chore(L746): plus tard', '2027-01-05T10:00:00Z', 'a.txt');
    expect((await cad(dir, '2027-01-05T10:01:00Z', 'hook', 'post-commit')).err).toContain('refait : raf done L746');
  });

  it('un --force sans revue se livre comme un lot ordinaire forcé ; le travail du passage suivant, non relu, bloque', async () => {
    const dir = projet(L746, REVUE), base = git(dir, 'rev-parse', 'HEAD');
    await cad(dir, '2026-12-30T09:00:00Z', 'start', 'L746');
    const sha = commit(dir, 'chore(L746): dépendances', '2026-12-30T10:00:00Z', 'a.txt');
    expect(livrable(dir, sha, base)).toEqual([{ blocking: true, state: 'en cours, non relu' }]);
    expect((await cad(dir, DONE, 'done', 'L746', '--force')).code).toBe(0);
    commit(dir, 'plan: L746 terminé', APRES);
    expect(livrable(dir, sha, base)).toEqual([{ blocking: false, state: 'passage du 2026-12-30 terminé' }]);
    // Échu et refait sans raf start : du travail du passage suivant, non relu.
    const neuf = commit(dir, 'chore(L746): janvier', '2027-01-29T10:00:00Z', 'b.txt');
    expect(livrable(dir, neuf, base)).toEqual([{ blocking: true, state: 'à faire, non relu' }]);
  });

  it('passage suivant démarré en avance : le reste du passage clos se livre, son travail à lui bloque', async () => {
    const dir = projet(), base = git(dir, 'rev-parse', 'HEAD');
    await cad(dir, DONE, 'done', 'L746');
    const reste = commit(dir, 'chore(L746): dépendances', APRES, 'a.txt');
    await cad(dir, '2027-01-10T09:00:00Z', 'start', 'L746');
    const neuf = commit(dir, 'chore(L746): janvier', '2027-01-10T10:00:00Z', 'b.txt');
    expect(livrable(dir, reste, base)).toEqual([{ blocking: false, state: 'passage du 2026-12-30 terminé' }]);
    expect(livrable(dir, neuf, base)).toEqual([{ blocking: true, state: 'en cours, non relu' }]);
  });

  const livre = (dir: string, today: string, sha: string): string => {
    const out: string[] = [];
    const dire = (l: string): void => void out.push(l);
    markDelivered({ plan: lePlan(dir), root: dir, today, out: dire, err: dire } as unknown as Parameters<typeof markDelivered>[0], ['L746'], sha);
    return out.join('\n');
  };

  it('livré après raf done : note datée de la livraison, une seule fois par passage, sans delivered: sur le lot à refaire', async () => {
    const dir = projet();
    const sha = commit(dir, 'chore(L746): dépendances', '2026-12-30T10:00:00Z', 'a.txt');
    await cad(dir, DONE, 'done', 'L746');
    commit(dir, 'plan: L746 terminé', APRES);
    expect(livre(dir, '2026-12-31', sha)).toContain('lots marqués livrés : L746');
    const dite = `passage du 2026-12-30 livré le 2026-12-31 (${sha.slice(0, 7)})`;
    expect(notes(dir).at(-1)).toBe(dite);
    expect(L(dir)).toMatchObject({ status: 'todo', last: '2026-12-30', passed: { at: '2026-12-30T12:00:00.000Z', delivered: sha } });
    expect(L(dir).delivered).toBeUndefined();
    const avant = texteDuPlan(dir);
    expect(livre(dir, '2027-01-02', sha)).toBe('');
    expect(texteDuPlan(dir)).toBe(avant);
    expect((await cad(dir, '2027-01-02T09:00:00Z', 'check')).code).toBe(0);
    // Le passage suivant se livre à son tour.
    await cad(dir, '2027-01-29T12:00:00Z', 'done', 'L746');
    commit(dir, 'plan: L746 terminé', '2027-01-29T12:01:00Z');
    expect(livre(dir, '2027-01-30', sha)).toContain('L746');
    expect(notes(dir).filter((n) => n.includes('livré le'))).toHaveLength(2);
  });

  it('jamais fait : une livraison qui le cite n\'écrit rien ; déjà livré avant raf done : la livraison n\'est pas notée deux fois', async () => {
    const dir = projet();
    const sha = commit(dir, 'chore(L746): dépendances', '2026-12-30T10:00:00Z', 'a.txt');
    expect(livre(dir, '2026-12-30', sha)).toBe('');
    const p = lePlan(dir);
    p.setStatus('L746', 'done', '2026-12-30');
    p.markDelivered('L746', { date: '2026-12-30', sha });
    p.closePass('L746', '2026-12-30', { at: '2026-12-30T12:00:00.000Z' });
    p.save();
    commit(dir, 'plan: L746 terminé', APRES);
    expect(livre(dir, '2026-12-31', sha)).toBe('');
    expect(notes(dir).filter((n) => n.includes('livré le'))).toHaveLength(1);
  });
});

describe('L1290 — un passage clos vaut un lot fait pour qui l\'attend', () => {
  it('gate: un récurrent refait compte, un récurrent jamais fait ne compte pas', async () => {
    const dir = projet(`${L746}    spec: true\n${lot('L2', 'Attend', 'gate: { count: 1, spec: true }')}`);
    const compte = () => gateProgress(lePlan(dir).lots(), lePlan(dir).lot('L2'));
    expect(compte()).toMatchObject({ count: 0, met: false });
    await cad(dir, DONE, 'done', 'L746');
    expect(compte()).toMatchObject({ count: 1, met: true });
  });

  it('une issue citée par un récurrent dont un passage est clos et publié est à fermer ; jamais fait, elle reste suivie', async () => {
    const dir = projet(L746.replace('mensuelle', 'mensuelle (issue #20)'));
    writeFileSync(join(dir, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n\n## [1.0.0] - 2026-12-30\n\n- Dépendances (L746).\n');
    const bin = tempDir();
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho \'[{"number":20,"title":"Vieilles dépendances"}]\'\n');
    chmodSync(join(bin, 'gh'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      expect((await cad(dir, DONE, 'lead', 'tour')).out).not.toContain('gh issue close');
      await cad(dir, DONE, 'done', 'L746');
      expect((await cad(dir, DONE, 'lead', 'tour')).out).toContain('mais L746 est publié — la fermer : gh issue close 20');
    } finally {
      process.env.PATH = path;
    }
  });
});

describe('L1290 — hooks et panneau devant un lot récurrent', () => {
  it('hook.autostart: refuse : échu, il se démarre comme un autre (la commande citée marche) ; en sommeil, jamais concerné', async () => {
    const commitEnCours = async (dir: string) => {
      writeFileSync(join(dir, 'a.txt'), 'x');
      git(dir, 'add', 'a.txt');
      process.env.CADENCE_COMMIT_MESSAGE = 'chore(L746): dépendances';
      try {
        return await cad(dir, DONE, 'hook', 'pre-commit');
      } finally {
        delete process.env.CADENCE_COMMIT_MESSAGE;
      }
    };
    const yaml = 'porte:\n  test: "true"\nhook:\n  autostart: refuse\n';
    const echu = projet(L746, '', yaml);
    const refus = await commitEnCours(echu);
    expect(refus.code).not.toBe(0);
    expect(refus.err).toContain('raf start L746');
    expect((await cad(echu, DONE, 'start', 'L746')).code).toBe(0);
    expect((await commitEnCours(echu)).code).toBe(0);
    expect((await commitEnCours(projet(`${L746}    last: 2026-12-20\n`, '', yaml))).code).toBe(0);
  });

  it('les lots non clos du tour --json, que le panneau compte, excluent un récurrent échu ou démarré ; `due` le donne', async () => {
    const dir = projet(L746 + lot('L1', 'Un'));
    const ligne = async () => JSON.parse((await cad(join(dir, '..'), DONE, 'lead', 'tour', '--json')).out)[0] as { lots: { id: string }[]; due?: { id: string }[] };
    const echu = await ligne();
    expect(echu.lots.map((l) => l.id)).toEqual(['L1']);
    expect(echu.due?.map((l) => l.id)).toEqual(['L746']);
    await cad(dir, DONE, 'start', 'L746');
    expect((await ligne()).lots.map((l) => l.id)).toEqual(['L1']);
  });
});
