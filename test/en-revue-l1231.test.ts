import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { verdictQueuedAt } from '../src/cli/gates.js';
import { Plan } from '../src/plan/plan.js';
import { enRevueIntegre, nonRevus } from '../src/lead/en-revue.js';
import { cmdRun } from '../v2/src/run/cli.js';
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
function runFini(dir: string, id: string, lot: string, etat: string, o: { fin?: Date; integre?: string; debut?: string; clos?: true; abandon?: string } = {}) {
  const runs = join(dir, '..', '.cadence-run');
  mkdirSync(runs, { recursive: true });
  const fin = o.fin ?? local(19, 54, 19);
  const state = {
    id, repo: dir, lot, etat, debut: o.debut ?? local(18, 48, 43).toISOString(),
    etapes: [{ nom: 'session', depuis: local(18, 49).toISOString() }, { nom: 'fin', depuis: fin.toISOString() }],
    ...(o.integre ? { integre: o.integre } : {}), ...(o.clos ? { clos: { date: local(20, 0).toISOString(), ...(o.abandon ? { abandon: o.abandon } : {}) } } : {}),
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

/**
 * Une revue de code au plan, à l'heure `time` (HH:MM locale) du jour `date`, sur `sha` ; rien n'est commité (le plan de l'arbre fait foi). Comme
 * `raf review`, l'heure s'écrit avec son instant UTC (troisième revue L1231) : `instant` le donne à la milliseconde, `false` écrit l'heure seule
 * (verdict d'avant L1231). Sans `time`, ni heure ni instant : un verdict écrit à la main.
 */
function revue(dir: string, lot: string, verdict: string, o: { date?: string; time?: string; sha?: string | null; instant?: Date | false } = {}) {
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  const date = o.date ?? '2026-12-17';
  if (o.time) plan.verdictTime = o.time;
  if (o.time && o.instant !== false) plan.verdictInstant = (o.instant ?? new Date(`${date}T${o.time}:00`)).toISOString();
  plan.recordReview(lot, verdict, date, o.sha ?? null);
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

  // Troisième revue L1231 : l'instant du verdict départage à la milliseconde (avant : « même minute, indécidable »)
  it('revue à la même minute que la fin du run (19:54:19) : tapée avant ou au même instant, le lot reste en revue ; une milliseconde après, libéré', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r2', 'L1', 'integre');
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:54' });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:54', instant: local(19, 54, 19) });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:54', instant: new Date(local(19, 54, 19).getTime() + 1) });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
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

  it('état d\'avant les étapes (sans « fin ») : une revue du jour du début ne le libère pas, une revue tapée plus de 24 h après le début, si', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    const runs = join(geo, '..', '.cadence-run');
    mkdirSync(runs, { recursive: true });
    writeFileSync(join(runs, 'geo-r0.json'), JSON.stringify({ id: 'r0', repo: geo, lot: 'L1', etat: 'integre', debut: local(18, 0).toISOString() }));
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '23:00' });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 en revue (run r0 intégré, aucune revue depuis)');
    // troisième revue L1231 : sans fin connue, « un jour d'après » est plus de 24 h après le début (18:00), dans tout fuseau — le lendemain 08:00 ne suffit plus
    revue(geo, 'L1', 'non conforme : à reprendre', { date: '2026-12-18', time: '08:00' });
    expect((await suivant(p, new Date(2026, 11, 18, 9, 0))).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { date: '2026-12-18', time: '18:00' });
    expect((await suivant(p, new Date(2026, 11, 18, 19, 0))).next).toMatchObject({ lot: 'L2' });
    revue(geo, 'L1', 'non conforme : à reprendre', { date: '2026-12-18', time: '18:01' });
    expect((await suivant(p, new Date(2026, 11, 18, 19, 0))).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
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

  // L1188 : les états que `--clore --abandon` clôt (attente ; en-cours vu « interrompu » ; quota), le lot est relancé autrement
  for (const etat of ['attente', 'en-cours', 'quota']) {
    it(`L1188 — dernier run ${etat} : le lot attend son run ; abandonné : il se tire, jamais « rendu au lead »`, async () => {
      const p = tempDir();
      const geo = await project(p, 'geo', ['Lot relancé', 'Lot neuf']);
      runFini(geo, 'r1', 'L1', etat);
      expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
      runFini(geo, 'r1', 'L1', etat, { clos: true, abandon: 'relancé autrement' });
      const s = await suivant(p);
      expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
      expect(JSON.stringify(s.waiting)).not.toContain('rendu au lead');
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

  // Troisième revue L1231 (mineur) : ce test fabriquait un run intégré `clos`, que la commande ne produit jamais — `cadence run --clore` refuse un
  // run intégré (v2/src/run/clore.ts). Il joue maintenant la commande : refusée, l'état n'est pas clos, seule une revue rend le lot.
  it('run intégré : cadence run --clore le refuse, le lot reste en revue ; seule une revue postérieure le rend', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r1', 'L1', 'integre');
    const dit: string[] = [];
    const code = await cmdRun(['--clore', 'r1'], { cwd: geo, env: {}, now: () => TICK, out: (l: string) => dit.push(l), err: (l: string) => dit.push(l) });
    expect(code).toBe(1);
    expect(dit.join('\n')).toBe('cadence run --clore r1 refusé : intégré par cadence run, son worktree et sa branche sont déjà retirés');
    expect(JSON.parse(readFileSync(join(p, '.cadence-run', 'geo-r1.json'), 'utf8'))).not.toHaveProperty('clos');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 en revue depuis 19:54 (run r1 intégré, aucune revue depuis)');
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:58' });
    expect((await suivant(p, local(20, 0))).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('état `integre` marqué `clos` à la main (la commande ne l\'écrit jamais) : lu comme tout run clos, il ne retient pas le lot', async () => {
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

// Troisième revue L1231 (Codex, 18-12) : deux défauts majeurs, chacun rejoué par le scénario de la revue.
describe('troisième revue L1231 — majeur 1 : la revue et la fin du run se comparent hors de tout fuseau', () => {
  const tz = process.env.TZ;
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
    verdictQueuedAt(null);
  });
  const FIN = '2026-12-17T18:54:19Z'; // 19:54:19 à Paris
  const r2 = { id: 'r2', etat: 'integre', fini: true, clos: false, sansSession: false, fin: FIN };
  /** Le verdict du lot lu par Paris et par UTC : les deux raisons. */
  const dansLesDeux = (review: Record<string, unknown>): string[] => ['Europe/Paris', 'UTC'].map((zone) => {
    process.env.TZ = zone;
    const lot = { id: 'L308', review: { date: '2026-12-17', verdict: 'conforme', commit: null, ...review } };
    return enRevueIntegre(lot as never, r2, { root: '.', now: new Date('2026-12-17T18:56:08Z') }) ?? '';
  });
  const EN_REVUE = ['L308 en revue depuis 19:54 (run r2 intégré, aucune revue depuis)', 'L308 en revue depuis 18:54 (run r2 intégré, aucune revue depuis)'];
  const RELU = Array(2).fill('L308 relu après son run r2 intégré : à clore (raf done L308) ou à livrer, pas à relancer') as string[];

  it('scénario de la revue : revue conforme de 19:10 (Paris, sans instant), run fini à 18:54:19Z → « en revue » lu de Paris comme d\'UTC', () => {
    expect(dansLesDeux({ time: '19:10' })).toEqual(EN_REVUE);
  });

  it('avec son instant : tapée à 19:10 Paris (18:10Z) → en revue ; à 19:58 Paris (18:58Z) → relue, dans les deux fuseaux', () => {
    expect(dansLesDeux({ time: '19:10', instant: '2026-12-17T18:10:00.000Z' })).toEqual(EN_REVUE);
    expect(dansLesDeux({ time: '19:58', instant: '2026-12-17T18:58:00.000Z' })).toEqual(RELU);
    // l'instant décide, pas l'heure murale : 18:58 écrit par une machine en UTC est après la fin, même lu de Paris où « 18:58 » précède « 19:54 »
    expect(dansLesDeux({ time: '18:58', instant: '2026-12-17T18:58:00.000Z' })).toEqual(RELU);
    // au même instant que la fin : rien ne les départage, en revue ; une milliseconde après : relue
    expect(dansLesDeux({ time: '19:54', instant: '2026-12-17T18:54:19.000Z' })).toEqual(EN_REVUE);
    expect(dansLesDeux({ time: '19:54', instant: '2026-12-17T18:54:19.001Z' })).toEqual(RELU);
  });

  it('sans instant (verdict d\'avant L1231 ou écrit à la main) : postérieure seulement si elle l\'est dans tout fuseau (UTC+14 compris)', () => {
    // le lendemain 08:54 à UTC+14 = 18:54:00Z la veille : avant la fin ; 08:55 : après, partout
    expect(dansLesDeux({ date: '2026-12-18', time: '08:54' })).toEqual(EN_REVUE);
    expect(dansLesDeux({ date: '2026-12-18', time: '08:55' })).toEqual(RELU);
    // sans heure : 00:00 de son jour — le lendemain ne suffit pas, le surlendemain si
    expect(dansLesDeux({ date: '2026-12-18' })).toEqual(EN_REVUE);
    expect(dansLesDeux({ date: '2026-12-19' })).toEqual(RELU);
  });

  it('illisible : jour de la revue, instant ou fin du run qui ne se lisent pas → en revue, jamais « relu »', () => {
    expect(dansLesDeux({ date: 'demain' })[0]).toMatch(/^L308 en revue/);
    expect(dansLesDeux({ date: '2026-12-19', instant: 'bientôt' })[0]).toMatch(/^L308 en revue/);
    const lot = { id: 'L308', review: { date: '2026-12-19', verdict: 'conforme', commit: null } };
    expect(enRevueIntegre(lot as never, { ...r2, fin: 'hier soir' }, { root: '.', now: TICK })).toBe('L308 en revue (run r2 intégré, aucune revue depuis)');
  });

  /** `raf review` joué à `now`, le jour du plan étant celui de l'horloge. */
  async function raf(dir: string, now: Date, ...argv: string[]) {
    const out: string[] = [];
    const jour = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const code = await run(argv, { cwd: dir, env: { RAF_TODAY: jour }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => now });
    expect(code, out.join('\n')).toBe(0);
  }
  const planDe = (dir: string): string => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');

  it('raf review écrit l\'instant UTC à côté de l\'heure locale, entre guillemets ; le plan le relit ; tapé à Paris, jugé en UTC : même réponse', async () => {
    process.env.TZ = 'Europe/Paris';
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r2', 'L1', 'integre', { fin: new Date(FIN) });
    await raf(geo, new Date('2026-12-17T18:10:00Z'), 'review', 'L1', 'non conforme : à reprendre');
    expect(planDe(geo)).toContain('review: { date: 2026-12-17, verdict: "non conforme : à reprendre", commit: null, time: "19:10", instant: "2026-12-17T18:10:00.000Z" }');
    expect(Plan.load(join(geo, '.cadence/raf.yaml')).lot('L1')!.review).toMatchObject({ time: '19:10', instant: '2026-12-17T18:10:00.000Z' });
    process.env.TZ = 'UTC';
    expect((await suivant(p, new Date('2026-12-17T18:56:08Z'))).waiting[0]!.reason).toBe('L1 en revue depuis 18:54 (run r2 intégré, aucune revue depuis)');
    // l'autre côté : la même revue tapée à 19:58 (Paris) rend le lot, lue d'UTC où « 19:58 » comme de Paris
    process.env.TZ = 'Europe/Paris';
    await raf(geo, new Date('2026-12-17T18:58:00Z'), 'review', 'L1', 'non conforme : encore');
    process.env.TZ = 'UTC';
    expect((await suivant(p, new Date('2026-12-17T19:00:00Z'))).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('une revue remplacée garde son instant dans prior_reviews', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot']);
    revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:10' });
    revue(geo, 'L1', 'non conforme : encore', { time: '19:58' });
    const lot = Plan.load(join(geo, '.cadence/raf.yaml')).lot('L1')!;
    expect(lot.priorReviews?.map((v) => v.instant)).toEqual([local(19, 10).toISOString()]);
    expect(lot.review?.instant).toBe(local(19, 58).toISOString());
  });

  it('instant mal formé au plan (écrit à la main, sans Z, ou date impossible) : ignoré, l\'heure murale décide dans tout fuseau', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r2', 'L1', 'integre');
    for (const instant of ['2026-12-17T19:58:00', '2026-12-17 19:58', '2026-13-45T19:58:00Z']) {
      revue(geo, 'L1', 'non conforme : à reprendre', { time: '19:58', instant: false });
      const f = join(geo, '.cadence/raf.yaml');
      writeFileSync(f, readFileSync(f, 'utf8').replace('time: "19:58" }', `time: "19:58", instant: "${instant}" }`));
      expect(readFileSync(f, 'utf8')).toContain(`instant: "${instant}"`);
      expect(Plan.load(f).lot('L1')!.review?.instant, instant).toBeUndefined();
      expect((await suivant(p, local(20, 0))).next, instant).toMatchObject({ lot: 'L2' });
    }
  });

  it('verdict mis en attente AVANT la fin du run et appliqué le lendemain : il garde son instant, le lot reste en revue ; tapé après la fin : relu', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    runFini(geo, 'r2', 'L1', 'integre');
    verdictQueuedAt(local(19, 50));
    await raf(geo, new Date(2026, 11, 18, 9, 0), 'review', 'L1', 'non conforme : à reprendre');
    expect(Plan.load(join(geo, '.cadence/raf.yaml')).lot('L1')!.review).toMatchObject({ date: '2026-12-18', time: '00:00', instant: local(19, 50).toISOString() });
    expect((await suivant(p, new Date(2026, 11, 18, 9, 1))).next).toMatchObject({ lot: 'L2' });
    verdictQueuedAt(local(19, 55));
    await raf(geo, new Date(2026, 11, 18, 9, 2), 'review', 'L1', 'non conforme : encore');
    expect((await suivant(p, new Date(2026, 11, 18, 9, 3))).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('jour du plan autre que celui de l\'horloge (RAF_TODAY) : ni heure ni instant écrits', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot']);
    const out: string[] = [];
    await run(['review', 'L1', 'conforme'], { cwd: geo, env: { RAF_TODAY: '2026-12-20' }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => TICK });
    const v = Plan.load(join(geo, '.cadence/raf.yaml')).lot('L1')!.review!;
    expect(v).toMatchObject({ date: '2026-12-20', verdict: 'conforme' });
    expect(v.time).toBeUndefined();
    expect(v.instant).toBeUndefined();
  });
});

describe('troisième revue L1231 — majeur 2 : un correctif resté sur une branche locale attend sa revue', () => {
  /** Lot en cours, run intégré sur `sha`, revue conforme de ce sha, puis `fix(L1)` commité sur la branche `correctif`, retour sur main. */
  async function correctifSurBranche(p: string): Promise<{ geo: string; sha: string; fix: string }> {
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    demarrer(geo, 'L1');
    const sha = commit(geo, 'feat(L1): le travail du run');
    runFini(geo, 'r', 'L1', 'integre', { integre: sha });
    revue(geo, 'L1', 'conforme', { sha });
    git(geo, 'commit', '-qam', 'plan: revue de L1');
    git(geo, 'checkout', '-q', '-b', 'correctif');
    const fix = commit(geo, 'fix(L1): test');
    git(geo, 'checkout', '-q', 'main');
    return { geo, sha, fix };
  }

  it('scénario de la revue : « attend la revue (1 commit sur la branche correctif, ni revu ni intégré…) », plus « à clore » — fonction et cadence suivant', async () => {
    const p = tempDir();
    const { geo, sha } = await correctifSurBranche(p);
    const plan = Plan.load(join(geo, '.cadence/raf.yaml'));
    const run = { id: 'r', etat: 'integre', fini: true, clos: false, sansSession: false, integre: sha };
    const attendu = 'L1 attend la revue (1 commit sur la branche correctif, ni revu ni intégré, run r intégré)';
    expect(enRevueIntegre(plan.lot('L1')!, run, { root: geo, now: TICK }, nonRevus(plan, geo, ['L1']).get('L1'))).toBe(attendu);
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe(attendu);
    expect(moteur(p).waiting.map((w) => w.reason)).toEqual([attendu]);
  });

  it('l\'autre côté : sans la branche, ou la branche retirée, la revue conforme décide (« à clore »)', async () => {
    const p = tempDir();
    const { geo } = await correctifSurBranche(p);
    git(geo, 'branch', '-qD', 'correctif');
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 relu après son run r intégré : à clore (raf done L1) ou à livrer, pas à relancer');
  });

  it('branche relue : conforme → « relu, à intégrer » ; non conforme → elle n\'est plus un travail en attente, le verdict décide', async () => {
    const p = tempDir();
    const { geo, fix } = await correctifSurBranche(p);
    revue(geo, 'L1', 'conforme', { sha: fix });
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche correctif, relu, à intégrer, run r intégré)');
    revue(geo, 'L1', 'non conforme : à reprendre', { sha: fix });
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 relu non conforme après son run r intégré : à corriger avec ce verdict, pas à reprendre');
  });

  it('correctif de la branche copié dans HEAD (cherry-pick) : compté une fois, comme commit non revu de HEAD ; avec un second resté sur la branche : les deux', async () => {
    const p = tempDir();
    const { geo, fix } = await correctifSurBranche(p);
    git(geo, 'cherry-pick', fix);
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 attend la revue (1 commit non revu, run r intégré)');
    git(geo, 'checkout', '-q', 'correctif');
    commit(geo, 'fix(L1): second correctif');
    git(geo, 'checkout', '-q', 'main');
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 attend la revue (1 commit non revu ; 1 commit sur la branche correctif, ni revu ni intégré, run r intégré)');
  });

  it('sans revue depuis le run : la branche rejoint « en revue depuis » ; un commit de la branche qui cite un autre lot ne compte pas', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    demarrer(geo, 'L1');
    runFini(geo, 'r', 'L1', 'integre');
    git(geo, 'checkout', '-q', '-b', 'correctif');
    commit(geo, 'fix(L2): un autre lot');
    git(geo, 'checkout', '-q', 'main');
    expect((await suivant(p)).waiting.find((w) => w.lot === 'L1')!.reason).toBe('L1 en revue depuis 19:54 (run r intégré, aucune revue depuis)');
    git(geo, 'checkout', '-q', 'correctif');
    commit(geo, 'fix(L1): test');
    git(geo, 'checkout', '-q', 'main');
    expect((await suivant(p)).waiting.find((w) => w.lot === 'L1')!.reason)
      .toBe('L1 en revue depuis 19:54 (run r intégré, aucune revue depuis ; 1 commit sur la branche correctif, ni revu ni intégré)');
  });

  it('données périmées : le correctif arrive sur la branche APRÈS le calcul du tour — le tirage du moteur relit git, le lot n\'est pas « à clore »', async () => {
    const p = tempDir();
    const geo = await project(p, 'geo', ['Lot', 'Lot neuf']);
    demarrer(geo, 'L1');
    const sha = commit(geo, 'feat(L1): le travail du run');
    runFini(geo, 'r', 'L1', 'integre', { integre: sha });
    revue(geo, 'L1', 'conforme', { sha });
    git(geo, 'commit', '-qam', 'plan: revue de L1');
    const entries = leadTourEntries(p, '2026-12-17');
    expect(moteur(p, TICK, entries).waiting[0]!.reason).toMatch(/à clore/);
    git(geo, 'checkout', '-q', '-b', 'correctif');
    commit(geo, 'fix(L1): test');
    git(geo, 'checkout', '-q', 'main');
    expect(moteur(p, TICK, entries).waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche correctif, ni revu ni intégré, run r intégré)');
  });
});
