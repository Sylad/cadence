// L1140, revue r2 (.cadence/revues/cadence-L1140.md, revue auto 087e4202) : un test par scénario de la revue, Claude (majeurs 1 à 4) puis second avis Codex.
// 1 : la DERNIÈRE ligne VERDICT du fichier fait foi. 2 : le fichier d'un lot à « / » s'appelle `<dépôt>-<lot avec _>.md`. 3 et Codex : le fichier est
// placé à son heure parmi les revues du jour. 4 et Codex : une conforme périmée restée en attente ne remet rien à zéro. Codex : shas de revue auto
// voisins (abcdef01, abcdef02), `--vu-depot` d'une revue en attente.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import { modeleDeDepart, revueDuPlan, revueDuFichier, revuesNonConformes, type Revue } from '../src/run/escalade.js';
import { PLAN_EN_ATTENTE } from '../../scripts/arbre-non-commite.mjs';
import { cleRevue, memeCle } from '../../scripts/revue-cle.mjs';
import { depot } from './run-outils.js';
import { dossierTemp } from './temp.js';

const opus = { modele: 'opus', raison: 'par défaut' };
function fauxRaf(lot: Record<string, unknown> = {}): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify([{ id: 'L1', status: 'doing', ...lot }]))});\n`);
  return f;
}
/** Le fichier de revue du moteur ; `corps` : ce qui suit l'en-tête (les lignes VERDICT comprises). */
function fichierRevue(repo: string, p: { sha: string; date: string; corps: string; lot?: string; fichier?: string }): string {
  const lot = p.lot ?? 'L1', d = join(dirname(repo), '.cadence', 'revues'), f = join(d, p.fichier ?? `projet-${lot}.md`);
  mkdirSync(d, { recursive: true });
  writeFileSync(f, `projet: projet\nlot: ${lot}\nref: dark-blue/${lot}\nsha: ${p.sha}\ndate: ${p.date}\nrc: 0\n---\nJ'ai relu.\n\n${p.corps}\n`);
  return f;
}
/** Une écriture du plan en attente, tapée à l'heure locale `heure` du 11-12. */
const enAttente = (heure: string, ...argv: string[]) => ({ date: new Date(`2026-12-11T${heure}:00`).toISOString(), tenu: 'cadence run x', argv });
function attente(repo: string, ...w: ReturnType<typeof enAttente>[]): void {
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, PLAN_EN_ATTENTE), stringify(w));
}
const NC = (commit: string, date = '2026-12-11', time?: string): Revue => ({ date, verdict: `non conforme : ${commit}`, commit, ...(time ? { time } : {}) });
const OK = (commit: string, date = '2026-12-11', time?: string): Revue => ({ date, verdict: 'conforme', commit, ...(time ? { time } : {}) });
const depart = (repo: string, lot: Record<string, unknown>, id = 'L1') => { const plan = revueDuPlan(repo, id, fauxRaf(lot)); return { plan, d: modeleDeDepart(opus, id, [], plan) }; };

describe('L1140 r2 — majeur 1 : la dernière ligne VERDICT du fichier fait foi, comme pour le moteur', () => {
  const CODEX = 'VERDICT: conforme\n\n## Second avis Codex (non conforme)\n\n- **Majeur** · y\n\nVERDICT: non conforme (second avis Codex en désaccord)';

  it('Claude conforme, Codex non conforme (ligne ajoutée en fin de fichier) : lu non conforme ; avec une non conforme au plan → Fable, pas Opus', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 12:00', corps: CODEX });
    expect(revueDuFichier(repo, 'L1').revue?.verdict).toBe('non conforme (second avis Codex en désaccord) (revue auto 3333cccc, projet-L1.md)');
    const { d } = depart(repo, { review: NC('aaa', '2026-12-10') });
    expect([d.modele, d.raison]).toEqual(['fable', '2 revues non conformes du lot L1 (2026-12-10, 2026-12-11 revue auto)']);
  });

  it('l\'autre sens : une première ligne non conforme puis une dernière conforme → conforme, le compte repart de zéro', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 12:00', corps: 'VERDICT: non conforme\n\nrelu après correction\n\n**VERDICT: conforme**' });
    expect(revueDuFichier(repo, 'L1').revue?.verdict).toBe('conforme (revue auto 3333cccc, projet-L1.md)');
    expect(depart(repo, { review: NC('bbb', '2026-12-10'), prior_reviews: [NC('aaa', '2026-12-09')] }).d.modele).toBe('opus');
  });
});

