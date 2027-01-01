// L1126 : `cadence salle [--port n]` ouvre la salle des machines sur 127.0.0.1 ; `cadence salle --etat` imprime les runs de cette machine
// (ce qu'une autre salle lit par ssh, fichier ou commande). Méthode et configuration : docs/salle.md.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { gitRoot } from '../git.js';
import type { Io } from '../cli/context.js';
import { trouverSalle, type ConfigSalle } from './salle-config.js';
import { lignesBrutes } from './salle-evenements.js';
import { tracesDuJour } from './salle-jour.js';
import { lireLocale } from './salle-local.js';
import { fichierOuvertures, rapportOuvertures } from './salle-ouvertures.js';
import { dossierDesProjets, projetsDuDossier } from './salle-projets.js';
import { lecteurDesPlaces, placesDesReleves, placesDuMoteur } from './salle-places.js';
import { serveurSalle } from './salle-serveur.js';
import { lireSources } from './salle-sources.js';
import type { EtatMachine } from './salle-types.js';

const USAGE = 'usage : cadence salle [--port <n>] | cadence salle --etat | cadence salle --ouvertures';

/**
 * Les runs de cette machine (la vérité de la salle qui la lit : ce que lit `cadence run --liste`), ses runs passés (P6) et les lignes de ses sources des dernières
 * 24 h, toutes (pas 200 au plus : la salle qui les lit en tire son fil et ses compteurs du jour, rien d'autre — L1126/t8).
 * L1347 (L1158) : aucun des dossiers lus n'a d'états de run — la salle lit cette machine au mauvais endroit, ou rien n'y a jamais tourné. Lève : elle
 * affichait « aucun run » d'une machine dont les runs tournaient ailleurs.
 */
export function etatDeCetteMachine(config: ConfigSalle, dossiers: string[], env: NodeJS.ProcessEnv, maintenant: Date): EtatMachine {
  if (dossiers.length && !dossiers.some((d) => existsSync(join(d, '.cadence-run')))) {
    throw new Error(`aucun dossier d'états (.cadence-run) dans ${dossiers.join(' ni ')} : aucun run n'y a été lancé, ou la machine est lue dans un autre dossier`);
  }
  const { runs, passes } = lireLocale({ dossiers, machine: 'locale', maintenant, bloqueApresMin: config.bloqueApresMin, env });
  const lignes = lireSources(config.sources, maintenant);
  return { lu: maintenant.toISOString(), runs, evenements: lignesBrutes(lignes),
    sources: [...new Set(config.sources.map((s) => s.nom ?? 'moteur'))], passes };
}

/** Attend Ctrl-C (ou SIGTERM), puis ferme le serveur. */
const attendreArret = (fermer: () => Promise<void>): Promise<number> => new Promise((ok) => {
  const stop = () => { process.off('SIGINT', stop); process.off('SIGTERM', stop); void fermer().then(() => ok(0)); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
});

/** Les options de `cadence salle` ; un code de sortie quand la commande s'arrête là (erreur d'options, --help, --ouvertures). */
function optionsSalle(args: string[], io: Io): { port?: string; etat?: boolean } | number {
  let v: { port?: string; etat?: boolean; ouvertures?: boolean; help?: boolean };
  try {
    v = parseArgs({ args, options: { port: { type: 'string' }, etat: { type: 'boolean' }, ouvertures: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } }).values;
  } catch (e) { io.err(`cadence salle : ${(e as Error).message}\n${USAGE}`); return 2; }
  if (v.help) { io.out(USAGE); return 0; }
  return v.ouvertures ? cmdOuvertures(v, io) : v;
}

/** L1186 : `--ouvertures`, le compte par jour des ouvertures de la page, lu dans le journal de cette machine ; seul sur sa ligne. */
function cmdOuvertures(v: { port?: string; etat?: boolean }, io: Io): number {
  if (v.etat || v.port !== undefined) { io.err(`cadence salle : --ouvertures se lance seul\n${USAGE}`); return 2; }
  try {
    for (const l of rapportOuvertures(fichierOuvertures(io.env))) io.out(l);
    return 0;
  } catch (e) { io.err(`cadence salle : ${(e as Error).message}`); return 1; }
}

export async function cmdSalle(args: string[], io: Io): Promise<number> {
  const v = optionsSalle(args, io);
  if (typeof v === 'number') return v;
  const racine = gitRoot(io.cwd) ?? io.cwd, dossierProjets = dossierDesProjets(racine), dossiers = [...new Set([dirname(racine), dossierProjets])];
  let config: ConfigSalle, erreur: string | undefined;
  try { config = trouverSalle([...new Set([dossierProjets, racine])]); } catch (e) {
    if (v.etat) { io.err((e as Error).message); return 2; }
    erreur = (e as Error).message; config = trouverSalle([]);
  }
  if (v.etat) {
    // L1126/t9 : des états illisibles ne rendent pas « runs: [] » à la salle qui lit cette machine — la commande échoue et dit pourquoi (une
    // ligne : c'est la dernière ligne d'erreur que la salle affiche, « non lue — … »)
    try { io.out(JSON.stringify(etatDeCetteMachine(config, dossiers, io.env, io.now()))); return 0; } catch (e) { io.err(`cadence salle : ${(e as Error).message}`); return 1; }
  }
  const port = v.port === undefined ? config.port : Number(v.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { io.err(`cadence salle : --port invalide : ${v.port}\n${USAGE}`); return 2; }
  // la liste des projets est relue pendant que la salle tourne (revue du 11-12 18 h 07, mineur 3)
  const lireProjets = () => projetsDuDossier(dossierProjets, racine, true); // à la relecture, un cadence.yaml mal formé garde la liste
  // L1186 : l'en-tête compte les lots du jour du dossier des projets ; chaque chargement de la page est noté dans le journal des ouvertures
  const s = serveurSalle({ config, dossiers, projets: projetsDuDossier(dossierProjets, racine), lireProjets, env: io.env, ...(erreur ? { erreur } : {}),
    // revue de L1297 : le moteur du dépôt d'où la salle est lancée passe avant celui du dossier des projets
    lirePlaces: lecteurDesPlaces(() => placesDuMoteur(racine, dossierProjets), () => placesDesReleves(racine, dossierProjets), io.err),
    dossierJour: dossierProjets, tracesDuJour,
    ouvertures: { fichier: fichierOuvertures(io.env), signaler: io.err } });
  let url: string;
  try { url = await s.ecouter(port); } catch (e) { io.err(`cadence salle : port ${port} indisponible (${(e as Error).message}) ; --port <n> pour un autre`); return 1; }
  const quoi = config.fichier ? `${config.machines.length} machine(s) de ${config.fichier}` : 'zéro config : la machine locale';
  io.out(`salle des machines : ${url} (${quoi}) ; Ctrl-C pour arrêter`);
  return attendreArret(s.fermer);
}
