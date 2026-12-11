// L1126/t5 : la revue de la passe t4 (~/projects/developpeur/.cadence/revues/cadence-L1126_t4.md, 11-12 10 h 35). Majeur 1 : un run tiré du
// journal se juge sur ses propres lignes, à une borne réaliste (90 min) ; majeur 2 : le projet d'un run dont le worktree est retiré redevient le
// dépôt ; mineur 3 : le repli « 24 h plus tard » d'un run du journal arrive, sur la vue du serveur.
process.env.TZ = 'Europe/Paris';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { lotConnu, projetConnu, runsDuMoteur } from '../src/salle/salle-evenements.js';
import { nomDuProjet, projetDuDossier } from '../src/salle/salle-etapes.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { EtatMachine, Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { PROJETS, vueFigee } from './salle-fixture-11-12.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { etatsDeLaVue } = await import(`${PAGE}bord.mjs`);
const { abandonne } = await import(`${PAGE}disposition.mjs`);

const a = (hm: string, jour = 11) => new Date(`2026-12-${jour}T${hm}+01:00`);
const cle = (r: RunSalle) => `${r.projet}:${r.lot}`;
const ligne = (hm: string, type: string, m: string, lot: string, source = 'moteur'): Evenement => ({ heure: a(hm).toISOString(), type, machine: m, lot, texte: '', source });
const duJournal = (v: VueSalle) => v.machines.flatMap((m) => m.runs).filter((r) => r.moteur);
const etats = (v: VueSalle) => duJournal(v).map((r) => [r.machine, cle(r), r.statut]);

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

// L1126/t6 (décision du lead après la revue de t5) : la borne de 90 min est supprimée — un run tiré du journal n'est jamais bloqué par une durée
// de silence. Les tests de ce bloc gardent ce que t5 a établi (ses propres lignes, reprise du moteur) et sont mis à jour pour le reste.
describe('L1126/t5 majeur 1 : un run tiré du journal se juge sur ses propres lignes', () => {
  const etat = (lignes: Evenement[]) => runsDuMoteur('tour', lignes, []).map((r) => [cle(r), r.statut, r.raison]);

  it('seules ses lignes (même lot, depuis son LANCÉ) datent son dernier signe de vie : pas celles des autres runs du journal', () => {
    const autres = [ligne('08:00', 'lancé', 'tour', 'p:L1'), ligne('09:20', 'a_revoir', 'ci-runner', 'p:L2'), ligne('09:25', 'lancé', 'tour', 'p:L3')];
    expect(runsDuMoteur('tour', autres, []).map((r) => [cle(r), r.dernier])).toEqual([['p:L1', a('08:00').toISOString()], ['p:L3', a('09:25').toISOString()]]);
    // une ligne de son lot après son LANCÉ (sans machine : une REVUE) est un signe de vie ; une d'avant son LANCÉ ne l'est pas
    const sienne = [ligne('07:00', 'revue', '', 'p:L1'), ligne('08:00', 'lancé', 'tour', 'p:L1'), ligne('09:00', 'revue', '', 'p:L1')];
    expect(etat(sienne)).toEqual([['p:L1', 'vol', '']]);
    expect(runsDuMoteur('tour', sienne, [])[0]!.dernier).toBe(a('09:00').toISOString());
    expect(runsDuMoteur('tour', sienne.slice(0, 2), [])[0]!.dernier).toBe(a('08:00').toISOString());
  });

  it('reprise du moteur : un LANCÉ resté sans FINI reste « en vol » (rien ne dit qu’il est mort), les lignes du moteur relancé ne sont pas les siennes', () => {
    // le moteur est tué à 06:30 pendant p:L1 (lancé à 06:00) ; relancé à 08:00, il lance p:L2 et écrit pour d'autres machines
    const lignes = [ligne('06:00', 'lancé', 'tour', 'p:L1'), ligne('08:00', 'lancé', 'tour', 'p:L2'), ligne('08:10', 'a_revoir', 'ci-runner', 'p:L3')];
    expect(etat(lignes)).toEqual([['p:L1', 'vol', ''], ['p:L2', 'vol', '']]);
    expect(runsDuMoteur('tour', lignes, [])[0]!.dernier).toBe(a('06:00').toISOString());
    // le moteur relancé rejoue p:L1 sur une autre machine : le run de tour est fini, celui de ci-runner vole
    const rejoue = [...lignes, ligne('08:05', 'lancé', 'ci-runner', 'p:L1')];
    expect(etat(rejoue).map((r) => r[0])).toEqual(['p:L2']);
    expect(runsDuMoteur('ci-runner', rejoue, []).map((r) => [cle(r), r.statut])).toEqual([['p:L1', 'vol']]);
    // rejoué sur la même machine : un seul run, le plus récent
    expect(runsDuMoteur('tour', [...lignes, ligne('08:05', 'lancé', 'tour', 'p:L1')], []).map((r) => [r.debut, r.statut]))
      .toEqual([[a('08:05').toISOString(), 'vol'], [a('08:00').toISOString(), 'vol']]);
  });

  it('la vraie salle figée, journal arrêté à 08:25 (muet depuis 08:05) : les 3 runs du journal sont en vol, pas bloqués', async () => {
    const jusque = (hm: string) => (t: string) => t.split('\n').filter((l) => !l || l.slice(11, 16) <= hm).join('\n');
    const v = await vueFigee(a('08:25'), { journal: jusque('08:25') });
    expect(etats(v)).toEqual([['tour', 'cadence:L1061', 'vol'], ['tour', 'cadence:L1083', 'vol'], ['ci-runner', 'atlas-web:Q4/admin-7', 'vol']]);
  });

  it('la vraie salle figée : les runs de 08:33, 08:47, 08:49 volent à 10:02, à 10:17 et encore à 12:00 (t5 : bloqués 90 min après leur LANCÉ)', async () => {
    for (const hm of ['10:02', '10:17', '12:00'])
      expect(etats(await vueFigee(a(hm)))).toEqual([['tour', 'cadence:L1083', 'vol'], ['tour', 'cadence:L1084', 'vol'], ['ci-runner', 'cadence:L1085', 'vol']]);
  });
});

