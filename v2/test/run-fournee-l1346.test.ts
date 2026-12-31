import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lignesLots, lotsJoues } from '../../scripts/fournee-run.mjs';
import { reprenable } from '../../scripts/reponse-revue.mjs';
import { cmdRun } from '../src/run/cli.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { commiteMessage, depotFournee, NOTE_L1351 } from './fournee-l1346-outils.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

// L1346 (D-149, D-140) : cadence run "<demande>" --lot L1 --avec L2,L3. Critères 1, 2, 4, 6 et 7 de la fiche ; plan d'essai : fournee-l1346-outils.ts.
type Appel = { args: string[]; env: NodeJS.ProcessEnv };
const FOURNEE = ['L1346', 'L1347', 'L1348'];
const DITE = 'L1346 + 2 (L1347, L1348)';
const io = (cwd: string) => { const l: string[] = [], err: string[] = []; return { l, err, io: { cwd, env: {} as NodeJS.ProcessEnv, out: (x: string) => l.push(x), err: (x: string) => err.push(x), now: () => new Date() } }; };
const lance = async (repo: string, args: string[], actions: Parameters<typeof fauxClaude>[0] = [], appels: Appel[] = []) => {
  const t = io(repo), code = await cmdRun(args, t.io, fauxClaude(actions, appels), () => null);
  return { code, dit: t.l.join('\n'), err: t.err.join('\n'), appels };
};
const surDisque = (repo: string) => etats(repo)[0] as Etat;
const brief = (a: Appel) => a.args.join('\n');

