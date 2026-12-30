import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { inReview } from '../src/lead/en-revue.js';
import { releaseIssueLines } from '../src/lead/issues.js';
import { decisionPending, drawFilter } from '../src/lead/tirage.js';
import { headOf } from '../src/plan/apres.js';
import { nextUp } from '../src/plan/audit.js';
import { avisDeDemarrage } from '../src/plan/critere-ouvert-avis.js';
import { quickwins } from '../src/plan/quickwins.js';
import { readyFree } from '../src/plan/ready-free.js';
import { commitOfPastPass, unopenedPass } from '../src/plan/recurring.js';
import { unpublished } from '../src/release/unpublished.js';
import { cad, commit, depot, git, L746, L746_MORT, lePlan, lot, plan, suivant, texteDuPlan } from './recurrent-commun-l1290.js';
import { tempDir } from './helpers.js';

// L1290, revue du 30-12 (non conforme au sha f5f70fe51) : 3 défauts majeurs et leurs 14 cas voisins, sur le lot réel L746 de cadence. Chaque cas
// rejoue la commande de preuve de la revue.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const DONE = '2026-12-30T12:00:00Z', SOIR = '2026-12-30T16:00:00Z', JANV = '2027-01-29T10:00:00Z';
const projet = (texte = L746, tete = ''): string => depot(join(tempDir(), 'cadence'), plan(texte, tete));
const L = (dir: string) => lePlan(dir).lot('L746');