describe('L1126/t5 majeur 2 : le projet d’un run dont le worktree est retiré redevient le dépôt', () => {
  it('projetDuDossier : sans préfixe caché, « -lead », « --passe-* », ni le lot ou un lot frère de la même tâche', () => {
    expect(projetDuDossier('.bb-maritime-atlas-Q4_admin-autres-6-lead', 'Q4/admin-autres-6')).toBe('maritime-atlas');
    expect(projetDuDossier('maritime-atlas-Q4_admin-autres-6-lead', 'Q4/admin-autres-6')).toBe('maritime-atlas');
    expect(projetDuDossier('.bb-cadence-L1126_t1', 'L1126/t2')).toBe('cadence'); // t2 à t5 tournent dans le dossier de t1
    expect(projetDuDossier('.bb-cadence-L1126_t1', 'L1126/t1')).toBe('cadence');
    expect(projetDuDossier('.bb-maritime-atlas-Q4_admin-autres-6--passe-2', 'Q4/admin-autres-6')).toBe('maritime-atlas');
    expect(projetDuDossier('.bb-maritime-atlas-Q4_admin-autres-6-lead--passe-r1', 'Q4/admin-autres-6')).toBe('maritime-atlas');
    // l'autre côté : un nom qui ne se termine pas par le lot n'est pas un dossier de travail
    expect(projetDuDossier('atlas-web-admin', 'L1')).toBeNull();
    expect(projetDuDossier('.bb-cadence-L1126_t1', 'L1127')).toBeNull();
    expect(projetDuDossier('.bb-cadence-L1126_t1', undefined)).toBeNull();
    expect(projetDuDossier('cadence', 'L1')).toBeNull();
  });

  it('nomDuProjet d’un dossier retiré : le dépôt (t4 rendait « atlas-web-Q4_admin-6-lead »)', () => {
    expect(nomDuProjet('/absent/.po-atlas-web-Q4_admin-6-lead', 'Q4/admin-6')).toBe('atlas-web');
    expect(nomDuProjet('/absent/.bb-cadence-L1126_t1', 'L1126/t4')).toBe('cadence');
    expect(nomDuProjet('/absent/.bb-cadence-L1126_t1', 'L999')).toBe('cadence-L1126_t1'); // sans le lot : comme avant
    expect(nomDuProjet('/absent/atlas-web', 'L1')).toBe('atlas-web');
  });

  it('projetConnu avec le lot : un projet du dossier suivi du lot y mène ; pas un projet inconnu, ni un nom sans le lot', () => {
    const connus = ['maritime-atlas', 'cadence', 'atlas-web'];
    expect(projetConnu('maritime-atlas-Q4_admin-autres-6-lead', connus, new Map(), 'Q4/admin-autres-6')).toBe('maritime-atlas');
    expect(lotConnu('maritime-atlas-Q4_admin-autres-6-lead:Q4/admin-autres-6', connus)).toBe('maritime-atlas:Q4/admin-autres-6');
    expect(lotConnu('cadence-L1126_t1:L1126/t5', connus)).toBe('cadence:L1126/t5');
    expect(projetConnu('autre-Q4_admin-6-lead', connus, new Map(), 'Q4/admin-6')).toBe('autre-Q4_admin-6-lead');
    expect(projetConnu('atlas-web-admin', connus, new Map(), 'L1')).toBe('atlas-web-admin');
    expect(projetConnu('atlas-web-Q4_admin-6-lead', connus, new Map(), undefined)).toBe('atlas-web-Q4_admin-6-lead');
  });

  it('la vraie salle figée, worktrees retirés : les runs « -lead » et les lignes du dossier de t1 portent leur dépôt', async () => {
    const plus = (t: string) => `${t.trimEnd()}\n2026-12-11 09:10 FINI portable atlas-web-Q4_admin-6-lead:Q4/admin-6 fini rc=integre → à revoir\n`;
    const v = await vueFigee(undefined, { worktreesRetires: true, journal: plus });
    const runs = v.machines.flatMap((m) => m.runs), noms = new Set(PROJETS.map(([n]) => n));
    expect(runs.filter((r) => !noms.has(r.projet)).map(cle)).toEqual([]);
    expect(runs.filter((r) => r.lot === 'N0/taf-echelle' || r.lot === 'Q4/admin-6').every((r) => r.projet === 'atlas-web')).toBe(true);
    expect(runs.some((r) => r.lot === 'Q4/admin-6' && r.statut === 'vol')).toBe(true);
    const lots = v.evenements.filter((e) => e.lot).map((e) => e.lot);
    expect(lots).toContain('atlas-web:Q4/admin-6');
    expect(lots).toContain('cadence:L1126/t2');
    expect(lots.filter((l) => /-lead:|L1126_t1:/.test(l))).toEqual([]);
  });

  it('une machine distante d’une version plus ancienne rend « atlas-web-Q4_admin-6-lead » : la salle le corrige ; « atlas-web-admin » reste', async () => {
    let t = a('09:00');
    const runs: RunSalle[] = [['atlas-web-Q4_admin-6-lead', 'Q4/admin-6'], ['atlas-web-admin', 'L1']].map(([projet, lot], i) => ({ id: `r${i}`, projet: projet!, lot,
      demande: '', machine: 'tour', statut: 'vol', raison: '', etape: 'Session', etapes: [], debut: t.toISOString(), dernier: t.toISOString() }));
    const config: ConfigSalle = { machines: [{ nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' } as MachineConfig], sources: [], bloqueApresMin: 20, port: 0, fichier: null };
    const s = serveurSalle({ config, dossiers: [], projets: ['/x/atlas-web'], env: {}, maintenant: () => t,
      lireDistante: async (): Promise<EtatMachine> => ({ lu: t.toISOString(), runs }), compterCommits: async () => 0 });
    fermer.push(s.fermer);
    t = a('09:01');
    await s.relireDistantes();
    expect(s.relire().machines[0]!.runs.map(cle)).toEqual(['atlas-web:Q4/admin-6', 'atlas-web-admin:L1']);
  });
});

describe('L1126/t5 mineur 3 : un run du journal sans fin écrite se replie 24 h après sa dernière ligne, sur la vue du serveur', () => {
  it('le 12-12 à 09:00, les 3 runs du journal de la veille sont encore dans la vue (en vol : L1126/t6) et repliés ; le fil ne garde que 24 h', async () => {
    const v = await vueFigee(a('09:00', 12)), t = a('09:00', 12).getTime();
    expect(etats(v)).toEqual([['tour', 'cadence:L1083', 'vol'], ['tour', 'cadence:L1084', 'vol'], ['ci-runner', 'cadence:L1085', 'vol']]);
    expect(duJournal(v).map((r) => abandonne(r, t))).toEqual([true, true, true]);
    const replies = etatsDeLaVue(v, t).abandonnes.map((x: { run: RunSalle }) => x.run).filter((r: RunSalle) => r.moteur).map(cle);
    expect(replies.sort()).toEqual(['cadence:L1083', 'cadence:L1084', 'cadence:L1085']);
    expect(v.evenements.filter((e) => e.source && !e.panne && t - Date.parse(e.heure) > 24 * 3600_000)).toEqual([]);
    expect(v.evenements.some((e) => e.source === 'moteur')).toBe(true); // les lignes de moins de 24 h restent (le 11-12 après 09:00)
  });

  it('le 12-12 à 08:40, seul L1084 (dernière ligne à 08:33 la veille) est replié', async () => {
    const v = await vueFigee(a('08:40', 12)), t = a('08:40', 12).getTime();
    expect(duJournal(v).map((r) => [cle(r), abandonne(r, t)])).toEqual([['cadence:L1083', false], ['cadence:L1084', true], ['cadence:L1085', false]]);
  });
});

it('docs/salle.md dit ce que fait le code : ses propres lignes, 48 h du journal, reprise du moteur, worktree retiré (la borne de 90 min : retirée en t6)', () => {
  const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'salle.md'), 'utf8').replace(/\s+/g, ' ');
  expect(doc).toMatch(/keeps 48 h of the log for these runs only/);
  expect(doc).toMatch(/`atlas-web-Q4_admin-6-lead` for lot `Q4\/admin-6` is `atlas-web`/);
  expect(doc).not.toMatch(/its last sign of life is the last line of its log/);
  expect(doc).not.toMatch(/90 min/);
});

describe.skipIf(!AVEC_CHROME)('L1126/t5 la page nourrie de la vraie salle, worktrees retirés, à 1440 px', () => {
  it('avions et fil portent le dépôt (atlas-web, cadence), jamais le dossier de travail ; à 08:25 (journal muet 20 min) aucun avion rouge', async () => {
    const plus = (t: string) => `${t.trimEnd()}\n2026-12-11 09:10 FINI portable atlas-web-Q4_admin-6-lead:Q4/admin-6 fini rc=integre → à revoir\n`;
    const v = await vueFigee(undefined, { worktreesRetires: true, journal: plus });
    const { n } = await pageDeVues(1440, v, fermer);
    const lu = await n.eval<{ avions: string[]; fil: string[] }>(`(() => ({
      avions: [...document.querySelectorAll('#avions .appareil [data-etiquette]')].map((e) => e.textContent),
      fil: [...document.querySelectorAll('#fil li')].map((li) => li.textContent) }))()`);
    expect(lu.avions).toEqual(['atlas-web:N0/taf-echelle', 'atlas-web:Q4/admin-6', 'cadence:L1084 · vu par le moteur, dernière ligne il y a 38 min',
      'cadence:L1083 · vu par le moteur, dernière ligne il y a 24 min', 'cadence:L1085 · vu par le moteur, dernière ligne il y a 22 min']);
    expect(lu.fil.join('\n')).toContain('atlas-web:Q4/admin-6');
    expect(lu.fil.filter((l) => /-lead|L1126_t1:/.test(l))).toEqual([]);
    if (process.env.SALLE_CAPTURES) {
      mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
      writeFileSync(join(process.env.SALLE_CAPTURES, 'salle-t5-worktrees-retires-1440.png'), Buffer.from(await n.capture(), 'base64'));
    }
    // le silence de 21 min du journal (08:05 → 08:26) : les runs du journal restent des avions en vol, pas rouges
    const jusque = (t: string) => t.split('\n').filter((l) => !l || l.slice(11, 16) <= '08:25').join('\n');
    const { n: n2 } = await pageDeVues(1440, await vueFigee(a('08:25'), { journal: jusque }), fermer);
    const rouges = await n2.eval<string[]>(`[...document.querySelectorAll('#avions .appareil')].filter((g) => g.querySelector('[data-etiquette]').textContent.includes('vu par le moteur'))
      .map((g) => g.querySelector('[data-etiquette]').textContent)`);
    // L1126/t7 (revue de t6, majeur 1) : atlas-web:Q4/admin-7, LANCÉ ci-runner à 08:01, n'est plus un avion — les états de la fixture (figés à
    // 09:01) portent le run de ce lot relancé à la main sur portable à 08:34 (aucune ligne LANCÉ portable au journal, seulement son FINI) : un
    // run plus récent du lot existe, celui du journal est replié « relancé à 08:34 »
    expect(rouges).toEqual(['cadence:L1061 · vu par le moteur, dernière ligne il y a 37 min', 'cadence:L1083 · vu par le moteur, dernière ligne il y a 33 min']); // aucun « bloqué depuis »
    await n2.eval(`document.querySelector('#abandonnes').open = true`);
    expect(await n2.eval<string[]>(`[...document.querySelectorAll('#abandonnes li')].map((li) => li.textContent).filter((t) => t.includes('Q4/admin-7'))`))
      .toEqual(['atlas-web:Q4/admin-7 sur ci-runner, relancé à 08:34']);
    if (process.env.SALLE_CAPTURES) writeFileSync(join(process.env.SALLE_CAPTURES, 'salle-t5-silence-0825-1440.png'), Buffer.from(await n2.capture(), 'base64'));
  }, 90_000);
});
