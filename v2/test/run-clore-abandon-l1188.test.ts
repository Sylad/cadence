// L1138, L1188, L1242 : la question d'un run dont le lot a été fait autrement restait à l'écran sans fin, --clore la refusait (« il se reprend »).
// Entrée réelle : le run cadence-20261211191457-1096015 (L1126), en attente d'une réponse, son lot relancé puis clos (relevé du 30-12 de la fiche) ;
// son lot, son état et la forme de sa question sont repris ici, dans un dépôt jetable (les vrais états ne se closent pas depuis un test).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { ARCHIVES, clore } from '../src/run/clore.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';

const lancer = async (repo: string, ...a: string[]) => {
  const l: string[] = [], code = await cmdRun(a, { cwd: repo, env: {}, now: () => new Date(), out: (x: string) => l.push(x), err: (x: string) => l.push(x) });
  return { code, texte: l.join('\n') };
};
const lu = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const plan = (repo: string, statut: string, tache = 'todo') => {
  writeFileSync(join(repo, '.cadence', 'raf.yaml'), `project: Essai\nlots:\n  - id: L1126\n    title: "La salle des machines"\n    status: ${statut}\n${statut === 'done' ? '    finished: 2026-12-12\n' : ''}`
    + `    tasks:\n      - { id: t1, title: "Les flèches", status: ${tache} }\n`);
};
/** Un run rendu avec un commit non intégré (porte rouge), mis dans l'état `champs` : ce que laisse sur disque un run que plus aucun processus ne tient. */
function run(champs: Partial<Etat>, statut = 'doing', tache?: string): { repo: string; e: Etat } {
  const repo = depot('test -f jamais.txt');
  mkdirSync(join(repo, '.cadence')); plan(repo, statut, tache); git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
  const e0 = executerRun({ repo, demande: 'La salle des machines', exec: fauxClaude([commite('fait.txt')]), out: () => {}, attendre: null });
  expect(e0.etat).toBe('porte-rouge');
  const e = { ...e0, lot: 'L1126', detail: 'Quelle disposition garder ?', ...champs };
  writeFileSync(e.fichier, JSON.stringify(e));
  return { repo, e };
}
/** Rien n'a bougé : l'état, le worktree, la branche, aucune archive. */
const intact = (repo: string, e: Etat, avant: string) => {
  expect(readFileSync(e.fichier, 'utf8')).toBe(avant);
  expect(existsSync(e.worktree)).toBe(true);
  expect(git(repo, 'branch', '--list', e.branche)).not.toBe('');
  expect(git(repo, 'for-each-ref', ARCHIVES)).toBe('');
};
const RAISON = 'lot relancé autrement';