describe('L1290 revue, défaut 1 — un commit écrit après raf done est du passage clos, pas du suivant', () => {
  /** Le passage de décembre clos à midi, son correctif commité avec le plan à 16 h. */
  async function closPuisCorrige(tete = ''): Promise<{ dir: string; sha: string }> {
    const dir = projet(L746, tete);
    expect((await cad(dir, DONE, 'done', 'L746')).code).toBe(0);
    return { dir, sha: commit(dir, 'fix(L746): décembre', SOIR, 'a.txt') };
  }

  it('défaut 1 : à l\'échéance, cadence suivant tire le lot (avant : « attend la revue (1 commit non revu) ») ; la veille, rien', async () => {
    const { dir } = await closPuisCorrige();
    const p = join(dir, '..');
    expect(await suivant(p, '2027-01-28T09:00:00Z')).toMatchObject({ next: null, waiting: [] });
    expect(await suivant(p, '2027-01-29T09:00:00Z')).toMatchObject({ next: { project: 'cadence', lot: 'L746' }, waiting: [] });
  });

  it('avec reviewSince, le raf done de janvier n\'exige pas la revue du commit de décembre ; celle du commit de janvier, si', async () => {
    const { dir } = await closPuisCorrige('reviewSince: 2026-10-03\n');
    await cad(dir, JANV, 'start', 'L746');
    expect((await cad(dir, JANV, 'done', 'L746')).code).toBe(0);
    await cad(dir, '2027-02-28T09:00:00Z', 'start', 'L746');
    commit(dir, 'chore(L746): février', '2027-02-28T10:00:00Z', 'a.txt');
    expect((await cad(dir, '2027-02-28T11:00:00Z', 'done', 'L746')).err).toMatch(/1 commit/);
  });

  it('voisin 1 : passage de janvier démarré sans travail, raf todo le remet en attente', async () => {
    const { dir } = await closPuisCorrige();
    await cad(dir, JANV, 'start', 'L746');
    const r = await cad(dir, JANV, 'todo', 'L746');
    expect(r.err).toBe('');
    expect(L(dir)).toMatchObject({ status: 'todo', last: '2026-12-30' });
  });

  it('voisin 2 : une revue de janvier sans travail neuf ne s\'attache pas au commit de décembre', async () => {
    const { dir, sha } = await closPuisCorrige();
    await cad(dir, JANV, 'start', 'L746');
    await cad(dir, JANV, 'review', 'L746', 'conforme');
    expect(L(dir).review?.commit).not.toBe(sha);
  });

  it('voisin 3 : raf commits L746 --revue ne conseille pas de relire le commit de décembre', async () => {
    const { dir } = await closPuisCorrige();
    await cad(dir, JANV, 'start', 'L746');
    const r = await cad(dir, JANV, 'commits', 'L746', '--revue');
    expect(r.out).not.toContain('commit non revu');
    expect(r.out).not.toContain('décembre');
  });

  it('voisin 4 : une récurrence morte le 17-11, corrigée le 18, relancée par raf todo, n\'est pas retenue en revue à son échéance', async () => {
    const dir = projet(L746_MORT);
    commit(dir, 'fix(L746): novembre', '2026-11-18T10:00:00Z', 'a.txt');
    await cad(dir, '2026-12-30T09:00:00Z', 'todo', 'L746');
    expect(L(dir)).toMatchObject({ status: 'todo', last: '2026-11-17' });
    expect(inReview(lePlan(dir), dir, ['L746']).get('L746')).toBeUndefined();
    // un commit écrit à l'échéance (17-12) ou après est, lui, du passage dû : il retient le lot
    commit(dir, 'chore(L746): décembre', '2026-12-17T10:00:00Z', 'a.txt');
    expect(inReview(lePlan(dir), dir, ['L746']).get('L746')).toBe('L746 attend la revue (1 commit non revu)');
  });

  it('voisin 5 : clos puis commité après le tag, le passage reste dans les lots terminés non publiés', async () => {
    const dir = projet();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }));
    commit(dir, 'chore: version', '2026-12-29T09:00:00Z');
    git(dir, 'tag', 'v1.0.0');
    await cad(dir, DONE, 'done', 'L746');
    commit(dir, 'fix(L746): décembre', SOIR, 'a.txt');
    expect(unpublished(lePlan(dir), dir, '2027-01-05')).toMatchObject({ tag: 'v1.0.0', lots: ['L746'], oldest: { lot: 'L746', since: '2026-12-30' } });
  });

  // Relecture de ce run (défaut 1) : le hook conseille « refait : raf done L746 » après un commit sur un lot en sommeil ; ce travail est à relire.
  it('travail commité en avance, sans raf start : raf commits --revue le compte, raf done exige sa revue, la commande conseillée débloque', async () => {
    const dir = projet(L746, 'reviewSince: 2026-10-03\n');
    await cad(dir, DONE, 'done', 'L746');
    commit(dir, 'chore(L746): janvier, en avance', '2027-01-20T10:00:00Z', 'a.txt');
    expect((await cad(dir, '2027-01-20T10:00:01Z', 'hook', 'post-commit')).err).toContain('refait : raf done L746');
    expect((await cad(dir, '2027-01-20T10:05:00Z', 'commits', 'L746', '--revue')).out).toContain('1 commit non revu');
    const refus = await cad(dir, '2027-01-20T11:00:00Z', 'done', 'L746');
    expect(refus.code).toBe(2);
    expect(refus.err).toContain('L746 a 1 commit(s) : revue de code attendue avant done — raf review L746 "verdict"');
    expect(L(dir).last).toBe('2026-12-30');
    expect((await cad(dir, '2027-01-20T11:05:00Z', 'review', 'L746', 'conforme')).code).toBe(0);
    expect((await cad(dir, '2027-01-20T11:10:00Z', 'done', 'L746')).out).toContain('L746 → todo, passage du 2027-01-20 fait — prochain dans 30 j');
    // le tirage, lui, ne retient pas le lot pour ce commit : à l'échéance il est tiré
    expect((await suivant(join(dir, '..'), '2027-02-19T09:00:00Z')).next).toMatchObject({ lot: 'L746' });
  });

  // Relecture de ce run (défaut 2) : la suite du passage clos et le raf start suivant le même jour — la borne est la liste `passed.followups`.
  it('voisin 1 le jour même : correctif à 16 h, raf start à 17 h, raf todo remet en attente ; un commit de 18 h est du passage ouvert', async () => {
    const { dir, sha } = await closPuisCorrige();
    expect((await cad(dir, '2026-12-30T17:00:00Z', 'start', 'L746')).code).toBe(0);
    expect(L(dir).passed).toEqual({ at: '2026-12-30T12:00:00.000Z', followups: [sha] });
    expect((await cad(dir, '2026-12-30T17:05:00Z', 'commits', 'L746', '--revue')).out).not.toContain('commit non revu');
    const remis = await cad(dir, '2026-12-30T17:10:00Z', 'todo', 'L746');
    expect(remis.code, remis.err).toBe(0);
    expect(L(dir).passed).toEqual({ at: '2026-12-30T12:00:00.000Z' });
    await cad(dir, '2026-12-30T17:20:00Z', 'start', 'L746');
    commit(dir, 'chore(L746): second passage', '2026-12-30T18:00:00Z', 'a.txt');
    expect((await cad(dir, '2026-12-30T18:10:00Z', 'todo', 'L746')).err).toContain('L746 a 1 commit(s) qui le citent');
  });

  // Relecture de ce run (défaut 3) : la doc disait le second raf done refusé « unless a new pass was opened by raf start and has work ».
  it('docs/raf.md : un second raf done le même jour n\'est refusé que lot encore todo et sans commit depuis ; rouvert par raf start, il passe', async () => {
    const dir = projet(), doc = readFileSync(join(import.meta.dirname, '../docs/raf.md'), 'utf8').replace(/\n\s+/g, ' ');
    await cad(dir, DONE, 'done', 'L746');
    expect((await cad(dir, '2026-12-30T12:05:00Z', 'done', 'L746')).code).toBe(2);
    await cad(dir, '2026-12-30T12:10:00Z', 'start', 'L746');
    expect((await cad(dir, '2026-12-30T12:15:00Z', 'done', 'L746')).code).toBe(0);
    expect(doc).toContain('A second `raf done` the same day, with the lot still `todo` and nothing committed for it since, is refused');
    expect(doc).not.toContain('and has work');
  });

  it('la règle, lue dans les clés du plan : avant l\'échéance (todo) ou avant started (doing) ; un --force sans revue garde ses commits à relire', () => {
    const clos = { every: 30, last: '2026-12-30', passed: { at: '2026-12-30T12:00:00.000Z' } } as const;
    const c = (authored: string) => ({ authored, day: authored.slice(0, 10) });
    expect(commitOfPastPass({ ...clos, status: 'todo' }, c('2027-01-28T23:00:00Z'))).toBe(true);
    expect(commitOfPastPass({ ...clos, status: 'todo' }, c('2027-01-29T00:10:00Z'))).toBe(false);
    expect(commitOfPastPass({ ...clos, status: 'doing', started: '2027-01-10' }, c('2027-01-09T10:00:00Z'))).toBe(true);
    expect(commitOfPastPass({ ...clos, status: 'doing', started: '2027-01-10' }, c('2027-01-10T10:00:00Z'))).toBe(false);
    const force = { ...clos, passed: { ...clos.passed, commits: '2026-12-30T09:59:59.999Z' }, status: 'todo' } as const;
    expect(commitOfPastPass(force, c('2026-12-30T09:00:00Z'))).toBe(true);
    expect(commitOfPastPass(force, c('2026-12-30T10:00:00Z'))).toBe(false);
    expect(commitOfPastPass(force, c(SOIR))).toBe(true);
    // démarré le jour même : la liste que raf start a trouvée (`passed.followups`) borne, pas l'heure ; sans elle (démarrage hors raf start), le jour `started`
    const rouvert = { ...clos, passed: { ...clos.passed, followups: ['a1'] }, status: 'doing' as const, started: '2026-12-30' };
    expect(commitOfPastPass(rouvert, { ...c(SOIR), sha: 'a1' })).toBe(true);
    expect(commitOfPastPass(rouvert, { ...c(SOIR), sha: 'b2' })).toBe(false);
    expect(commitOfPastPass({ ...clos, status: 'doing', started: '2026-12-30' }, c(SOIR))).toBe(false);
    // un geste qui nomme le lot pas encore rouvert (raf done, review, commits, push) : tout ce qui suit la clôture est son travail
    expect(commitOfPastPass(unopenedPass({ ...clos, status: 'todo' }), c(SOIR))).toBe(false);
    expect(commitOfPastPass(unopenedPass({ ...clos, status: 'todo' }), c('2026-12-30T11:00:00Z'))).toBe(true);
    expect(unopenedPass(rouvert)).toBe(rouvert);
    // jamais fait, ou lot ordinaire : aucun passage clos
    expect(commitOfPastPass({ every: 30, status: 'todo' }, c(SOIR))).toBe(false);
    expect(commitOfPastPass({ last: '2026-12-30', status: 'todo' }, c(SOIR))).toBe(false);
  });
});

