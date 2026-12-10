import { isObject, readYamlKey } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';

interface SessionConfig {
  /** Commande sh, à la racine du dépôt, dont la sortie complète « cadence session start ». */
  start?: string;
  /** Idem pour « cadence session close ». */
  close?: string;
  /** Motifs (chemin ou `*` dans un nom ; `~` et chemins relatifs à la racine admis) des fichiers de travail à proposer au nettoyage de clôture. */
  clean?: string[];
  /** Âge, en jours, au-delà duquel un élément de `clean` est jugé périmé (7 par défaut). */
  cleanDays?: number;
  /** L922/t8 : `session.memoire.tasser: on` tasse l'index MEMORY.md à chaque reprise et chaque clôture, sans geste. */
  memoire?: { tasser: boolean };
}

/**
 * Clé `session:` de cadence.yaml : les faits propres au projet (son script de reprise, de clôture),
 * joués par cadence au lieu d'être remplacés.
 */
export function readSessionConfig(file: string): SessionConfig {
  const s = readYamlKey(file, 'session');
  if (s == null) return {};
  if (!isObject(s)) throw new RafError(`${file} : session doit être un objet { start, close, clean, cleanDays, memoire }`);
  const config: SessionConfig = {};
  for (const [k, v] of Object.entries(s)) {
    const lire = Object.hasOwn(LECTEURS, k) ? LECTEURS[k] : undefined;
    if (!lire) throw new RafError(`${file} : session.${k} inconnu (attendu : start, close, clean, cleanDays, memoire)`);
    Object.assign(config, { [k]: lire(file, v, k) });
  }
  return config;
}

/** Le lecteur de chaque clé de `session:` : la valeur validée, ou une RafError. */
const LECTEURS: Record<string, (file: string, v: unknown, k: string) => unknown> = {
  clean: (file, v) => {
    if (!Array.isArray(v) || v.some((p) => typeof p !== 'string' || !p.trim())) throw new RafError(`${file} : session.clean : liste de motifs non vides attendue`);
    return v.map((p: string) => p.trim());
  },
  cleanDays: (file, v) => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new RafError(`${file} : session.cleanDays : nombre entier de jours (≥ 1) attendu`);
    return v;
  },
  start: (file, v, k) => commande(file, v, k),
  close: (file, v, k) => commande(file, v, k),
  memoire: (file, v) => readMemoire(file, v),
};

function commande(file: string, v: unknown, k: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new RafError(`${file} : session.${k} : commande non vide attendue`);
  return v.trim();
}

/** `session.memoire` : { tasser: on|off }. */
function readMemoire(file: string, v: unknown): { tasser: boolean } {
  if (!isObject(v)) throw new RafError(`${file} : session.memoire doit être un objet { tasser }`);
  for (const k of Object.keys(v)) if (k !== 'tasser') throw new RafError(`${file} : session.memoire.${k} inconnu (attendu : tasser)`);
  const t = v.tasser;
  if (t === 'on' || t === true) return { tasser: true };
  if (t === 'off' || t === false || t == null) return { tasser: false };
  throw new RafError(`${file} : session.memoire.tasser doit être « on » ou « off », pas ${JSON.stringify(t)}`);
}