describe('cadence run --clore <id> --abandon "<raison>" (L1188)', () => {
  for (const etat of ['attente', 'interrompu', 'quota'] as const) {
    it(`C1, C3 — un run ${etat} que rien ne tient est clos : tête archivée, worktree et branche retirés, raison dans l'état et dans --liste`, async () => {
      const { repo, e } = run({ etat: etat === 'interrompu' ? 'en-cours' : etat }); // interrompu : en-cours sur disque, sans processus
      const tete = git(repo, 'rev-parse', e.branche);
      const r = await lancer(repo, '--clore', e.id, '--abandon', RAISON);
      expect(r).toMatchObject({ code: 0, texte: expect.stringContaining(`clos — abandonné : ${RAISON} ; `) });
      expect(git(repo, 'rev-parse', `${ARCHIVES}${e.id}`)).toBe(tete);
      expect(existsSync(e.worktree)).toBe(false);
      expect(git(repo, 'branch', '--list', e.branche)).toBe('');
      expect(lu(e).clos).toMatchObject({ abandon: RAISON, integre: false, archives: [`${ARCHIVES}${e.id}`] });
      const l = (await lancer(repo, '--liste')).texte;
      expect(l).toMatch(new RegExp(`^${e.id}  clos le \\d{4}-\\d\\d-\\d\\d abandonné : ${RAISON}, `, 'm')); // « clos » d'abord : le HUD lit ce premier mot
      expect(l).not.toContain('--reponse'); // plus rien n'y propose de reprendre
      expect((await lancer(repo, '--archives')).texte).toContain(`${ARCHIVES}${e.id}`);
    });
  }

  it('C2 — raison vide, blanche ou absente, option inconnue, mot de trop : usage, code 2, rien touché', async () => {
    const { repo, e } = run({ etat: 'attente' }), avant = readFileSync(e.fichier, 'utf8');
    for (const a of [['--abandon'], ['--abandon', ''], ['--abandon', ' \n '], ['--force'], ['--abandon', 'a', 'b']]) {
      expect(await lancer(repo, '--clore', e.id, ...a)).toEqual({ code: 2, texte: 'usage : cadence run --clore <id> [--abandon "<raison>"]' });
    }
    expect(await lancer(repo, '--clore', '--abandon', 'raison')).toMatchObject({ code: 2 });
    intact(repo, e, avant);
  });

  it('C3 — une raison sur deux lignes, avec double espace, tient dans la ligne de --liste', async () => {
    const { repo, e } = run({ etat: 'attente' });
    await lancer(repo, '--clore', e.id, '--abandon', ' fait  dans\nL1140 ');
    expect((await lancer(repo, '--liste')).texte).toContain('abandonné : fait dans L1140, ');
  });

  it('C4 — un processus vivant tient le run : refusé, même avec --abandon et lot clos', async () => {
    const { repo, e } = run({ etat: 'attente' }, 'done'), avant = readFileSync(e.fichier, 'utf8'), verrou = e.fichier.replace(/\.json$/, '.verrou');
    writeFileSync(verrou, JSON.stringify({ pid: process.ppid, role: 'session', depuis: new Date().toISOString() }));
    expect(await lancer(repo, '--clore', e.id, '--abandon', RAISON)).toMatchObject({ code: 1, texte: expect.stringContaining(`processus ${process.ppid}`) });
    expect(await lancer(repo, '--clore', e.id)).toMatchObject({ code: 1 });
    intact(repo, e, avant);
  });

  it('C5 — sans --abandon : le refus d’avant, avec la commande qui abandonne ; cette commande, telle que dite, marche', async () => {
    const { repo, e } = run({ etat: 'attente' }), avant = readFileSync(e.fichier, 'utf8');
    const r = await lancer(repo, '--clore', e.id);
    expect(r.code).toBe(1);
    expect(r.texte).toContain(`le run est attente : il se reprend (cadence run --reponse ${e.id} "…") ou s'attend, il ne se clôt pas ; s'il n'a plus d'objet : `);
    intact(repo, e, avant);
    const dite = /cadence run (--clore \S+ --abandon) "([^"]+)"/.exec(r.texte)!;
    expect(await lancer(repo, ...dite[1].split(' '), dite[2])).toMatchObject({ code: 0 });
  });

  it('C6 — worktree avec un fichier non commité : gardé, et dit', async () => {
    const { repo, e } = run({ etat: 'attente' });
    writeFileSync(join(e.worktree, 'brouillon.txt'), 'pas commité');
    expect((await lancer(repo, '--clore', e.id, '--abandon', RAISON)).texte).toMatch(/worktree \S+ gardé : fichiers modifiés ou non suivis : brouillon\.txt/);
    expect(readFileSync(join(e.worktree, 'brouillon.txt'), 'utf8')).toBe('pas commité');
  });

  it('C7 — déjà clos : code 0, la raison d’origine n’est pas réécrite', async () => {
    const { repo, e } = run({ etat: 'attente' });
    await lancer(repo, '--clore', e.id, '--abandon', RAISON);
    expect(await lancer(repo, '--clore', e.id, '--abandon', 'autre raison')).toMatchObject({ code: 0, texte: expect.stringContaining('déjà clos') });
    expect(lu(e).clos?.abandon).toBe(RAISON);
  });

  it('C8 — --reponse, au premier plan et --fond, sur un run abandonné : refus qui dit la raison et l’archive', async () => {
    const { repo, e } = run({ etat: 'attente' });
    await lancer(repo, '--clore', e.id, '--abandon', RAISON);
    const attendu = new RegExp(`a été abandonné \\(--clore --abandon\\) le \\S+ : ${RAISON} ; .*${ARCHIVES}${e.id} ; cadence run --archives`);
    expect(() => repondreRun(e.id, repo, 'la première', { out: () => {}, exec: fauxClaude([]) })).toThrow(attendu);
    const fond = await lancer(repo, '--reponse', e.id, 'la première', '--fond');
    expect(fond).toMatchObject({ code: 1, texte: expect.stringMatching(attendu) });
    expect(fond.texte).toContain('aucune reprise lancée');
  });

  it('un run fini se clôt comme avant ; la raison donnée est gardée, sauf si sa tête est déjà sur la cible (il n’est pas abandonné)', async () => {
    const a = run({ etat: 'porte-rouge' });
    expect((await lancer(a.repo, '--clore', a.e.id, '--abandon', RAISON)).code).toBe(0);
    expect(lu(a.e).clos?.abandon).toBe(RAISON);
    const b = run({ etat: 'attente' });
    git(b.repo, 'merge', '-q', '--ff-only', b.e.branche);
    const r = await lancer(b.repo, '--clore', b.e.id, '--abandon', RAISON);
    expect(r).toMatchObject({ code: 0, texte: expect.stringContaining('raison non notée') });
    expect(lu(b.e).clos).toMatchObject({ integre: true });
    expect(lu(b.e).clos).not.toHaveProperty('abandon');
  });
});