describe('L1290 revue, Codex 1 — after: un lot récurrent retient tant que son passage est dû', () => {
  const a = { every: 30, created: '2026-11-16', notes: [], after: [], tasks: [] };
  const lots = (...l: Record<string, unknown>[]) => l.map((x) => ({ ...a, ...x })) as unknown as Parameters<typeof nextUp>[0];
  const pret = (l: Parameters<typeof nextUp>[0], jour = '2026-12-30') => nextUp(l, jour).ready.map((x) => x.id);

  it('Codex 1 : L1 démarré ou échu retient L2 ; son passage fait (en sommeil), L2 est prêt', () => {
    expect(pret(lots({ id: 'L1', status: 'doing' }, { id: 'L2', status: 'todo', after: ['L1'] }))).toEqual([]);
    expect(pret(lots({ id: 'L1', status: 'todo' }, { id: 'L2', status: 'todo', after: ['L1'] }))).toEqual(['L1']);
    expect(pret(lots({ id: 'L1', status: 'todo', last: '2026-12-30' }, { id: 'L2', status: 'todo', after: ['L1'] }))).toEqual(['L2']);
    // 30 jours plus tard L1 est de nouveau dû : il retient de nouveau
    expect(pret(lots({ id: 'L1', status: 'todo', last: '2026-12-30' }, { id: 'L2', status: 'todo', after: ['L1'], last: '2026-12-30' }), '2027-01-29')).toEqual(['L1']);
    // une récurrence abandonnée ne retient rien
    expect(pret(lots({ id: 'L1', status: 'dropped' }, { id: 'L2', status: 'todo', after: ['L1'] }))).toEqual(['L2']);
  });

  /** Un parent à une machine et le projet cadence : L746 et un contrôle L2 hebdomadaire après lui. */
  function parent(cles: string, ...l2: string[]): { p: string; dir: string } {
    const p = tempDir(), dir = join(p, 'cadence');
    mkdirSync(dir);
    depot(dir, plan(L746 + cles + lot('L2', 'Contrôle', 'every: 7', 'after: [L746]', ...l2)));
    writeFileSync(join(p, 'cadence.yaml'), stringify({ moteur: { machines: [{ id: 'm1', places: 1, etat: 'echo []', lancer: 'echo {lot}' }] } }));
    return { p, dir };
  }

  it('voisin 6 : L746 retenu par apres: à venir, le moteur ne lance pas le contrôle qui en dépend ; L746 fait, il le lance', async () => {
    const { p, dir } = parent('    apres: 2027-01-01\n');
    expect((await cad(p, DONE, 'moteur', 'passe')).out).not.toContain('lancé cadence:L2');
    await cad(dir, '2027-01-02T09:00:00Z', 'done', 'L746');
    commit(dir, 'plan: L746 terminé', '2027-01-02T09:01:00Z');
    expect((await cad(p, '2027-01-02T10:00:00Z', 'moteur', 'passe')).out).toContain('lancé cadence:L2 sur m1');
  });

  it('voisin 7 : cadence suivant --tous ne place pas le gain rapide L2 devant son prérequis L746 à faire', async () => {
    const { p } = parent('', 'quickwin: true');
    const ids = (JSON.parse((await cad(p, DONE, 'suivant', '--tous', '--json')).out) as { lots: { lot: string }[] }).lots.map((x) => x.lot);
    expect(ids).toEqual(['L746']);
  });

  it('voisin 8 : les gains rapides de la session ne proposent pas un contrôle dont le prérequis récurrent attend sa gate:', () => {
    const dir = projet(L746 + '    gate: { count: 1, spec: true }\n' + lot('L2', 'Contrôle', 'every: 7', 'after: [L746]').replace('estimate: 1', 'estimate: 0.2'));
    expect(quickwins(lePlan(dir), '2026-12-30').quick.map((x) => x.id)).toEqual([]);
  });

  it('voisin 9 : le banc tenu par L1, L746 l\'attend ; le bilan qui dépend de L746 n\'est pas dans les lots libres du tour', () => {
    const dir = projet(L746 + '    uses: [banc]\n' + lot('L1', 'Essais', 'uses: [banc]').replace('todo', 'doing') + lot('L2', 'Bilan', 'every: 7', 'after: [L746]'));
    expect((readyFree([dir], home, '2026-12-30').get(dir) ?? []).map((x) => x.id)).toEqual([]);
  });
});