describe('L1346 critère 1 : l\'état du run porte ses lots', () => {
  it('--avec : lots, porteur en premier, sans doublon, du premier enregistrement à la fin ; la fin nomme les lots sans commit', async () => {
    const repo = depotFournee(), vus: unknown[] = [];
    const r = await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1347, L1348,L1347,L1346', '--hors-ordre'], [(cwd) => {
      vus.push(surDisque(repo).lots);
      commiteMessage(cwd, 'fait.txt', 'feat(L1346): le run dit ses lots');
      commiteMessage(cwd, 'b.txt', 'feat(L1347): la place de chaque lot\n\nPrépare L1349, et la page de L13480.');
    }]);
    expect(r.err).toBe('');
    expect(vus).toEqual([FOURNEE]);
    const e = surDisque(repo);
    expect(e).toMatchObject({ etat: 'integre', lot: 'L1346', lots: FOURNEE, lots_sans_commit: ['L1348'] });
    expect(r.dit).toContain(`lots du run : ${DITE} — ⚠ sans commit : L1348`);
  });

  it('chacun a son commit : la fin le dit ; --liste écrit la fournée', async () => {
    const repo = depotFournee();
    const r = await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1347', '--hors-ordre'], [(cwd) => {
      commiteMessage(cwd, 'fait.txt', 'feat(L1346): a'); commiteMessage(cwd, 'b.txt', 'feat(L1347/t1): b');
    }]);
    expect(r.dit).toContain('lots du run : L1346 + 1 (L1347) — chacun a son commit');
    expect((await lance(repo, ['--liste'])).dit).toContain('· L1346 + 1 (L1347)');
  });

  it('sans --avec, ou --avec du seul porteur : ni lots ni lots_sans_commit dans l\'état, aucune ligne de plus à la fin ni dans --liste', async () => {
    for (const avec of [[], ['--avec', 'L1346']]) {
      const repo = depotFournee(), r = await lance(repo, ['Un lot', '--lot', 'L1346', ...avec, '--hors-ordre'], [commite('fait.txt')]);
      const texte = readFileSync(surDisque(repo).fichier, 'utf8');
      expect(surDisque(repo).etat).toBe('integre');
      expect(texte).not.toMatch(/"lots(_sans_commit)?"/);
      expect(r.dit).not.toContain('lots du run');
      expect((await lance(repo, ['--liste'])).dit).not.toContain('L1346 +');
      expect(brief(r.appels[0])).toContain('Lot du plan : L1346. Cite-le dans chaque message de commit, selon les conventions de commit du dépôt (par exemple feat(L1346): …).');
      expect(brief(r.appels[0])).not.toContain('Les lots de ce run');
    }
  });

  it('question puis --reponse : la reprise garde les lots, et l\'attente ne dit pas encore de lot sans commit', async () => {
    const repo = depotFournee();
    const r = await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1347,L1348', '--hors-ordre'], [(cwd) => writeFileSync(`${cwd}.question.md`, 'Quelle couleur ?\n')]);
    const attente = surDisque(repo);
    expect(attente).toMatchObject({ etat: 'attente', lots: FOURNEE });
    expect(attente.lots_sans_commit).toBeUndefined();
    expect(r.dit).not.toContain('sans commit');
    const fin = repondreRun(attente.id, repo, 'bleu', { exec: fauxClaude([(cwd) => commiteMessage(cwd, 'fait.txt', 'feat(L1348): x')]), out: () => {}, attendre: null });
    expect(fin).toMatchObject({ etat: 'integre', lots: FOURNEE, lots_sans_commit: ['L1346', 'L1347'] });
  });

  it('porte rouge, puis la correction par la même session : les lots restent et le brief de correction les redit', async () => {
    const repo = depotFournee(), appels: Appel[] = [];
    await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1347,L1348', '--hors-ordre'], [(cwd) => commiteMessage(cwd, 'b.txt', 'feat(L1346): sans fait.txt'),
      (cwd) => commiteMessage(cwd, 'fait.txt', 'fix(L1347): la porte')], appels);
    expect(appels).toHaveLength(2);
    expect(brief(appels[1])).toContain('Lots du plan : L1346, L1347, L1348. Fais un commit par lot, dont le message cite l\'id de ce lot, selon les conventions de commit du dépôt (par exemple fix(L1347): …)');
    expect(surDisque(repo)).toMatchObject({ etat: 'integre', lots: FOURNEE, lots_sans_commit: ['L1348'] });
  });

  it('livré à la main puis repris : un lot déjà vu avec un commit n\'est pas redit sans commit, même après une question', async () => {
    const repo = depotFournee();
    await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1347,L1351', '--sans-integration', '--hors-ordre'], [(cwd) => {
      commiteMessage(cwd, 'fait.txt', 'feat(L1346): a'); commiteMessage(cwd, 'b.txt', 'feat(L1347): b');
    }]);
    const { id, branche } = surDisque(repo), o = { out: () => {}, attendre: null };
    expect(surDisque(repo).lots_sans_commit).toEqual(['L1351']);
    git(repo, 'merge', '-q', '--ff-only', branche);
    repondreRun(id, repo, 'corrige', { ...o, exec: fauxClaude([(cwd) => writeFileSync(`${cwd}.question.md`, 'Laquelle ?\n')]) });
    const attente = surDisque(repo);
    expect(attente.etat).toBe('attente');
    expect(lotsJoues(attente)).toEqual(['L1346', 'L1347', 'L1351']); // il attend : il porte encore toute sa fournée
    expect(lignesLots(attente)).toEqual([]);
    repondreRun(id, repo, 'la première', { ...o, exec: fauxClaude([(cwd) => commiteMessage(cwd, 'c.txt', 'fix(L1346): c')]) });
    expect(surDisque(repo).lots_sans_commit).toEqual(['L1351']);
    expect(lotsJoues(surDisque(repo))).toEqual(['L1346', 'L1347']);
  });

  it('un run rendu sans intégration nomme aussi ses lots sans commit ; le commit de contrat ne compte pas pour un travail', async () => {
    const repo = depotFournee();
    const r = await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1347', '--sans-integration', '--hors-ordre'], [(cwd) => commiteMessage(cwd, 'fait.txt', 'feat(L1347): x')]);
    expect(surDisque(repo)).toMatchObject({ etat: 'fini-sans-integration', lots: ['L1346', 'L1347'], lots_sans_commit: ['L1346'] });
    expect(r.dit).toContain('⚠ sans commit : L1346');
  });
});

