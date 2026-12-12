// Revue L1094 (second avis, 12-12) : un run lancé à la main sur une machine de la clé `moteur:`, fini et encore à intégrer, disparaissait du tirage
// dès que la commande d'état de sa machine échouait (sonde SSH coupée) ; son lot, `todo` au plan, était reproposé. Le dernier relevé lu de
// chaque machine est gardé ici (`<CADENCE_HOME>/moteur/runs-vus.json`) ; une machine illisible garde les lots de son dernier relevé.
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { holderAlive } from '../porte/lock.js';
import { processStart } from '../proc.js';

/** Un run vu sur une machine : la clé `projet:lot`, ce qu'en dit le tirage, l'id du run s'il en a un. */
export interface RunVuGarde {
  cle: string;
  quoi: string;
  run?: string;
}

/** Le dernier relevé lu d'une machine : quand sa lecture a commencé (ISO), et les lots de ses runs. */
interface Releve {
  lu: string;
  runs: RunVuGarde[];
}

const fichier = (home: string): string => join(home, 'moteur', 'runs-vus.json');
const verrou = (home: string): string => join(home, 'moteur', 'runs-vus.verrou');

/** Les relevés gardés, machine → relevé ; absent ou illisible : aucun. */
export function lireRunsVus(home: string): Map<string, Releve> {
  try {
    const j = JSON.parse(readFileSync(fichier(home), 'utf8')) as Record<string, Releve>;
    return new Map(Object.entries(j).filter(([, r]) => typeof r?.lu === 'string' && Array.isArray(r.runs)));
  } catch {
    return new Map();
  }
}

/**
 * Garde les relevés `releves` (machine → relevé lu ce passage), sous verrou, chacun seulement s'il a commencé APRÈS celui qui est gardé : une lecture
 * lente qui finit après une plus récente ne l'écrase pas. Deux écrivains ne perdent pas la machine de l'autre (relu, fusionné, écrit d'un coup sous
 * le verrou). Verrou tenu par un processus vivant, ou écriture impossible : rien n'est écrit, le relevé gardé reste celui d'avant (rend false).
 */
export function garderRunsVus(home: string, releves: Map<string, Releve>): boolean {
  if (!releves.size) return true;
  const rendre = prendre(home);
  if (!rendre) return false;
  try {
    const garde = lireRunsVus(home);
    for (const [m, r] of releves) {
      const avant = garde.get(m);
      if (!avant || Date.parse(r.lu) > Date.parse(avant.lu)) garde.set(m, r);
    }
    const tmp = `${fichier(home)}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(Object.fromEntries(garde), null, 2)}\n`);
    renameSync(tmp, fichier(home));
    return true;
  } catch {
    return false;
  } finally {
    rendre();
  }
}

/**
 * Le verrou du fichier (pid et heure de démarrage, comme celui du passage du moteur) ; null quand un vivant le tient. Posé par lien d'un fichier déjà
 * écrit : un autre processus ne lit jamais un verrou vide (il le croirait mort et le retirerait). Un porteur mort est retiré, une seule reprise.
 */
function prendre(home: string): (() => void) | null {
  const file = verrou(home);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(join(home, 'moteur'), { recursive: true });
    writeFileSync(tmp, JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined }));
  } catch {
    return null;
  }
  try {
    for (let essai = 0; essai < 2; essai++) {
      try {
        linkSync(tmp, file);
        return () => rmSync(file, { force: true });
      } catch {
        if (porteurVivant(file)) return null;
        rmSync(file, { force: true });
      }
    }
    return null;
  } finally {
    rmSync(tmp, { force: true });
  }
}

function porteurVivant(file: string): boolean {
  try {
    const h = JSON.parse(readFileSync(file, 'utf8')) as { pid?: unknown; start?: unknown };
    return typeof h.pid === 'number' && Number.isInteger(h.pid) && h.pid > 0 && holderAlive(h.pid, typeof h.start === 'string' ? h.start : undefined);
  } catch {
    return false;
  }
}
