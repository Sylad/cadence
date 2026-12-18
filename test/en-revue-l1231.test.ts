import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Plan } from '../src/plan/plan.js';
import { leadTourEntries } from '../src/lead/lead.js';
import { prochainLot } from '../src/lead/suivant.js';
import { reap } from './creneaux-libres-commun-l598.js';
import { cad, commit, git, project } from './suivant-en-revue-commun-l1094.js';
import { tempDir } from './helpers.js';

// L1231 (ticket #90) : cadence suivant et le moteur ne proposent plus un lot dont le dernier run a rendu `integre` sans revue postérieure (« en revue
// depuis HH:MM »), ni un lot dont le dernier run rendu au lead (porte rouge, échec, conflit) n'est pas clos. Vécu 17-12, canopy-geoserver : L308
// intégré à 19:54:19, relancé par le moteur à 19:56:08 avec le brief générique — un run Opus entier sur un travail fait, une revue faussée.

beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(reap);

/** Une heure locale du jour du test (les heures du plan et de la raison sont locales, comme `raf review`). */
const local = (h: number, m: number, s = 0): Date => new Date(2026, 11, 17, h, m, s);
const TICK = local(19, 56, 8);

/** L'état d'un run fini comme `cadence run` l'écrit : étapes datées, sa fin en dernier ; `integre` : le sha de la cible après l'intégration. */
function runFini(dir: string, id: string, lot: string, etat: string, o: { fin?: Date; integre?: string; debut?: string; clos?: true } = {}) {
  const runs = join(dir, '..', '.cadence-run');
  mkdirSync(runs, { recursive: true });
  const fin = o.fin ?? local(19, 54, 19);
  const state = {
    id, repo: dir, lot, etat, debut: o.debut ?? local(18, 48, 43).toISOString(),
    etapes: [{ nom: 'session', depuis: local(18, 49).toISOString() }, { nom: 'fin', depuis: fin.toISOString() }],
    ...(o.integre ? { integre: o.integre } : {}), ...(o.clos ? { clos: { date: local(20, 0).toISOString() } } : {}),
  };
  writeFileSync(join(runs, `${dir.split('/').at(-1)}-${id}.json`), JSON.stringify(state));
}

/** Passe `lot` en cours au plan (le run l'a démarré) et commite le plan seul (un commit de plan n'est pas du travail à relire). */
function demarrer(dir: string, lot: string) {
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  plan.setStatus(lot, 'doing', '2026-12-17');
  plan.save();
  git(dir, 'commit', '-qam', `plan: ${lot} démarré`);
}

/** Une revue de code au plan, à l'heure `time` (HH:MM locale) du jour `date`, sur `sha` ; rien n'est commité (le plan de l'arbre fait foi). */
function revue(dir: string, lot: string, verdict: string, o: { date?: string; time?: string; sha?: string | null } = {}) {
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  if (o.time) plan.verdictTime = o.time;
  plan.recordReview(lot, verdict, o.date ?? '2026-12-17', o.sha ?? null);
  plan.save();
}

type W = { project: string; lot: string; reason: string };
type S = { next: { project: string; lot: string; kind: string } | null; reason?: string; waiting: W[] };
const suivant = async (parent: string, now = TICK): Promise<S> => JSON.parse((await cad(parent, ['suivant', '--json'], now)).out) as S;

/** Le tirage du moteur (`tirer` de src/lead/moteur.ts) : `prochainLot` sans plafond de sessions, rien d'écarté. */
const moteur = (parent: string, now = TICK, entries = leadTourEntries(parent, '2026-12-17')) =>
  prochainLot(parent, '2026-12-17', { cap: Number.POSITIVE_INFINITY, env: { HOME: process.env.CADENCE_HOME! }, now, entries });