describe('L1346 critère 2 : refus avant tout lancement', () => {
  const refuse = async (repo: string, args: string[], dit: string) => {
    const r = await lance(repo, ['Une demande', ...args]);
    expect(r.code).toBe(2);
    expect(r.err.split('\n')).toHaveLength(1);
    expect(r.err).toContain(dit);
    expect(r.appels).toEqual([]);
    expect(existsSync(join(dirname(repo), '.cadence-run'))).toBe(false); // ni worktree, ni état, ni journal
  };
  it.each([
    ['sans --lot', ['--avec', 'L1347'], '--avec L1347 refusé : --lot manque'],
    ['id absent du plan', ['--lot', 'L1346', '--avec', 'L134'], '--avec refusé : L134 n\'est pas un lot du plan'],
    ['lot clos', ['--lot', 'L1346', '--avec', 'L1330'], 'L1330 est clos (done) au plan'],
    ['lot abandonné', ['--lot', 'L1346', '--avec', 'L1338'], 'L1338 est abandonné (dropped) au plan'],
    ['porteur clos', ['--lot', 'L1330', '--avec', 'L1346'], 'L1330 est clos (done) au plan'],
    ['dépendance ouverte hors de la fournée', ['--lot', 'L1346', '--avec', 'L1347,L1349'], 'L1349 dépend de L1348, encore ouvert et hors de la fournée'],
    ['en arrière-plan aussi', ['--lot', 'L1346', '--avec', 'L1330', '--fond'], 'L1330 est clos (done) au plan'],
  ])('%s', async (_nom, args, dit) => refuse(depotFournee(), args, dit));

  it('sur une reprise ou une relecture : refusé, le lot nommé', async () => {
    const repo = depotFournee();
    for (const [args, dit] of [[['--reponse', 'x', 'oui', '--avec', 'L1347'], 'un run repris garde les lots'], [['x', '--relire', '--lot', 'L1346', '--avec', 'L1347'], '--relire ne lance aucun run']] as const) {
      const r = await lance(repo, [...args]);
      expect([r.code, r.err.split('\n').length]).toEqual([2, 1]);
      expect(r.err).toContain(dit); expect(r.err).toContain('L1347');
    }
  });

  it('plan illisible : refusé, les lots nommés', async () => refuse(depot(), ['--lot', 'L1', '--avec', 'L2'], 'L1, L2 non vérifiés'));

  it('--avec vide ou à virgule en trop : refusé, la forme attendue dite', async () => {
    for (const v of ['', 'L1347,']) await refuse(depotFournee(), ['--lot', 'L1346', '--avec', v], `--avec ${v} refusé : une liste d'ids séparés par des virgules est attendue (--avec L2,L3)`);
  });

  it('lot porté ou tenu par un run vivant, porteur comme passager : refusé tant qu\'il vit, permis ensuite', async () => {
    const repo = depotFournee(), vus: { code: number; err: string }[] = [];
    const attendus: Promise<unknown>[] = [];
    await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1347', '--hors-ordre'], [(cwd) => {
      // cmdRun va jusqu'au refus sans rendre la main : le run est vivant pendant tout l'essai
      for (const args of [['--lot', 'L1351', '--avec', 'L1346'], ['--lot', 'L1347', '--avec', 'L1351']]) attendus.push(lance(repo, ['Autre', ...args]).then((r) => vus.push(r)));
      commiteMessage(cwd, 'fait.txt', 'feat(L1346): x');
    }]);
    await Promise.all(attendus);
    const id = surDisque(repo).id;
    expect(vus.map((v) => [v.code, v.err])).toEqual([
      [2, `cadence run : --avec refusé : L1346 est déjà porté par le run ${id}, vivant (L1346 + 1 (L1347)) (L1346)`],
      [2, `cadence run : --avec refusé : L1347 est déjà porté par le run ${id}, vivant (L1346 + 1 (L1347)) (L1346)`],
    ]);
    const apres = await lance(repo, ['Suite', '--lot', 'L1351', '--avec', 'L1346', '--hors-ordre'], [(cwd) => commiteMessage(cwd, 'c.txt', 'feat(L1351): y')]);
    expect(apres.err).toBe('');
  });
});

