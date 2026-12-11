// L1126/t5 : la revue de la passe t4 (~/projects/developpeur/.cadence/revues/cadence-L1126_t4.md, 11-12 10 h 35). Majeur 1 : un run tiré du
// journal se juge sur ses propres lignes, à une borne réaliste (90 min) ; majeur 2 : le projet d'un run dont le worktree est retiré redevient le
// dépôt ; mineur 3 : le repli « 24 h plus tard » d'un run du journal arrive, sur la vue du serveur.
// L1126/t8 (décision de Sylvain du 11-12) : plus aucun run n'est tiré du journal du moteur — les tests du majeur 1 et du mineur 3 sont retirés
// avec ce comportement ; ceux du majeur 2 (le projet d'un run ou d'une ligne est son dépôt) restent.
process.env.TZ = 'Europe/Paris';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { lotConnu, projetConnu } from '../src/salle/salle-evenements.js';
import { nomDuProjet, projetDuDossier } from '../src/salle/salle-etapes.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { EtatMachine, RunSalle } from '../src/salle/salle-types.js';
import { PROJETS, vueFigee } from './salle-fixture-11-12.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const a = (hm: string, jour = 11) => new Date(`2026-12-${jour}T${hm}+01:00`);
const cle = (r: RunSalle) => `${r.projet}:${r.lot}`;
const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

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

it('docs/salle.md dit ce que fait le code : worktree retiré (la borne de 90 min : retirée en t6 ; les 48 h du journal : retirées en t8)', () => {
  const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'salle.md'), 'utf8').replace(/\s+/g, ' ');
  expect(doc).toMatch(/`atlas-web-Q4_admin-6-lead` for lot `Q4\/admin-6` is `atlas-web`/);
  expect(doc).not.toMatch(/its last sign of life is the last line of its log/);
  expect(doc).not.toMatch(/90 min/);
});

describe.skipIf(!AVEC_CHROME)('L1126/t5 la page nourrie de la vraie salle, worktrees retirés, à 1440 px', () => {
  it('avions et fil portent le dépôt (atlas-web, cadence), jamais le dossier de travail', async () => {
    const plus = (t: string) => `${t.trimEnd()}\n2026-12-11 09:10 FINI portable atlas-web-Q4_admin-6-lead:Q4/admin-6 fini rc=integre → à revoir\n`;
    const v = await vueFigee(undefined, { worktreesRetires: true, journal: plus });
    const { n } = await pageDeVues(1440, v, fermer);
    const lu = await n.eval<{ avions: string[]; fil: string[] }>(`(() => ({
      avions: [...document.querySelectorAll('#avions .appareil [data-etiquette]')].map((e) => e.textContent),
      fil: [...document.querySelectorAll('#fil li')].map((li) => li.textContent) }))()`);
    // L1126/t8 : les trois avions « vu par le moteur » de tour et ci-runner ne sont plus dessinés (aucun run tiré du journal)
    expect(lu.avions).toEqual(['atlas-web:N0/taf-echelle', 'atlas-web:Q4/admin-6']);
    expect(lu.fil.join('\n')).toContain('cadence:L1126/t2');
    expect(lu.fil.join('\n')).toContain('atlas-web:Q4/admin-6');
    expect(lu.fil.filter((l) => /-lead|L1126_t1:/.test(l))).toEqual([]);
    if (process.env.SALLE_CAPTURES) {
      mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
      writeFileSync(join(process.env.SALLE_CAPTURES, 'salle-t5-worktrees-retires-1440.png'), Buffer.from(await n.capture(), 'base64'));
    }
  }, 90_000);
});