describe('L1231 — scénario L308 : run intégré à 19:54, tick du moteur à 19:56', () => {
  it('lot en cours, run intégré sans revue : rien à lancer, la raison dit « en revue depuis 19:54 » (suivant et moteur)', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot L308']);
    demarrer(geo, 'L1');
    const sha = commit(geo, 'feat(L1): le travail du run');
    runFini(geo, '20261217174843-1561785', 'L1', 'integre', { integre: sha });
    const s = await suivant(p);
    expect(s.next).toBeNull();
    expect(s.waiting).toEqual([{ project: 'geo', lot: 'L1', reason: 'L1 en revue depuis 19:54 (run 20261217174843-1561785 intégré, aucune revue depuis ; 1 commit non revu)' }]);
    const m = moteur(p);
    expect(m.next).toBeNull();
    expect(m.waiting.map((w) => w.reason)).toEqual(['L1 en revue depuis 19:54 (run 20261217174843-1561785 intégré, aucune revue depuis ; 1 commit non revu)']);
  });

  it('lot resté `todo` au plan, run intégré dont aucun commit ne cite le lot : retenu aussi (le trou de #90 : rien à compter, le lot se tirait)', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot L308', 'Lot neuf']);
    const sha = commit(geo, 'feat: travail sans citer le lot');
    runFini(geo, 'r1', 'L1', 'integre', { integre: sha });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2', kind: 'neuf' });
    expect(s.waiting).toEqual([{ project: 'geo', lot: 'L1', reason: 'L1 en revue depuis 19:54 (run r1 intégré, aucune revue depuis)' }]);
    expect(moteur(p).next).toMatchObject({ lot: 'L2' });
  });

  it('fin un autre jour que le tick : la date est dite (« depuis le 16-12 19:54 »)', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot']);
    demarrer(geo, 'L1');
    runFini(geo, 'r1', 'L1', 'integre', { fin: new Date(2026, 11, 16, 19, 54) });
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 en revue depuis le 16-12 19:54 (run r1 intégré, aucune revue depuis)');
  });
});

describe('L1231 — quelle revue est postérieure au run', () => {
  it('revue du même jour AVANT la fin du run (celle du run précédent) : le lot reste en revue', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '10:00' });
    runFini(geo, 'r2', 'L1', 'integre');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 en revue depuis 19:54 (run r2 intégré, aucune revue depuis)');
  });

  it('revue à la même minute que la fin du run (19:54 contre 19:54:19) : indécidable, le lot reste en revue', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:54' });
    runFini(geo, 'r2', 'L1', 'integre');
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
  });

  it('revue du même jour sans heure (écrite à la main) ou d\'un jour d\'avant : retenu ; d\'un jour d\'après : libéré', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r2', 'L1', 'integre');
    revue(geo, 'L1', 'non conforme : à reprendre');
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { date: '2026-12-16', time: '23:59' });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { date: '2026-12-18', time: '00:01' });
    expect((await suivant(p, local(23, 0))).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('revue non conforme après la fin : un lot neuf redevient tirable ; conforme : à clore, pas à relancer', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r2', 'L1', 'integre');
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:58' });
    let s = await suivant(p, local(20, 0));
    expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
    revue(geo, 'L1', 'conforme', { time: '19:59' });
    s = await suivant(p, local(20, 0));
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 relu conforme : à clore (raf done L1) ou à livrer, pas à relancer');
  });

  it('lot en cours relu après son run : jamais repris par le brief générique — conforme : à clore ; non conforme : à corriger avec le verdict', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    demarrer(geo, 'L1');
    runFini(geo, 'r2', 'L1', 'integre');
    revue(geo, 'L1', 'conforme', { time: '19:58' });
    let s = await suivant(p, local(20, 0));
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 relu après son run r2 intégré : à clore (raf done L1) ou à livrer, pas à relancer');
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:59' });
    s = await suivant(p, local(20, 0));
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 relu non conforme après son run r2 intégré : à corriger avec ce verdict, pas à reprendre');
  });

  it('sha : une revue sans heure qui a relu le sha intégré (ou un descendant) est postérieure ; une qui a relu son parent ne l\'est pas', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    const avant = commit(geo, 'feat(L1): première passe');
    const sha = commit(geo, 'feat(L1): le run');
    runFini(geo, 'r2', 'L1', 'integre', { integre: sha });
    revue(geo, 'L1', 'non conforme : à reprendre', { sha: avant });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { sha });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('état d\'avant les étapes (sans « fin ») : une revue du jour du début ne le libère pas, une revue d\'un jour d\'après, si', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    const runs = join(geo, '..', '.cadence-run');
    mkdirSync(runs, { recursive: true });
    writeFileSync(join(runs, 'geo-r0.json'), JSON.stringify({ id: 'r0', repo: geo, lot: 'L1', etat: 'integre', debut: local(18, 0).toISOString() }));
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '23:00' });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 en revue (run r0 intégré, aucune revue depuis)');
    revue(geo, 'L1', 'non conforme : à reprendre', { date: '2026-12-18', time: '08:00' });
    expect((await suivant(p, new Date(2026, 11, 18, 9, 0))).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('sha intégré inconnu du dépôt (run sur une autre copie) : git refuse, l\'heure décide', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r2', 'L1', 'integre', { integre: 'f'.repeat(40) });
    revue(geo, 'L1', 'non conforme : à reprendre', { sha: git(geo, 'rev-parse', 'HEAD') });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:58' });
    expect((await suivant(p, local(20, 0))).next).toMatchObject({ lot: 'L1' });
  });
});

