// L'état et le journal du moteur de lots (L1081), sous CADENCE_HOME/moteur/ : ce qu'un passage laisse au suivant, pour que le moteur
// reprenne seul après un redémarrage (lots lancés, refus, trous ouverts) et que la mesure se lise (trous et lots lancés par jour).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { holderAlive } from '../porte/lock.js';

/** Un lot lancé par le moteur ; `fini` : il n'est plus en cours sur sa machine (vu au passage de cette heure). */
export interface Lance {
  projet: string;
  lot: string;
  machine: string;
  a: string;
  fini?: string;
}

/** Un trou ouvert sur une machine : place libre sans raison valable, depuis quand, pourquoi, signalé ou non. */
export interface Trou {
  depuis: string;
  cause: string;
  signale?: boolean;
}

export interface EtatMoteur {
  lances: Lance[];
  /** `projet:lot` → lancements refusés ; à 2, le lot est sauté. */
  refus: Record<string, number>;
  /** machine → trou ouvert. */
  trous: Record<string, Trou>;
  /** Les questions déjà signalées (`projet:lot`), pour ne les dire qu'une fois. */
  questions: string[];
}

/** Une ligne du journal (JSONL) ; `type` dit ce qui s'est passé, `minutes` la durée d'un trou refermé. */
interface Evenement {
  a: string;
  type: 'lance' | 'refus' | 'fini' | 'recupere' | 'trou' | 'signal' | 'question';
  machine?: string;
  projet?: string;
  lot?: string;
  cause?: string;
  minutes?: number;
}

const dossierMoteur = (home: string): string => join(home, 'moteur');
const fichierEtat = (home: string): string => join(dossierMoteur(home), 'etat.json');
const fichierJournal = (home: string): string => join(dossierMoteur(home), 'journal.jsonl');

export const cleLot = (projet: string, lot: string): string => `${projet}:${lot}`;

/** L'état laissé par le dernier passage ; absent ou illisible : un état vide (le journal garde l'histoire). */
export function lireEtat(home: string): EtatMoteur {
  const vide: EtatMoteur = { lances: [], refus: {}, trous: {}, questions: [] };
  try {
    const e = JSON.parse(readFileSync(fichierEtat(home), 'utf8')) as Partial<EtatMoteur>;
    return { lances: e.lances ?? [], refus: e.refus ?? {}, trous: e.trous ?? {}, questions: e.questions ?? [] };
  } catch {
    return vide;
  }
}

/** Écrit l'état d'un coup (fichier temporaire puis renommage) : un passage coupé laisse l'état d'avant, jamais un demi-fichier. */
export function ecrireEtat(home: string, e: EtatMoteur): void {
  mkdirSync(dossierMoteur(home), { recursive: true });
  const tmp = `${fichierEtat(home)}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(e, null, 2)}\n`);
  renameSync(tmp, fichierEtat(home));
}

export function journaliser(home: string, ev: Evenement): void {
  mkdirSync(dossierMoteur(home), { recursive: true });
  appendFileSync(fichierJournal(home), `${JSON.stringify(ev)}\n`);
}

export function lireJournal(home: string): Evenement[] {
  if (!existsSync(fichierJournal(home))) return [];
  return readFileSync(fichierJournal(home), 'utf8').split('\n').flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l) as Evenement] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Prend le verrou du passage : deux passages en même temps (minuteur et lead) lanceraient deux fois le même lot. Rend la fonction qui le
 * rend, ou null quand un processus vivant le tient ; le verrou d'un processus mort est repris.
 */
export function prendreVerrou(home: string): (() => void) | null {
  mkdirSync(dossierMoteur(home), { recursive: true });
  const file = join(dossierMoteur(home), 'passage.verrou');
  for (let essai = 0; essai < 2; essai++) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => rmSync(file, { force: true });
    } catch {
      const pid = Number(readFileSync(file, 'utf8'));
      if (Number.isInteger(pid) && pid > 0 && holderAlive(pid)) return null;
      rmSync(file, { force: true });
    }
  }
  return null;
}

/** Jour local `AAAA-MM-JJ` d'une date ISO. */
export const jourLocal = (iso: string): string => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** La mesure d'un jour : trous (refermés ou encore ouverts, comptés au jour où ils ont commencé), leurs minutes, lots lancés. */
interface Bilan {
  jour: string;
  trous: number;
  minutes: number;
  lances: number;
  refus: number;
  /** Les trous du jour avec leur cause et leurs minutes, encore ouverts compris. */
  detail: { machine: string; depuis: string; minutes: number; cause: string; ouvert: boolean }[];
}

/** Le bilan de `jour` (heure locale) d'après le journal et les trous encore ouverts de l'état. */
export function bilan(home: string, jour: string, now: Date): Bilan {
  const evs = lireJournal(home);
  const fermes = evs.filter((e) => e.type === 'trou' && e.cause !== undefined && jourLocal(e.a) === jour);
  const detail: Bilan['detail'] = fermes.map((e) => ({ machine: e.machine ?? '?', depuis: e.a, minutes: e.minutes ?? 0, cause: e.cause!, ouvert: false }));
  for (const [machine, t] of Object.entries(lireEtat(home).trous)) {
    if (jourLocal(t.depuis) === jour) detail.push({ machine, depuis: t.depuis, minutes: minutesEntre(t.depuis, now), cause: t.cause, ouvert: true });
  }
  return {
    jour,
    trous: detail.length,
    minutes: detail.reduce((s, d) => s + d.minutes, 0),
    lances: evs.filter((e) => e.type === 'lance' && jourLocal(e.a) === jour).length,
    refus: evs.filter((e) => e.type === 'refus' && jourLocal(e.a) === jour).length,
    detail,
  };
}

/** Minutes entières écoulées de `depuis` (ISO) à `now`. */
export const minutesEntre = (depuis: string, now: Date): number => Math.max(0, Math.round((now.getTime() - Date.parse(depuis)) / 60_000));


