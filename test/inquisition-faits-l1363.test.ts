// L1363, critère 1 : le dossier de faits. États réels : test/fixtures/run-etats-l795 ; demandes réelles : .cadence/demandes de ce dépôt ;
// livraisons rouges, étapes et journal du moteur écrits par les fonctions qui les écrivent en service (appendFailedDelivery, appendStep, journaliser) ;
// la forme d'une ligne « suite » du moteur (projet nommé depuis le dossier du passage, `dossier`, `refus`) est celle que test/moteur-integration-l1167.test.ts lit du vrai moteur.
import { appendFileSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Faits } from '../src/inquisition/faits.js';
import { ecrireEtat, journaliser, nomAuMoteur } from '../src/lead/moteur-etat.js';
import { appendDelivery, appendFailedDelivery, appendStep } from '../src/session/state.js';
import { commit, tempDir } from './helpers.js';
import { cadence, ecrirePlan, etatsReels, git, MAINTENANT, poserEtat, projet } from './inquisition-helpers.js';

let parent: string;
let home: string;
beforeEach(() => { parent = tempDir(); home = tempDir(); });

const lire = async (cwd = parent, plus: string[] = []): Promise<Faits> => {
  const r = await cadence(['inquisition', 'faits', '--json', ...plus], { cwd, env: { CADENCE_HOME: home } });
  expect(r.err).toBe('');
  return JSON.parse(r.out) as Faits;
};
const run = (id: string, plus: object) => ({ id, repo: join(parent, 'alpha'), lot: 'L11', etat: 'integre', debut: '2026-11-23T10:00:00Z', ...plus });
const etatGit = (dir: string) => { const d = join(dir, '.git', 'cadence'); mkdirSync(d, { recursive: true }); return d; };

describe('faits : lots', () => {
  it('se lit sans clé inquisition:, sans modèle, et n\'écrit rien', async () => {
    projet(parent, 'alpha', [{ id: 'L798', status: 'done' }]);
    etatsReels(parent);
    const r = await cadence(['inquisition', 'faits'], { cwd: parent, env: { CADENCE_HOME: home, CADENCE_CLAUDE_BIN: '/bin/false' } });
    expect(r.code).toBe(0);
    expect(r.out).toContain('alpha:L798 [done] 95 min');
    expect(readdirSync(home)).toEqual([]);
    expect(git(join(parent, 'alpha'), 'status', '--porcelain')).toBe('');
  });

  it('L11 et L118, et deux projets de même nom, ne se mélangent pas', async () => {
    for (const d of ['x', 'y']) { mkdirSync(join(parent, d)); projet(join(parent, d), 'alpha', [{ id: 'L11' }, { id: 'L118' }]); }
    const etapes = (min: string) => [{ nom: 'porte', depuis: '2026-11-23T10:00:00Z' }, { nom: 'fin', depuis: `2026-11-23T10:${min}:00Z` }];
    const plus = (min: string) => ({ etapes: etapes(min), travail: [{ debut: '2026-11-23T10:00:00Z', fin: `2026-11-23T10:${min}:00Z` }], clos: { date: `2026-11-23T10:${min}:00Z` } });
    poserEtat(join(parent, 'x'), 'alpha-1.json', { ...run('1', plus('10')), repo: join(parent, 'x', 'alpha') }, '2026-11-23T10:10:00Z');
    poserEtat(join(parent, 'x'), 'alpha-2.json', { ...run('2', plus('20')), lot: 'L118', repo: join(parent, 'x', 'alpha') }, '2026-11-23T10:20:00Z');
    poserEtat(join(parent, 'y'), 'alpha-3.json', { ...run('3', plus('30')), repo: join(parent, 'y', 'alpha') }, '2026-11-23T10:30:00Z');
    const f = await lire(parent, ['--depth', '2']);
    expect(f.lots.map((l) => [l.projet, l.lot, l.minutes, l.runs])).toEqual([['y/alpha', 'L11', 30, ['3']], ['x/alpha', 'L118', 20, ['2']], ['x/alpha', 'L11', 10, ['1']]]);
  });

  it('une livraison notée remplit l\'attente du lot, un lot hors de la fenêtre est laissé', async () => {
    const dir = projet(parent, 'alpha', [{ id: 'L11', status: 'done' }]);
    const p = { etapes: [{ nom: 'session', depuis: '2026-11-23T10:00:00Z' }, { nom: 'fin', depuis: '2026-11-23T10:30:00Z' }], travail: [{ debut: '2026-11-23T10:00:00Z', fin: '2026-11-23T10:30:00Z' }] };
    poserEtat(parent, 'alpha-1.json', run('1', p), '2026-11-23T10:30:00Z');
    appendStep(etatGit(dir), { projet: 'alpha', etape: 'ci', sha: 'a'.repeat(40), lots: ['L11'], debut: '2026-11-23T11:00:00Z', fin: '2026-11-23T11:12:00Z', duree_s: 720, resultat: 'ok' });
    const [l] = (await lire()).lots;
    expect(Object.fromEntries(l!.causes.map((c) => [c.cause, c.minutes]))).toEqual({ session: 30, ci: 12, 'attente:integre': 30 });
    expect((await lire(parent, ['--since', '2026-11-24T00:00Z'])).lots).toEqual([]);
  });
});