describe('L1290 revue, Codex 2 — le verdict archivé d\'un passage clos n\'est plus un texte de note lu par motif', () => {
  // Sources : `.cadence/raf.yaml` de ce dépôt au commit e71d714de — le verdict UX de L401 (28-10) et la revue de L967 (01-12), mot pour mot.
  const UX_L401 = { date: '2026-10-28', verdict: 'conforme sur pièces, contrôle à l\'œil en attente : maquette validée par Sylvain (28-10), rendu vérifié par claude plugin test (153 tests verts dont arbre, états, liens after:, repli terminal), mesure du tour 7,0–8,4 s ; le panneau ne se voit que dans Claude (aucune capture possible) — Sylvain l\'ouvre avec /hud lots après la mise en service ; un défaut vu à l\'œil devient un lot' };
  const REVUE_L967 = { date: '2026-12-01', verdict: 'conforme (tmp/lead/revue-L967.md : 7 variantes testées, aucun faux refus, budgets R29 justifiés)', commit: '35ff7581ab5a2b04beb1130e92488e94f6e5dc48' };
  const J = '2026-12-30';
  /** L746 fermé (l'état que `raf done` clôt en passage) avec `cles` (review, ux, prior_reviews…), dans un vrai fichier de plan. */
  function ferme(cles: Record<string, unknown>): string {
    return projet(L746.replace('status: todo', 'status: done') + stringify(cles, { lineWidth: 0 }).replace(/^(?=.)/gm, '    '));
  }
  const clos = (dir: string) => { const p = lePlan(dir); p.closePass('L746', J, { at: `${J}T12:00:00.000Z` }); p.save(); return L(dir); };

  it('Codex 2 : « conforme, rien à décider » archivé n\'écarte pas le lot du tirage ; la note garde le verdict dans son champ pass:', () => {
    const l = clos(ferme({ review: { date: J, verdict: 'conforme, rien à décider' } }));
    expect(decisionPending(l)).toBe(false);
    expect(l.notes.at(-1)).toEqual({ date: J, text: 'passage du 2026-12-30 terminé', pass: 'revue 2026-12-30 « conforme, rien à décider »' });
  });

  it('une note « à décider » posée à la main, ou reformulée, écarte toujours le lot : le texte des notes de l\'humain reste lu', async () => {
    const dir = projet();
    await cad(dir, DONE, 'done', 'L746');
    for (const texte of ['périmètre à décider avec Sylvain', 'À DÉCIDER : garder la majeure ?']) {
      const p = lePlan(dir);
      p.note('L746', texte, J);
      expect(decisionPending(p.lot('L746')), texte).toBe(true);
    }
    expect(decisionPending(L(dir))).toBe(false);
  });

  it('voisin 10 : une revue remplacée qui cite le marqueur « non tirable » n\'écarte pas le lot à l\'échéance suivante', () => {
    const l = clos(ferme({ prior_reviews: [{ date: J, verdict: 'non conforme, le filtre ignore le marqueur non tirable' }], review: { date: J, verdict: 'conforme, correction validée' } }));
    expect(drawFilter(l, undefined)).toBeNull();
    expect(l.notes.at(-1)?.pass).toBe('revue 2026-12-30 « non conforme, le filtre ignore le marqueur non tirable » ; revue 2026-12-30 « conforme, correction validée »');
  });

  it('voisin 11 : relancée, une récurrence morte au vrai verdict UX de L401 (« validée par Sylvain ») n\'est pas dite validée le jour de la relance', async () => {
    const dir = ferme({ finished: '2026-10-28', visible: true, ux: UX_L401 });
    const r = await cad(dir, '2026-12-30T09:00:00Z', 'todo', 'L746', '--reason', 'reprise du suivi');
    expect(r.code, r.err).toBe(0);
    const l = L(dir);
    expect(headOf(l, new Map(), J)).toBeNull();
    expect(l.notes.at(-1)).toEqual({ date: J, text: 'récurrence relancée (était done depuis le 2026-10-28) : reprise du suivi', pass: `revue UX 2026-10-28 « ${UX_L401.verdict} »` });
  });

  it('voisin 12 : clos avec la vraie revue de L967 (« aucun faux refus »), le passage suivant démarre sans avis de critère ouvert', () => {
    const dir = ferme({ review: REVUE_L967 });
    clos(dir);
    const p = lePlan(dir);
    p.setStatus('L746', 'doing', '2027-01-29');
    expect(avisDeDemarrage(p, 'L746', 'doing', { root: dir, configPath: join(dir, 'cadence.yaml'), commandes: new Set() })).toEqual([]);
  });

  it('voisin 13 : un acquittement de doc « vérifié sur le banc » en décembre n\'exige pas de preuve de banc en janvier', async () => {
    const dir = projet();
    await cad(dir, DONE, 'docs-ok', 'L746', '--reason', 'Comportement inchangé, vérifié sur le banc');
    await cad(dir, DONE, 'done', 'L746');
    expect(L(dir).notes.at(-1)?.pass).toBe('doc acquittée le 2026-12-30 : Comportement inchangé, vérifié sur le banc');
    const r = await cad(dir, JANV, 'done', 'L746');
    expect(r.err).toBe('');
    expect(r.out).toContain('L746 → todo, passage du 2027-01-29 fait');
  });

  it('voisin 14 : une issue dite « hors périmètre et toujours ouverte » par la revue n\'est pas à fermer à la publication ; citée par une note, si', async () => {
    const dir = projet();
    await cad(dir, DONE, 'review', 'L746', 'conforme, issue #93 hors périmètre et toujours ouverte');
    await cad(dir, DONE, 'done', 'L746');
    const fermer = () => releaseIssueLines(dir, 'Mise à jour (L746)', '2.0.0').filter((x) => x.includes('gh issue close'));
    expect(fermer()).toEqual([]);
    await cad(dir, DONE, 'note', 'L746', 'règle l\'issue #94');
    expect(fermer().join('\n')).toContain('gh issue close 94');
    expect(fermer().join('\n')).not.toContain('close 93');
  });

  it('le champ pass: survit à une relecture et à une autre écriture du plan ; raf show le montre à la suite du texte', async () => {
    const dir = projet();
    await cad(dir, DONE, 'review', 'L746', 'conforme, rien à décider');
    await cad(dir, DONE, 'done', 'L746');
    expect(texteDuPlan(dir)).toContain('- { date: 2026-12-30, text: passage du 2026-12-30 terminé, pass: "revue 2026-12-30 « conforme, rien à décider »" }');
    await cad(dir, DONE, 'note', 'L746', 'RAS');
    expect(L(dir).notes.map((n) => n.pass)).toEqual(['revue 2026-12-30 « conforme, rien à décider »', undefined]);
    expect((await cad(dir, DONE, 'show', 'L746')).out).toContain('  2026-12-30  passage du 2026-12-30 terminé : revue 2026-12-30 « conforme, rien à décider »');
    expect((await suivant(join(dir, '..'), '2027-01-29T09:00:00Z')).next).toMatchObject({ lot: 'L746' });
  });
});