describe('L1140 r2 — fichier lu pendant que la revue s\'écrit', () => {
  it('en-tête du lot posé, pas encore de VERDICT : non comptée, et la ligne de lancement le dit (avant : rien, en silence) ; le VERDICT arrivé, elle compte', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 12:00', corps: '**Majeur 1** — x.' });
    expect(revueDuFichier(repo, 'L1')).toEqual({ erreur: 'revue auto sans ligne VERDICT (projet-L1.md du 2026-12-11 12:00 : revue en cours ou interrompue)' });
    const d = depart(repo, { review: NC('aaa', '2026-12-10') }).d;
    expect([d.modele, d.raison]).toEqual(['opus', 'par défaut ; revues non comptées : revue auto sans ligne VERDICT (projet-L1.md du 2026-12-11 12:00 : revue en cours ou interrompue)']);
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 12:00', corps: '**Majeur 1** — x.\n\nVERDICT: non conforme' });
    expect(depart(repo, { review: NC('aaa', '2026-12-10') }).d.modele).toBe('fable');
    // le fichier d'un autre lot sans VERDICT ne dit rien
    fichierRevue(repo, { lot: 'L2', fichier: 'projet-L1.md', sha: '3333cccc', date: '2026-12-11 12:00', corps: 'x' });
    expect(revueDuFichier(repo, 'L1')).toEqual({});
  });
});

describe('L1140 r2 — majeur 2 : le fichier d\'un lot à « / » porte « _ » dans son nom', () => {
  it('cadence run --lot L1/t3 : `projet-L1_t3.md` (en-tête lot: L1/t3) est lu ; avant, `projet-L1/t3.md` n\'existait jamais', () => {
    const repo = depot();
    fichierRevue(repo, { lot: 'L1/t3', fichier: 'projet-L1_t3.md', sha: '3333cccc', date: '2026-12-11 12:00', corps: 'VERDICT: non conforme' });
    expect(revueDuFichier(repo, 'L1/t3').revue).toMatchObject({ commit: '3333cccc', verdict: 'non conforme (revue auto 3333cccc, projet-L1_t3.md)' });
    expect(revueDuFichier(repo, 'L1')).toEqual({}); // pas le fichier du lot parent
    const plan = revueDuPlan(repo, 'L1/t3', fauxRaf());
    expect(plan.revue?.auto).toBe(true);
    expect(modeleDeDepart(opus, 'L1/t3', [{ id: 'a', repo, lot: 'L1/t3', etat: 'porte-rouge', debut: '2026-12-10T08:00:00Z', revue: NC('aaa', '2026-12-10') }], plan).modele).toBe('fable');
  });

  it('lot maritime Q4/a-propos-3 → `projet-Q4_a-propos-3.md`', () => {
    const repo = depot();
    fichierRevue(repo, { lot: 'Q4/a-propos-3', fichier: 'projet-Q4_a-propos-3.md', sha: '3333cccc', date: '2026-12-11 12:00', corps: 'VERDICT: non conforme' });
    expect(revueDuFichier(repo, 'Q4/a-propos-3').revue?.commit).toBe('3333cccc');
  });

  it('deux lots, un fichier (L1/t3 et L1_t3) : l\'en-tête dit lequel a été relu — le fichier de L1_t3 n\'est pas compté pour L1/t3, et la ligne le dit', () => {
    const repo = depot();
    fichierRevue(repo, { lot: 'L1_t3', sha: '3333cccc', date: '2026-12-11 12:00', corps: 'VERDICT: non conforme' });
    expect(revueDuFichier(repo, 'L1_t3').revue?.commit).toBe('3333cccc');
    expect(revueDuFichier(repo, 'L1/t3')).toEqual({ erreur: 'revue auto non comptée (projet-L1_t3.md : son en-tête dit « lot: L1_t3 », attendu « lot: L1/t3 » — le fichier est aussi celui d\'un lot L1_t3)' });
    expect(revueDuPlan(repo, 'L1/t3', fauxRaf()).erreur).toContain('revue auto non comptée (projet-L1_t3.md');
  });
});

