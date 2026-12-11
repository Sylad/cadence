// L1126/t3 : la salle réelle du 11-12, figée et anonymisée (test/fixtures/salle-11-12, tirée en lecture seule de nos machines à 09 h 11 :
// les états de cadence run du dossier, dont les dossiers de travail cachés « .<machine>-<projet>-<lot> », les lignes du jour du journal du
// moteur, deux machines distantes dont la lecture par ssh échoue sur « cadence: command not found »). Noms de machines et de projets remplacés
// par ceux de la maquette v3 (portable, tour, ci-runner, atlas-web, status…). Spec v3, § 6 : les tests de la passe t2 tournaient sur des données
// de démo propres ; ceux-ci tournent sur ce qui a été vraiment vu.
import { copyFileSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { processStart } from '../src/proc.js';
import { lireSalle } from '../src/salle/salle-config.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';

const FIXTURE = join(import.meta.dirname, 'fixtures', 'salle-11-12');

interface EtatFige { fichier: string; etat: Record<string, unknown> & { repo: string }; mtime: string; vivant?: boolean }
const fige = JSON.parse(readFileSync(join(FIXTURE, 'etats.json'), 'utf8')) as { maintenant: string; demarrage: string; etats: EtatFige[] };

/** L'instant figé (09:11:30) et celui où la salle a été lancée (09:00) : la lecture des deux machines distantes échoue depuis. */
export const MAINTENANT = new Date(fige.maintenant);
export const DEMARRAGE = new Date(fige.demarrage);

/** Les projets de l'océan de la maquette v3 et leurs commits des 30 derniers jours, dans l'ordre priority:. */
export const PROJETS: [string, number][] = [['cadence', 1733], ['atlas-web', 1657], ['claude-code-codex', 618], ['warhammer40k', 556], ['avatar-pandora', 306],
  ['ol-companion', 255], ['finance-tracker', 237], ['blue-fleet', 154], ['status', 114], ['fonds-ecran', 121], ['evatosorus', 111], ['jobmail-assistant', 110],
  ['alfred', 116], ['expertise-gis', 75], ['discotheque', 35]];

/** L'échec réel de `ssh <machine> cadence salle --etat` le 11-12 (cadence n'est pas dans le PATH du shell distant). */
export const ERREUR_SSH = 'bash: line 1: cadence: command not found';

interface OptionsFixture {
  /** Le journal du moteur, transformé (une contre-épreuve retire une ligne ou un mot). */
  journal?: (texte: string) => string;
  /** Le journal de `cadence deliver` d'atlas-web existe (comme chez nous) ; false : aucun projet n'a livré. */
  livraisons?: boolean;
}

/** Le dossier de la salle : ses projets, ses états de run à leur heure, son journal du moteur, et la config de nos trois machines. */
function dossierFige(o: OptionsFixture = {}) {
  const parent = tempDir(), projets = PROJETS.map(([nom]) => join(parent, 'projets', nom));
  for (const d of projets) mkdirSync(d, { recursive: true });
  if (o.livraisons !== false) {
    mkdirSync(join(parent, 'projets', 'atlas-web', '.git', 'cadence'), { recursive: true });
    writeFileSync(join(parent, 'projets', 'atlas-web', '.git', 'cadence', 'deliveries.log'), '2026-12-10 1a2b3c4d\n');
  }
  mkdirSync(join(parent, '.cadence-run'), { recursive: true });
  for (const e of fige.etats) {
    const f = join(parent, '.cadence-run', e.fichier), quand = new Date(e.mtime);
    writeFileSync(f, JSON.stringify({ ...e.etat, repo: e.etat.repo.replace('/srv/projets', parent) }));
    utimesSync(f, quand, quand);
    // un run vivant à 09:11 : son verrou est tenu par un processus vivant (celui du test) ; un run mort n'a pas de porteur vivant
    if (e.vivant) {
      const v = f.replace(/\.json$/, '.verrou');
      writeFileSync(v, JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined, role: 'session' }));
      utimesSync(v, quand, quand);
    }
  }
  mkdirSync(join(parent, '.cadence'), { recursive: true });
  const journal = join(parent, '.cadence', 'moteur.log');
  copyFileSync(join(FIXTURE, 'moteur.log'), journal);
  if (o.journal) writeFileSync(journal, o.journal(readFileSync(journal, 'utf8')));
  // la config de nos machines, anonymisée : la source garde sa clé « machine » (R3 : elle ne doit plus colorer le fil)
  const config = lireSalle({ salle: {
    machines: [{ nom: 'portable', description: 'RTX 5090 · 32 cœurs', lire: 'local', creneaux: 3 },
      { nom: 'tour', description: 'prod · 24 cœurs', lire: 'ssh', hote: 'tour', dossier: '/srv/dev', creneaux: 2 },
      { nom: 'ci-runner', description: 'i9 · 32 Go', lire: 'ssh', hote: 'ci-runner', creneaux: 1 }],
    sources: [{ nom: 'moteur', fichier: journal, machine: 'portable' }],
  } }, join(parent, 'cadence.yaml'));
  return { parent, projets, config };
}

/**
 * La vue que rend `cadence salle` sur ce dossier : lancée à 09:00 (première lecture des machines distantes, en échec), relue à `a` (09:11:30 par
 * défaut). Le vrai serveur, sa vraie lecture des états et du journal ; seules l'horloge, la lecture ssh et le compte des commits sont donnés.
 */
export async function vueFigee(a: Date = MAINTENANT, o: OptionsFixture = {}): Promise<VueSalle> {
  const { parent, projets, config } = dossierFige(o);
  let t = DEMARRAGE;
  const commits = new Map(PROJETS);
  const s = serveurSalle({ config, dossiers: [parent], projets, env: { ...process.env, CLAUDE_CONFIG_DIR: join(parent, 'claude') }, maintenant: () => t,
    lireDistante: () => Promise.reject(new Error(ERREUR_SSH)), compterCommits: (d) => Promise.resolve(commits.get(basename(d)) ?? null) });
  try {
    await s.relireCommits();
    await s.relireDistantes();
    t = a;
    await s.relireDistantes(); // relue à `a`, toujours en échec : l'heure du premier échec reste 09:00
    return s.relire();
  } finally {
    await s.fermer();
  }
}