/** `--clore <id>` sans option, le plan lu par le vrai raf (paquet jetable construit depuis src/, test/global-setup.ts : le dépôt n'a pas de dist/). */
const cloreVrai = (e: Etat) => {
  const pkg = process.env.CADENCE_TEST_PACKAGE, l: string[] = [];
  expect(pkg, 'paquet jetable de test/global-setup.ts').toBeTruthy();
  const code = clore(lu(e), (x) => l.push(x), null, undefined, join(pkg!, 'bin/raf.js'));
  return { code, texte: l.join('\n') };
};

describe('cadence run --clore : un run en attente dont le lot est clos au plan (L1138, L1242)', () => {
  it('lot done : clos sans --abandon, la raison dit le plan ; il ne reste pas « question » dans --liste', async () => {
    const { repo, e } = run({ etat: 'attente' }, 'done', 'done');
    expect(cloreVrai(e)).toMatchObject({ code: 0, texte: expect.stringContaining('abandonné : lot L1126 clos au plan') });
    expect((await lancer(repo, '--liste')).texte).toMatch(new RegExp(`^${e.id}  clos le \\S+ abandonné : lot L1126 clos au plan, `, 'm'));
  });

  it('sous-tâche close d’un lot ouvert : clos ; sous-tâche ouverte : refusé', () => {
    const close = run({ etat: 'attente', lot: 'L1126/t1' }, 'doing', 'done');
    expect(cloreVrai(close.e)).toMatchObject({ code: 0, texte: expect.stringContaining('tâche L1126/t1 close au plan') });
    const ouverte = run({ etat: 'attente', lot: 'L1126/t1' });
    expect((cloreVrai(ouverte.e)).code).toBe(1);
  });

  it('lot ouvert, abandonné (dropped), absent du plan, plan illisible, run sans lot, run interrompu ou en quota d’un lot clos : refusé, rien touché', () => {
    const cas = [run({ etat: 'attente' }), run({ etat: 'attente' }, 'dropped'), run({ etat: 'attente', lot: 'L99' }, 'done'), run({ etat: 'attente' }, 'done'),
      run({ etat: 'attente', lot: undefined }, 'done'), run({ etat: 'en-cours' }, 'done'), run({ etat: 'quota' }, 'done')];
    writeFileSync(join(cas[3].repo, '.cadence', 'raf.yaml'), 'lots: [');
    for (const { repo, e } of cas) {
      const avant = readFileSync(e.fichier, 'utf8');
      expect(cloreVrai(e)).toMatchObject({ code: 1, texte: expect.stringContaining('--abandon "<raison>"') });
      intact(repo, e, avant);
    }
  });
});
