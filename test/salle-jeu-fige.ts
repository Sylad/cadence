// L1347 : le jeu figé de la salle (test/fixtures/salle-places/LISEZMOI.md) : une salle inventée, composée par le vrai serveur à une heure figée.
// La page se teste sur `vue.json`, servie par serveurDeVues() de test/salle-navigateur.ts avec `HISTOIRES`.
import { copyFileSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { lireSalle } from '../src/salle/salle-config.js';
import { runDeEtat, type EtatBrut } from '../src/salle/salle-etapes.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { LotsDuPlan } from '../src/salle/salle-tranche.js';
import type { HistoireLot, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';

export const DOSSIER_JEU = join(import.meta.dirname, 'fixtures', 'salle-places');
const lire = <T>(f: string): T => JSON.parse(readFileSync(join(DOSSIER_JEU, f), 'utf8')) as T;
const FIGE = lire<{ maintenant: string; muetteDepuis: string; machines: Record<string, EtatBrut[]> }>('etats.json');
const PLANS = lire<Record<string, { id: string; title: string; status: string }[]>>('plans.json');

/** L'heure du jeu : le 30-12-2026 à 18 h 00 (Paris). */
export const HEURE_JEU = new Date(FIGE.maintenant);
export const HISTOIRES = lire<Record<string, HistoireLot>>('histoires.json');

/** Ce que `cadence salle --etat` rend d'une machine à l'heure `t`. */
const etatDe = (machine: string, t: Date) => ({ lu: t.toISOString(), sources: [], evenements: [], runs: FIGE.machines[machine]!.map((e): RunSalle =>
  runDeEtat(e, { vivant: true, dernier: t.toISOString(), maintenant: t, bloqueApresMin: 20, machine, fichier: `/srv/etats/${basename(e.repo)}-${e.id}.json` })!) });

/** La vue du jeu, composée par le vrai serveur : `est` a répondu à 12 h 58, sa lecture échoue depuis. `lots` : et ce que sa route /histoire répond d'eux. */
export async function composerJeu(lots: readonly string[] = []): Promise<{ vue: VueSalle; histoires: Record<string, HistoireLot> }> {
  const parent = tempDir(), journal = join(parent, 'moteur.log');
  copyFileSync(join(DOSSIER_JEU, 'moteur.log'), journal);
  const config = lireSalle({ salle: { machines: ['nord', 'sud', 'est'].map((nom) => ({ nom, lire: 'commande', commande: 'etat' })),
    sources: [{ nom: 'moteur', fichier: journal }], complement: { commande: 'complement' } } }, join(parent, 'cadence.yaml'));
  let t = new Date(FIGE.muetteDepuis), muette = false;
  const s = serveurSalle({ config, dossiers: [], projets: Object.keys(PLANS).map((p) => join(parent, p)), env: {}, maintenant: () => t, compterCommits: async () => 12,
    lireDistante: async (m) => { if (muette && m.nom === 'est') throw new Error('ssh : délai de connexion dépassé'); return etatDe(m.nom, t); },
    lireComplement: async () => readFileSync(join(DOSSIER_JEU, 'complement.json'), 'utf8'),
    lirePlan: (d) => new Map(PLANS[basename(d)]!.map((l) => [l.id, l])) as unknown as LotsDuPlan });
  try {
    await s.relireCommits();
    await s.relireDistantes();
    muette = true;
    await s.relireDistantes();
    t = HEURE_JEU;
    await s.relireDistantes();
    await s.relireComplement();
    const vue = s.relire(), url = lots.length ? await s.ecouter(0) : '', histoires: Record<string, HistoireLot> = {};
    for (const lot of lots) histoires[lot] = await (await fetch(`${url}histoire?lot=${encodeURIComponent(lot)}`)).json() as HistoireLot;
    return { vue, histoires };
  } finally { await s.fermer(); }
}