describe('L1231 — runs rendus au lead, clos, et séquences', () => {
  for (const etat of ['porte-rouge', 'echec', 'conflit']) {
    it(`dernier run ${etat} non clos : lot neuf et lot en cours retenus ; clos par le lead : le lot neuf se tire`, async () => {
      const p = tempDir();
      const geo = await project(p, 'geo', ['Lot rendu neuf', 'Lot rendu en cours', 'Lot neuf']);
      demarrer(geo, 'L2');
      runFini(geo, 'r1', 'L1', etat);
      runFini(geo, 'r2', 'L2', etat);
      let s = await suivant(p);
      expect(s.next).toMatchObject({ lot: 'L3' });
      expect(s.waiting.map((w) => w.lot).sort()).toEqual(['L1', 'L2']);
      runFini(geo, 'r1', 'L1', etat, { clos: true });
      s = await suivant(p);
      expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
    });
  }

  it('le dernier run décide : intégré puis relancé et clos → tirable ; clos puis relancé et intégré → en revue', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot relancé', 'Lot neuf']);
    runFini(geo, 'r1', 'L1', 'integre', { debut: local(10, 0).toISOString() });
    runFini(geo, 'r2', 'L1', 'porte-rouge', { debut: local(11, 0).toISOString(), clos: true });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
    runFini(geo, 'r3', 'L1', 'integre', { debut: local(12, 0).toISOString() });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toMatch(/^L1 en revue depuis 19:54 \(run r3 intégré/);
  });

  it('run intégré clos par le lead (cadence run --clore) : ne retient plus un lot neuf', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r1', 'L1', 'integre', { clos: true });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });
});

describe('L1231 — données périmées entre le tour et le tirage', () => {
  it('le run finit intégré APRÈS le calcul du tour : le tirage relit les runs, le lot n\'est pas tiré', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    const entries = leadTourEntries(p, '2026-12-17');
    expect(entries[0]!.row.free?.map((f) => f.id)).toEqual(['L1', 'L2']);
    runFini(geo, 'r1', 'L1', 'integre');
    const m = moteur(p, TICK, entries);
    expect(m.next).toMatchObject({ lot: 'L2' });
    expect(m.waiting[0]!.reason).toMatch(/^L1 en revue depuis 19:54/);
  });

  it('une revue non conforme notée APRÈS le calcul du tour : le tirage rejuge le lot retiré des tirables, il se tire', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r1', 'L1', 'integre');
    const entries = leadTourEntries(p, '2026-12-17');
    expect(entries[0]!.row.free?.map((f) => f.id)).toEqual(['L2']);
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:58' });
    expect(moteur(p, local(20, 0), entries).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });
});

describe('L1231 — lead tour montre les lots en revue et les retire des tirables', () => {
  it('ligne du projet : « en revue L1 depuis 19:54, L2 rendu au lead (porte-rouge) » ; tirables et prochain sans eux ; JSON enRevue', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot intégré', 'Lot rendu', 'Lot neuf']);
    demarrer(geo, 'L1');
    runFini(geo, 'r1', 'L1', 'integre');
    runFini(geo, 'r2', 'L2', 'porte-rouge');
    const texte = (await cad(p, ['lead', 'tour'], TICK)).out.split('\n');
    const ligne = texte.find((l) => l.startsWith('geo · '))!;
    expect(ligne).toContain(' · en revue L1 depuis 19:54, L2 rendu au lead (porte-rouge) · ');
    expect(ligne).toContain(' · prochain L3 Lot neuf · ');
    const tirables = texte.find((l) => l.startsWith('tirables, ressources libres'));
    expect(tirables).toContain('geo:L3');
    expect(tirables).not.toContain('geo:L2');
    const [row] = JSON.parse((await cad(p, ['lead', 'tour', '--json'], TICK)).out) as { enRevue?: unknown; free?: { id: string }[] }[];
    expect(row!.enRevue).toEqual([
      { id: 'L1', run: 'r1', etat: 'integre', fin: local(19, 54, 19).toISOString() },
      { id: 'L2', run: 'r2', etat: 'porte-rouge', fin: local(19, 54, 19).toISOString() },
    ]);
    expect(row!.free?.map((f) => f.id)).toEqual(['L3']);
  });

  it('sans run en attente du lead, la ligne du tour ne change pas (pas de segment « en revue »)', async () => {
    const p = tempDir();
    await project(p, 'geo', ['Lot neuf']);
    const [row] = JSON.parse((await cad(p, ['lead', 'tour', '--json'], TICK)).out) as { enRevue?: unknown }[];
    expect(row!.enRevue).toBeUndefined();
    expect((await cad(p, ['lead', 'tour'], TICK)).out).not.toContain('en revue');
  });
});

