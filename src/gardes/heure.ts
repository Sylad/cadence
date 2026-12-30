// L922/t3 (H3a, H3b) : l'heure, les échéances du soir et le moteur sous les yeux du lead. À chaque message de l'humain (UserPromptSubmit), et après
// 16 h sur PostToolUse au plus toutes les 15 min, le hook donne l'heure et le temps restant avant chaque échéance de `lead.arret` ; quand le dossier
// déclare `moteur:`, il ajoute les lignes du moteur que la session n'a pas encore vues et alerte quand aucun run ne vit. Rien sans `lead.arret` ni `moteur:`.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { toDay } from '../dates.js';
import { readYamlKey } from '../config/yaml-keys.js';
import { arretSlots, dansArret, readLeadArret, readLeadReprise, runMedianMinutes } from '../lead/arret.js';
import { findLeadDir } from '../lead/lead.js';
import { tourMoteurLignes } from '../lead/moteur.js';
import { cadenceHome, runsInscrits } from '../registre/registry.js';

/** L'heure à partir de laquelle l'heure se redit aussi après les outils (PostToolUse). */
const APRES_HEURE = 16;
/** L'écart minimal entre deux rappels sur PostToolUse. */
const ESPACE_MS = 15 * 60_000;

/** Ce que le hook retient d'une session : son dernier rappel, les lignes du moteur déjà montrées, la médiane d'un run du jour. */
interface EtatHeure { dernier?: number; moteurVus?: string[]; mediane?: { jour: string; minutes: number | null } }

/** Le fichier d'état d'une session, sous `<CADENCE_HOME>/heure/`. */
const fichierEtat = (dossier: string, session: string) => join(dossier, `cadence-heure-${session.replace(/[^\w-]/g, '_')}.json`);

function lireEtat(file: string): EtatHeure {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as EtatHeure;
  } catch {
    return {};
  }
}

/** La ligne de l'heure et des échéances (« il est 17:23 · 19:30 dans 2 h 07 min… »), la médiane d'un run lue une fois par jour ; null sans `lead.arret`. */
function ligneHeure(lead: string, now: Date, etat: EtatHeure): string | null {
  const jour = toDay(now);
  const median = (dir: string) => {
    if (etat.mediane?.jour !== jour) etat.mediane = { jour, minutes: runMedianMinutes(dir, jour) };
    return etat.mediane.minutes;
  };
  const { suffix } = arretSlots(lead, now, jour, median);
  return suffix ? `heure (cadence) :${suffix.replace(/^ ·/, '')}` : null;
}

/** Les lignes du moteur que la session n'a pas vues, puis l'alerte « aucun run » hors de la fenêtre d'arrêt ; rien sans `moteur:` au dossier du lead. */
function lignesMoteur(lead: string, now: Date, env: NodeJS.ProcessEnv, etat: EtatHeure): string[] {
  if (readYamlKey(join(lead, 'cadence.yaml'), 'moteur') == null) return [];
  const home = cadenceHome(env);
  const vues = new Set(etat.moteurVus ?? []);
  const nouvelles = tourMoteurLignes(home, now).filter((l) => !vues.has(l));
  etat.moteurVus = [...vues, ...nouvelles].slice(-200);
  let arret = false;
  try {
    const a = readLeadArret(lead);
    arret = !!a && dansArret(a, readLeadReprise(lead), now);
  } catch {
    // réglage refusé : lead tour le dit ; l'alerte reste
  }
  // L1250 : un run qui attend la remise à zéro du quota tient sa place, il n'est pas « aucun run »
  const { sessions, attentes } = runsInscrits(home);
  const aucun = !arret && sessions.length + attentes.length === 0 ? ['⚠ moteur : aucun run vivant (cadence run --liste, cadence moteur bilan)'] : [];
  return [...nouvelles, ...aucun];
}

/** Les états des sessions closes depuis plus d'une semaine : retirés, le dossier ne grossit pas d'une session à l'autre. */
function oublierVieux(dossier: string, now: number): void {
  for (const f of readdirSync(dossier)) {
    const p = join(dossier, f);
    if (f.startsWith('cadence-heure-') && now - statSync(p).mtimeMs > 7 * 86_400_000) rmSync(p, { force: true });
  }
}

interface Appel { event: string; cwd: string; session: string; now: Date; env: NodeJS.ProcessEnv; dossierEtat?: string }

/**
 * Le texte à donner au lead, ou null : sur UserPromptSubmit toujours (quand il y a quelque chose à dire), sur PostToolUse seulement après 16 h et
 * 15 min au moins après le rappel précédent de la même session.
 */
export function contexteHeure(a: Appel): string | null {
  const dossier = a.dossierEtat ?? join(cadenceHome(a.env), 'heure');
  const file = fichierEtat(dossier, a.session);
  const etat = lireEtat(file);
  if (a.event === 'PostToolUse' && (a.now.getHours() < APRES_HEURE || (etat.dernier !== undefined && a.now.getTime() - etat.dernier < ESPACE_MS))) return null;
  if (a.event !== 'PostToolUse' && a.event !== 'UserPromptSubmit') return null;
  const lead = findLeadDir(a.cwd);
  const heure = ligneHeure(lead, a.now, etat);
  const moteur = lignesMoteur(lead, a.now, a.env, etat);
  const lignes = [...(heure ? [heure] : []), ...moteur];
  if (!lignes.length) return null;
  etat.dernier = a.now.getTime();
  try {
    mkdirSync(dossier, { recursive: true });
    writeFileSync(file, JSON.stringify(etat));
    oublierVieux(dossier, a.now.getTime());
  } catch {
    // un état non écrit redit l'heure plus tôt : sans conséquence
  }
  return lignes.join('\n');
}