describe('L1140 r2 — majeur 3 et Codex : le fichier est placé à son heure parmi les revues du jour', () => {
  it('majeur 3 : revue auto non conforme à 11 h, raf review conforme à 15 h sur un autre commit, sans la citer → la conforme reste la dernière revue', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 11:00', corps: 'VERDICT: non conforme' });
    const { plan, d } = depart(repo, { review: OK('ddd', '2026-12-11', '15:00') });
    expect(plan.revue).toEqual(OK('ddd', '2026-12-11', '15:00'));
    expect(d).toMatchObject({ modele: 'opus', correctionRevue: false });
    expect(d.revue).toBeUndefined();
  });

  it('majeur 3, l\'autre sens : raf review conforme à 9 h, revue auto non conforme à 11 h → le fichier est la dernière revue, le run corrige après revue', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 11:00', corps: 'VERDICT: non conforme' });
    const plan = revueDuPlan(repo, 'L1', fauxRaf({ review: OK('ddd', '2026-12-11', '09:00') }));
    expect(plan.revue).toMatchObject({ auto: true, time: '11:00', commit: '3333cccc' });
    const integre = [{ id: 'a', repo, lot: 'L1', etat: 'integre', debut: '2026-12-10T08:00:00Z' }];
    expect(modeleDeDepart(opus, 'L1', integre, plan)).toMatchObject({ correctionRevue: true, revue: { commit: '3333cccc' } });
  });

  it('Codex : une conforme auto du matin restée en fichier, deux non conformes au plan l\'après-midi → elle ne les efface pas, Fable', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 08:00', corps: 'VERDICT: conforme' });
    const { plan, d } = depart(repo, { review: NC('bbb', '2026-12-11', '15:00'), prior_reviews: [NC('aaa', '2026-12-11', '14:00')] });
    expect(plan.revue?.commit).toBe('bbb');
    expect([d.modele, d.raison]).toEqual(['fable', '2 revues non conformes du lot L1 (2026-12-11, 2026-12-11)']);
  });

  it('Codex, l\'autre sens : la conforme auto de 16 h, après les deux non conformes de 14 h et 15 h, remet à zéro ; entre les deux (14 h 30), une seule reste', () => {
    const repo = depot(), lot = { review: NC('bbb', '2026-12-11', '15:00'), prior_reviews: [NC('aaa', '2026-12-11', '14:00')] };
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 16:00', corps: 'VERDICT: conforme' });
    expect(depart(repo, lot).d).toMatchObject({ modele: 'opus', correctionRevue: false });
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 14:30', corps: 'VERDICT: conforme' });
    const { plan, d } = depart(repo, lot);
    expect(plan.precedentes).toBeUndefined();
    expect([d.modele, d.revue?.commit]).toEqual(['opus', 'bbb']);
  });

  it('dans le doute (verdict du plan sans heure, ou à la même minute), le fichier ne peut que compter : conforme, il n\'efface rien ; non conforme, il est la dernière', () => {
    const repo = depot(), sansHeure = { review: NC('bbb'), prior_reviews: [NC('aaa')] };
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 23:59', corps: 'VERDICT: conforme' });
    expect(depart(repo, sansHeure).d.modele).toBe('fable');
    // à la même minute que bbb : elle efface aaa (14 h, antérieure sans doute), pas bbb, qui reste la revue à corriger
    const minute = depart(repo, { review: NC('bbb', '2026-12-11', '23:59'), prior_reviews: [NC('aaa', '2026-12-11', '14:00')] });
    expect([minute.plan.precedentes, minute.d.revue?.commit, minute.d.modele]).toEqual([undefined, 'bbb', 'opus']);
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 00:01', corps: 'VERDICT: non conforme' });
    const { plan, d } = depart(repo, { review: OK('ddd') });
    expect(plan.revue?.auto).toBe(true);
    expect(d.revue?.commit).toBe('3333cccc');
    // un fichier sans heure (date: 2026-12-11) : même doute
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11', corps: 'VERDICT: conforme' });
    expect(depart(repo, { review: NC('bbb', '2026-12-11', '15:00'), prior_reviews: [NC('aaa', '2026-12-11', '14:00')] }).d.modele).toBe('fable');
  });

  it('un autre jour, l\'heure ne compte pas : le fichier de la veille à 23 h précède le plan d\'aujourd\'hui à 8 h', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-10 23:00', corps: 'VERDICT: non conforme' });
    expect(depart(repo, { review: OK('ddd', '2026-12-11', '08:00') }).plan.revue?.commit).toBe('ddd');
  });

  it('revue en attente : elle porte l\'heure où elle a été tapée — une conforme tapée à 15 h ne remet pas à zéro la revue auto non conforme de 16 h, mais bien celle de 14 h', () => {
    const repo = depot();
    attente(repo, enAttente('15:00', 'review', 'L1', 'conforme', '--vu', 'ddd'));
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 16:00', corps: 'VERDICT: non conforme' });
    expect(depart(repo, {}).plan.revue).toMatchObject({ auto: true, commit: '3333cccc' });
    fichierRevue(repo, { sha: '3333cccc', date: '2026-12-11 14:00', corps: 'VERDICT: non conforme' });
    const { plan, d } = depart(repo, {});
    expect(plan.revue).toMatchObject({ verdict: 'conforme', commit: 'ddd', en_attente: true, time: '15:00' });
    expect(d.revue).toBeUndefined();
  });
});