// Seconde revue L1231 (Codex, 18-12) : trois défauts majeurs, chacun rejoué par le scénario de la revue.
describe('seconde revue L1231 — un lot en cours relu après son run intégré', () => {
  it('défaut 1 : revue indécise après le run → « relu sans verdict tranché … : à trancher », jamais « à clore »', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    demarrer(geo, 'L1');
    runFini(geo, 'r1', 'L1', 'integre');
    revue(geo, 'L1', 'indécis : à revoir', { time: '19:58' });
    const s = await suivant(p, local(20, 0));
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 relu sans verdict tranché (« indécis : à revoir ») après son run r1 intégré : à trancher, pas à relancer');
    // l'autre côté : conforme reste « à clore », non conforme « à corriger »
    revue(geo, 'L1', 'conforme', { time: '19:59' });
    expect((await suivant(p, local(20, 0))).waiting[0]!.reason).toBe('L1 relu après son run r1 intégré : à clore (raf done L1) ou à livrer, pas à relancer');
  });

  it('défaut 2 : revue conforme du sha intégré puis un correctif commité → « attend la revue (1 commit non revu) », pas « à clore »', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    demarrer(geo, 'L1');
    const sha = commit(geo, 'feat(L1): le travail du run');
    runFini(geo, 'r1', 'L1', 'integre', { integre: sha });
    revue(geo, 'L1', 'conforme', { sha });
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 relu après son run r1 intégré : à clore (raf done L1) ou à livrer, pas à relancer');
    commit(geo, 'fix(L1): correctif après la revue');
    let s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (1 commit non revu, run r1 intégré)');
    // non conforme puis deux correctifs : la correction attend sa revue, elle n'est plus « à corriger avec ce verdict »
    revue(geo, 'L1', 'non conforme : à reprendre', { sha });
    commit(geo, 'fix(L1): second correctif');
    s = await suivant(p);
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (2 commits non revus, run r1 intégré)');
    // la revue relit le dernier commit : plus rien de non revu, le verdict décide
    revue(geo, 'L1', 'conforme', { sha: git(geo, 'rev-parse', 'HEAD') });
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 relu après son run r1 intégré : à clore (raf done L1) ou à livrer, pas à relancer');
  });

  it('défaut 2 : en revue sans revue depuis, avec un commit non revu : les deux sont dits', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    demarrer(geo, 'L1');
    const sha = commit(geo, 'feat(L1): le travail du run');
    runFini(geo, 'r1', 'L1', 'integre', { integre: sha });
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 en revue depuis 19:54 (run r1 intégré, aucune revue depuis ; 1 commit non revu)');
  });
});

describe('seconde revue L1231 — défaut 3 : un tour calculé avant la revue garde l\'ordre « en tête »', () => {
  /** Deux lots en tête (`apres:` passé) : L1 depuis le 14, L2 depuis le 15 ; L1 tiré d'abord quand rien ne le retient. */
  async function deuxEnTete(p: string): Promise<string> {
    const geo = await project(p, 'geo', ['Lot prioritaire depuis le 14', 'Lot prioritaire depuis le 15']);
    const plan = Plan.load(join(geo, '.cadence/raf.yaml'));
    plan.setApres('L1', '2026-12-14');
    plan.setApres('L2', '2026-12-15');
    plan.save();
    commit(geo, 'plan: apres');
    return geo;
  }

  it('revue non conforme notée après le tour : le tirage sur le tour conservé rend L1 en tête, comme le tour recalculé', async () => {
    const p = tempDir();
    const geo = await deuxEnTete(p);
    runFini(geo, 'r1', 'L1', 'integre');
    const avant = leadTourEntries(p, '2026-12-17');
    expect(avant[0]!.row.head?.map((h) => h.id)).toEqual(['L2']);
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '20:00' });
    const conserve = moteur(p, local(20, 1), avant).next;
    const recalcule = moteur(p, local(20, 1)).next;
    expect(recalcule).toMatchObject({ lot: 'L1', kind: 'neuf' });
    expect(conserve).toEqual(recalcule);
    expect(conserve!.head).toBeDefined();
  });

  it('l\'autre côté : sans revue depuis, le tour conservé rend L2 en tête, L1 reste en revue', async () => {
    const p = tempDir();
    const geo = await deuxEnTete(p);
    runFini(geo, 'r1', 'L1', 'integre');
    const m = moteur(p, local(20, 1), leadTourEntries(p, '2026-12-17'));
    expect(m.next).toMatchObject({ lot: 'L2', kind: 'neuf' });
    expect(m.next!.head).toBeDefined();
    expect(m.waiting.map((w) => w.lot)).toEqual(['L1']);
  });
});