describe('faits : refus et échecs répétés', () => {
  it('chaque type de refus a sa ligne, son lot et son motif, secrets masqués', async () => {
    const dir = projet(parent, 'alpha', [{ id: 'L11' }]);
    const fin = '2026-11-23T10:30:00Z';
    poserEtat(parent, 'alpha-1.json', run('1', { etat: 'refus-integration', detail: 'main a bougé GH_TOKEN=abc123', etapes: [{ nom: 'session', depuis: '2026-11-23T10:00:00Z' }, { nom: 'fin', depuis: fin }] }), fin);
    appendFailedDelivery(etatGit(dir), '2026-11-23' as never, 'b'.repeat(40), 'CI rouge', 'ci');
    appendFailedDelivery(etatGit(dir), '2026-11-23' as never, 'b'.repeat(40), 'CI rouge', 'ci');
    journaliser(home, { a: '2026-11-23T12:00:00Z', type: 'suite', projet: 'alpha', dossier: dir, lot: 'L11', cause: 'push refusé', refus: 'integration' });
    journaliser(home, { a: '2026-11-23T12:01:00Z', type: 'suite', projet: 'alpha', dossier: dir, lot: 'L11', cause: 'revue non conforme' });
    const f = await lire();
    expect(f.refus.map((r) => [r.type, r.lot, r.motif])).toEqual([
      ['integration', 'L11', 'main a bougé GH_TOKEN=***'], ['livraison', undefined, 'ci : CI rouge'], ['livraison', undefined, 'ci : CI rouge'], ['integration', 'L11', 'push refusé'],
    ]);
    expect(new Set(f.refus.map((r) => r.id)).size).toBe(4); // deux refus du même sha le même jour restent deux refus
    expect(f.repetes).toContainEqual({ projet: 'alpha', quoi: 'livraison rouge (ci)', fois: 2 });
  });

  it('un refus d\'intégration repris puis intégré reste compté une fois, à la fin du tour refusé', async () => {
    projet(parent, 'alpha', [{ id: 'L11' }]);
    poserEtat(parent, 'alpha-1.json', run('1', {
      etapes: [{ nom: 'session', depuis: '2026-11-23T10:00:00Z' }, { nom: 'fin', depuis: '2026-11-23T10:30:00Z' }, { nom: 'integration', depuis: '2026-11-23T11:00:00Z' }, { nom: 'fin', depuis: '2026-11-23T11:05:00Z' }],
      reponses: [{ date: '2026-11-23T11:00:00Z', etat: 'refus-integration' }],
    }), '2026-11-23T11:05:00Z');
    expect((await lire()).refus.map((r) => [r.type, r.a])).toEqual([['integration', '2026-11-23T10:30:00Z']]);
  });

  it('un seul échec n\'est pas « répété », deux le sont', async () => {
    projet(parent, 'alpha', [{ id: 'L11' }]);
    poserEtat(parent, 'alpha-1.json', run('1', { portes: [{ ok: false }, { ok: true }] }), '2026-11-23T10:30:00Z');
    expect((await lire()).repetes).toEqual([]);
    poserEtat(parent, 'alpha-1.json', run('1', { portes: [{ ok: false }, { ok: false }] }), '2026-11-23T10:30:00Z');
    expect((await lire()).repetes).toEqual([{ projet: 'alpha', lot: 'L11', quoi: 'porte rouge', fois: 2 }]);
  });

  // revue de L1363, défaut 1 : le moteur nomme un projet par son chemin depuis le dossier de son passage (nomAuMoteur), pas par la fin de ce chemin
  describe('journal du moteur', () => {
    const moteur = (dossier?: string) => ecrireEtat(home, { ...(dossier ? { dossier } : {}), lances: [], refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
    const deux = () => ['x', 'y'].map((d) => { mkdirSync(join(parent, d)); return projet(join(parent, d), 'alpha', [{ id: 'L11' }]); }) as [string, string];

    it('deux projets de même nom : le refus d\'intégration va à celui dont la ligne porte le dossier', async () => {
      const [x] = deux();
      moteur(parent);
      expect(nomAuMoteur(parent, x)).toBe('x/alpha');
      journaliser(home, { a: '2026-11-23T12:00:00Z', type: 'suite', projet: nomAuMoteur(parent, x), dossier: x, lot: 'L11', cause: 'push refusé', refus: 'integration' });
      const f = await lire(parent, ['--depth', '2']);
      expect(f.refus.map((r) => [r.projet, r.type, r.lot, r.motif])).toEqual([['x/alpha', 'integration', 'L11', 'push refusé']]);
      expect(f.erreurs).toEqual([]);
    });

    it('une ligne sans dossier (lancement refusé) est attribuée par le dossier du passage, lu de l\'état du moteur', async () => {
      const [, y] = deux();
      moteur(parent);
      for (const a of ['2026-11-23T12:00:00Z', '2026-11-23T12:10:00Z']) journaliser(home, { a, type: 'refus', machine: 'm1', projet: nomAuMoteur(parent, y), lot: 'L11', cause: 'ssh muet' });
      const f = await lire(parent, ['--depth', '2']);
      expect(f.repetes).toEqual([{ projet: 'y/alpha', lot: 'L11', quoi: 'lancement refusé par le moteur', fois: 2 }]);
      expect(f.erreurs).toEqual([]);
    });

    it('le moteur passe dans un autre dossier : son « alpha » n\'est pas celui d\'ici, rien n\'est attribué', async () => {
      projet(parent, 'alpha', [{ id: 'L11' }]);
      const ailleurs = tempDir();
      moteur(ailleurs);
      journaliser(home, { a: '2026-11-23T12:00:00Z', type: 'suite', projet: 'alpha', dossier: join(ailleurs, 'alpha'), lot: 'L11', cause: 'push refusé', refus: 'integration' });
      journaliser(home, { a: '2026-11-23T12:00:00Z', type: 'refus', projet: 'alpha', lot: 'L11', cause: 'ssh muet' });
      const f = await lire();
      expect([f.refus, f.repetes, f.erreurs]).toEqual([[], [], []]);
    });

    it('ligne sans dossier et état du moteur sans dossier de passage : laissée et dite, jamais attribuée par la fin du nom', async () => {
      projet(parent, 'alpha', [{ id: 'L11' }]);
      journaliser(home, { a: '2026-11-23T12:00:00Z', type: 'suite', projet: 'alpha', lot: 'L11', cause: 'push refusé', refus: 'integration' });
      const f = await lire();
      expect(f.refus).toEqual([]);
      expect(f.erreurs).toEqual(['journal du moteur : 1 ligne(s) sans dossier, et l\'état du moteur ne dit pas d\'où il passe : non attribuée(s)']);
    });
  });

  it('revue (3) : un refus d\'intégration sans étape « fin » garde la même identité quand son fichier d\'état est réécrit', async () => {
    projet(parent, 'alpha', [{ id: 'L11' }]);
    const f = poserEtat(parent, 'alpha-1.json', run('1', { etat: 'refus-integration', travail: [{ debut: '2026-11-23T10:00:00Z', fin: '2026-11-23T10:20:00Z' }] }), '2026-11-23T10:30:00Z');
    const avant = (await lire()).refus;
    utimesSync(f, new Date('2026-11-23T18:00:00Z'), new Date('2026-11-23T18:00:00Z'));
    const apres = (await lire()).refus;
    expect(avant.map((r) => r.a)).toEqual(['2026-11-23T10:20:00Z']);
    expect(apres).toEqual(avant);
  });

  it('revue (10, 11) : la classe d\'une livraison rouge est son champ [classe], même quand le chemin du dépôt contient « | » ; sans ce champ, inconnue', async () => {
    const bizarre = join(parent, 'a|b');
    mkdirSync(bizarre);
    const d = etatGit(projet(bizarre, 'alpha', [{ id: 'L11' }]));
    appendFailedDelivery(d, '2026-11-23' as never, 'b'.repeat(40), 'CI rouge', 'ci');
    appendFailedDelivery(d, '2026-11-23' as never, 'b'.repeat(40), 'CI rouge', 'ci');
    // une ligne d'avant le champ [classe] : son libellé ressemble à celui d'une CI rouge, la classe n'en est pas déduite
    appendFileSync(join(d, 'deliveries-failed.log'), `2026-11-23 ${'c'.repeat(40)} CI en échec (run 12)\n`);
    const f = await lire(bizarre);
    expect(f.repetes).toEqual([{ projet: 'alpha', quoi: 'livraison rouge (ci)', fois: 2 }]);
    expect(f.refus.map((r) => r.motif)).toEqual(['ci : CI rouge', 'ci : CI rouge', 'classe inconnue : CI en échec (run 12)']);
  });

  it('revue (6, 7) : un dossier absent et une date qui n\'est pas une date ISO sont refusés, code 2', async () => {
    const r = await cadence(['inquisition', 'faits', 'absent'], { cwd: parent, env: { CADENCE_HOME: home } });
    expect([r.code, r.out]).toEqual([2, '']);
    expect(r.err).toContain(`${join(parent, 'absent')} : dossier introuvable`);
    for (const since of ['1', '2026', 'Nov 23 2026']) {
      const s = await cadence(['inquisition', 'faits', '--since', since], { cwd: parent, env: { CADENCE_HOME: home } });
      expect([s.code, s.err]).toEqual([2, `raf: --since invalide : ${since} (une date ISO, ex. 2026-10-10 ou 2026-10-10T18:31Z)`]);
    }
    expect((await cadence(['inquisition', 'faits', '--since', '2026-11-23'], { cwd: parent, env: { CADENCE_HOME: home } })).code).toBe(0);
  });
});

describe('faits : demandes', () => {
  it('sur les vraies demandes de ce dépôt : chaque livrée et chaque ouverte sans lot, aucune vérifiée ni abandonnée', async () => {
    const vraies = join(import.meta.dirname, '..', '.cadence', 'demandes'), dir = projet(parent, 'alpha', []);
    mkdirSync(join(dir, '.cadence', 'demandes'), { recursive: true });
    const toutes = readdirSync(vraies).filter((f) => /^D-\d+\.json$/.test(f)).map((f) => {
      const brut = readFileSync(join(vraies, f), 'utf8');
      writeFileSync(join(dir, '.cadence', 'demandes', f), brut);
      return { id: f.slice(0, -5), ...JSON.parse(brut) as { etat: string; lots?: string[] } };
    });
    const ids = (quoi: string, l: { id: string; quoi?: string }[]) => l.filter((d) => d.quoi === undefined || d.quoi === quoi).map((d) => d.id).sort();
    const { demandes } = await lire();
    const livrees = ids('', toutes.filter((d) => d.etat === 'livrée')), sansLot = ids('', toutes.filter((d) => d.etat === 'ouverte' && !d.lots?.length));
    expect(livrees.length).toBeGreaterThan(0);
    expect(ids('livrée, effet non vérifié', demandes)).toEqual(livrees);
    expect(ids('ouverte sans lot', demandes)).toEqual(sansLot);
    expect(demandes.length).toBe(livrees.length + sansLot.length); // les autres ouvertes ont un lot que ce plan vide ne dit pas clos
  });

  it('une demande ouverte dont tous les lots sont clos est dite, une dont un lot vit ne l\'est pas', async () => {
    const dir = projet(parent, 'alpha', [{ id: 'L11', status: 'done' }, { id: 'L118' }]);
    mkdirSync(join(dir, '.cadence', 'demandes'), { recursive: true });
    const poser = (id: string, lots: string[]) => writeFileSync(join(dir, '.cadence', 'demandes', `${id}.json`), JSON.stringify({ id, texte: 'x', date: '2026-11-20', etat: 'ouverte', lots }));
    poser('D-1', ['L11']); poser('D-2', ['L11', 'L118']);
    expect((await lire()).demandes.map((d) => [d.id, d.quoi])).toEqual([['D-1', 'ouverte, ses lots sont clos (L11)']]);
  });
});

describe('faits : code relu et code en service', () => {
  it('un lot relu après la dernière livraison attend ; livré, il n\'attend plus ; sans livraison, inconnu', async () => {
    const dir = projet(parent, 'alpha', []);
    commit(dir, 'feat(L11): a');
    const a = git(dir, 'rev-parse', 'HEAD');
    commit(dir, 'feat(L118): b');
    const b = git(dir, 'rev-parse', 'HEAD');
    ecrirePlan(dir, [{ id: 'L11', status: 'done', review: { verdict: 'conforme', commit: a } }, { id: 'L118', status: 'done', review: { verdict: 'conforme', commit: b.slice(0, 7) } }]);
    expect((await lire()).code).toMatchObject([{ enService: null, enAttente: [] }]);
    appendDelivery(etatGit(dir), '2026-11-23' as never, a);
    expect((await lire()).code).toMatchObject([{ enService: a.slice(0, 7), enAttente: [{ lot: 'L118', commit: b.slice(0, 7) }], introuvables: [] }]);
    appendDelivery(etatGit(dir), '2026-11-23' as never, b);
    expect((await lire()).code).toMatchObject([{ enService: b.slice(0, 7), enAttente: [], introuvables: [] }]);
    const r = await cadence(['inquisition', 'faits'], { cwd: dir, env: { CADENCE_HOME: home }, now: MAINTENANT });
    expect(r.out).toContain('tout le code relu de la branche est en service');
  });
});