describe('L1140 r2 — majeur 4 et Codex : une conforme périmée restée en attente ne remet rien à zéro', () => {
  it('A et B non conformes au plan, une conforme tardive sur A encore en attente (raf la refuse : verdict périmé) → les deux comptent, Fable', () => {
    const repo = depot();
    attente(repo, enAttente('16:00', 'review', 'L1', 'conforme', '--vu', 'aaa'));
    const { plan, d } = depart(repo, { review: NC('bbb'), prior_reviews: [NC('aaa')] });
    expect(plan.revue).toEqual(NC('bbb'));
    expect([d.modele, d.raison]).toEqual(['fable', '2 revues non conformes du lot L1 (2026-12-11, 2026-12-11)']);
  });

  it('l\'autre sens : la conforme en attente porte sur un commit neuf, ou sur la revue courante → elle remet à zéro, Opus', () => {
    const repo = depot(), lot = { review: NC('bbb'), prior_reviews: [NC('aaa')] };
    attente(repo, enAttente('16:00', 'review', 'L1', 'conforme', '--vu', 'ccc'));
    expect(depart(repo, lot).d.modele).toBe('opus');
    attente(repo, enAttente('16:00', 'review', 'L1', 'conforme après relecture', '--vu', 'bbb'));
    expect(depart(repo, lot).d.modele).toBe('opus');
  });

  it('Codex : une conforme A déjà au plan puis remplacée par deux non conformes, rejouée en attente → périmée (l\'historique garde la conforme), Fable', () => {
    const repo = depot();
    attente(repo, enAttente('16:00', 'review', 'L1', 'conforme', '--vu', 'aaa'));
    expect(depart(repo, { review: NC('ccc'), prior_reviews: [OK('aaa'), NC('bbb')] }).d.modele).toBe('fable');
    // la conforme de l'historique remet bien à zéro ce qui la précède : une non conforme d'avant elle ne compte plus
    expect(depart(repo, { review: NC('ccc'), prior_reviews: [NC('zzz'), OK('aaa')] }).d.modele).toBe('opus');
  });

  it('une conforme auto en fichier qui reprend une revue déjà remplacée au plan (même sha cité) n\'est pas rejouée', () => {
    const repo = depot(), cite = (v: string, sha: string, commit: string): Revue => ({ date: '2026-12-11', verdict: `${v} : revue auto ${sha}, reporté sur main`, commit });
    fichierRevue(repo, { sha: '1111aaaa', date: '2026-12-11 18:00', corps: 'VERDICT: conforme' });
    expect(depart(repo, { review: NC('ccc'), prior_reviews: [cite('non conforme', '1111aaaa', 'bbb')] }).d.modele).toBe('fable');
  });
});