describe('L1346 critère 2 : un run arrêté qui se reprend porte encore ses lots', () => {
  /** Un run de L1346 et L1351 arrêté sur une question. */
  const enAttente = async () => {
    const repo = depotFournee();
    await lance(repo, ['La salle v3', '--lot', 'L1346', '--avec', 'L1351', '--hors-ordre'], [(cwd) => writeFileSync(`${cwd}.question.md`, 'Quelle couleur ?\n')]);
    return { repo, e: surDisque(repo) };
  };
  const autre = (repo: string) => lance(repo, ['Autre', '--lot', 'L1351', '--avec', 'L1346', '--hors-ordre'], [(cwd) => commiteMessage(cwd, 'fait.txt', 'feat(L1351): x')]);

  it('en attente d\'une réponse : refusé, le run et ses deux gestes dits ; le geste de clôture conseillé marche et libère le lot', async () => {
    const { repo, e } = await enAttente(), r = await autre(repo);
    expect([r.code, r.err]).toEqual([2, `cadence run : --avec refusé : L1351 est encore porté par le run ${e.id}, en attente (L1346 + 1 (L1351)) : `
      + `cadence run --reponse ${e.id} "<réponse>" le reprend, cadence run --clore ${e.id} --abandon "<raison>" le clôt (L1346)`]);
    expect((await lance(repo, ['--clore', e.id, '--abandon', 'sans objet'])).code).toBe(0);
    expect((await autre(repo)).err).toBe('');
  });

  it('coupé par le quota ou interrompu : refusé de même ; un lot voisin (L134) ou un run plus récent qui l\'a rejoué ne bloquent pas', async () => {
    for (const etat of ['quota', 'en-cours']) {
      const { repo, e } = await enAttente();
      writeFileSync(e.fichier, JSON.stringify({ ...e, etat }));
      expect((await autre(repo)).err, etat).toContain(`porté par le run ${e.id}, en ${etat}`);
    }
    const { repo, e } = await enAttente();
    writeFileSync(e.fichier, JSON.stringify({ ...e, lot: 'L134', lots: undefined }));
    expect((await autre(repo)).err).toBe('');
    const b = await enAttente();
    writeFileSync(b.e.fichier.replace(b.e.id, 'plus-recent'), JSON.stringify({ ...b.e, id: 'plus-recent', etat: 'integre', debut: '2099-01-01T00:00:00.000Z' }));
    expect((await autre(b.repo)).err).toBe('');
  });

  it('worktree disparu : la commande neuve que la reprise conseille passe la garde', async () => {
    const { repo, e } = await enAttente();
    git(repo, 'worktree', 'remove', '--force', e.worktree);
    const dit = await lance(repo, ['--reponse', e.id, 'bleu']);
    expect([dit.code, dit.err.includes('--lot \'L1346\' --avec L1351')]).toEqual([3, true]);
    expect((await lance(repo, ['Suite', '--lot', 'L1346', '--avec', 'L1351', '--hors-ordre'], [(cwd) => commiteMessage(cwd, 'fait.txt', 'feat(L1346): x')])).err).toBe('');
  });

  it('session disparue : le run ne se reprend plus, avec un transcript il se reprend', async () => {
    const { e } = await enAttente(), home = join(dirname(e.fichier), 'config'), d = join(home, 'projects', 'x');
    expect(reprenable(e, { CLAUDE_CONFIG_DIR: home })).toBe(false);
    mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${e.session}.jsonl`), '');
    expect(reprenable(e, { CLAUDE_CONFIG_DIR: home })).toBe(true);
  });
});

describe('L1346 critère 4 : la session reçoit ses lots', () => {
  it('titre et notes de chacun, un commit par lot citant son id', async () => {
    const repo = depotFournee(), r = await lance(repo, ['x', '--lot', 'L1346', '--avec', 'L1351', '--hors-ordre'], [commite('fait.txt')]);
    const b = brief(r.appels[0]);
    expect(b).toContain('Lots du plan : L1346, L1351. Fais un commit par lot, dont le message cite l\'id de ce lot');
    expect(b).toContain('### L1346 : Un run dit lui-même les lots qu\'il porte');
    expect(b).toContain(`### L1351 : Porte sur une autre machine`);
    expect(b).toContain(`- 2026-12-31 : ${NOTE_L1351}`);
  });
});

describe('L1346 critère 7 : un état sans lots se lit comme avant', () => {
  it('un état d\'une version antérieure, avec un lots mal formé ou sans, se liste sans note de fournée', async () => {
    const repo = depotFournee();
    executerRun({ repo, demande: 'x', lot: 'L1346', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    const e = surDisque(repo), avant = (await lance(repo, ['--liste'])).dit;
    for (const lots of [null, 'L1347', [], ['L1346']]) {
      writeFileSync(e.fichier, JSON.stringify({ ...e, lots }));
      expect((await lance(repo, ['--liste'])).dit).toBe(avant);
    }
  });
});