describe('L1140 r2 — Codex : deux revues auto aux shas voisins sont deux revues', () => {
  const cite = (sha: string): Revue => ({ date: '2026-12-11', verdict: `non conforme : revue auto ${sha}, reporté sur main 9999`, commit: '9999fff' });

  it('abcdef01 et abcdef02 : deux clés, deux revues → Fable (avant : la clé tronquée à 7 caractères n\'en comptait qu\'une)', () => {
    expect(memeCle(cleRevue(cite('abcdef01')), cleRevue(cite('abcdef02')))).toBe(false);
    expect(revuesNonConformes([], cite('abcdef02'), [cite('abcdef01')])).toHaveLength(2);
    expect(depart(depot(), { review: cite('abcdef02'), prior_reviews: [cite('abcdef01')] }).d.modele).toBe('fable');
  });

  it('la même revue citée court et long (087e420, 087e4202, sha entier du fichier) reste une seule revue ; une revue UX à l\'ancre différente, une autre', () => {
    const long = `087e4202${'0'.repeat(32)}`;
    expect(memeCle(cleRevue(cite('087e420')), cleRevue(cite('087e4202')))).toBe(true);
    expect(memeCle(cleRevue(cite('087E4202')), cleRevue(cite(long)))).toBe(true);
    expect(memeCle('ux|2026-12-10T08:00:00Z|auto|087e420', 'ux||auto|087e4202')).toBe(false);
    expect(memeCle('@087e420', '@087e4202')).toBe(false); // un commit relu n'est pas un sha cité : égalité stricte
    const repo = depot();
    fichierRevue(repo, { sha: long, date: '2026-12-11 12:00', corps: 'VERDICT: non conforme' });
    const { plan, d } = depart(repo, { review: cite('087e4202') });
    expect(plan.revue).toEqual(cite('087e4202')); // le plan la cite : le fichier n'est pas une seconde revue
    expect(d.modele).toBe('opus');
    // vue par un run dans son fichier (sha entier), puis reportée au plan (8 caractères) : une seule
    const vue = revueDuFichier(repo, 'L1').revue!;
    expect(vue.verdict).toBe(`non conforme (revue auto ${long}, projet-L1.md)`);
    expect(revuesNonConformes([{ id: 'a', repo, lot: 'L1', etat: 'porte-rouge', debut: '2026-12-11T08:00:00Z', revue: vue }], cite('087e4202'))).toHaveLength(1);
  });
});

describe('L1140 r2 — Codex : une revue en attente garde les dépôts voisins relus (--vu-depot)', () => {
  const multi = (voisin: string | null): Revue => ({ date: '2026-12-11', verdict: 'non conforme : a', commit: 'aaa', repos: { '../front=x': voisin } });

  it('une seule revue multidépôt, déjà au plan et rejouée dans l\'attente : une revue, Opus ; aux voisins différents, deux, Fable', () => {
    const repo = depot();
    attente(repo, enAttente('12:00', 'review', 'L1', 'non conforme : a', '--vu', 'aaa', '--vu-depot', '../front=x=f1'));
    const { plan, d } = depart(repo, { review: multi('f1') });
    expect(plan.revue).toMatchObject({ commit: 'aaa', repos: { '../front=x': 'f1' }, en_attente: true });
    expect(d.modele).toBe('opus');
    attente(repo, enAttente('12:00', 'review', 'L1', 'non conforme : a', '--vu', 'aaa', '--vu-depot', '../front=x=f2'));
    expect(depart(repo, { review: multi('f1') }).d.modele).toBe('fable');
  });

  it('voisin sans commit (`aucun`) : null, comme au plan', () => {
    const repo = depot();
    attente(repo, enAttente('12:00', 'review', 'L1', 'non conforme : a', '--vu', 'aucun', '--vu-depot', '../front=x=aucun'));
    expect(revueDuPlan(repo, 'L1', fauxRaf()).revue).toMatchObject({ commit: null, repos: { '../front=x': null } });
    expect(readFileSync(join(repo, PLAN_EN_ATTENTE), 'utf8')).toContain('--vu-depot');
  });
});
