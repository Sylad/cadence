// L922/t10 (L16) : les failles connues des dépendances. Chaque semaine (`securite.jours`, 7 par défaut), `lead tour` joue l'audit de chaque projet,
// toutes dépendances et production seule, retient le relevé dans le foyer de cadence et dit en ⚠ ce qui reste critique ou haut. La commande vient de
// la clé `securite:` du cadence.yaml du projet, sinon du gestionnaire de paquets (package-lock.json : npm, pnpm-lock.yaml : pnpm) ; `securite: off` l'éteint.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isObject, readYamlKey } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';
import { cadenceHome } from '../registre/registry.js';

const JOUR_MS = 86_400_000;
/** Le relevé de tous les projets, dans le foyer de cadence (jamais dans un dépôt : il ne se commite pas). */
const FICHIER = 'securite.json';

interface ConfigSecurite { off?: true; commande?: string; production?: string; jours?: number }

/** Clé `securite:` d'un cadence.yaml : `off`, ou { commande, production, jours } ; absente = défaut du gestionnaire de paquets, chaque semaine. */
export function readSecurite(file: string): ConfigSecurite {
  const s = readYamlKey(file, 'securite');
  if (s == null) return {};
  if (s === 'off' || s === false) return { off: true };
  if (!isObject(s)) throw new RafError(`${file} : securite doit être « off » ou un objet { commande, production, jours }`);
  const out: ConfigSecurite = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'commande' || k === 'production') {
      if (typeof v !== 'string' || !v.trim()) throw new RafError(`${file} : securite.${k} : commande non vide attendue`);
      out[k] = v.trim();
    } else if (k === 'jours') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new RafError(`${file} : securite.jours : nombre entier de jours (≥ 1) attendu`);
      out.jours = v;
    } else throw new RafError(`${file} : securite.${k} inconnu (attendu : commande, production, jours)`);
  }
  return out;
}

/** Les commandes d'audit d'un projet (toutes, production seule), ou null : aucune clé et aucun gestionnaire de paquets reconnu. */
export function commandesAudit(root: string, c: ConfigSecurite): { toutes: string; production?: string } | null {
  if (c.commande) return { toutes: c.commande, ...(c.production ? { production: c.production } : {}) };
  if (existsSync(join(root, 'package-lock.json'))) return { toutes: 'npm audit --json', production: 'npm audit --json --omit=dev' };
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return { toutes: 'pnpm audit --json', production: 'pnpm audit --json --prod' };
  return null;
}

interface Compte { critique: number; haute: number }
interface Releve { date: string; commande: string; toutes?: Compte; production?: Compte; erreur?: string; critiqueProdDepuis?: string }

/** Les comptes critique et haute d'une sortie JSON d'audit (`metadata.vulnerabilities` de npm et pnpm), ou null. */
export function lireAudit(sortie: string): Compte | null {
  try {
    const v = (JSON.parse(sortie) as { metadata?: { vulnerabilities?: Record<string, unknown> } }).metadata?.vulnerabilities;
    if (!v || typeof v.critical !== 'number' || typeof v.high !== 'number') return null;
    return { critique: v.critical, haute: v.high };
  } catch {
    return null;
  }
}

/** Joue une commande d'audit dans `root` (sh, 2 min au plus) et rend sa sortie standard ; un audit sort en 1 quand il trouve une faille. */
export type Lanceur = (commande: string, root: string) => { sortie: string; erreur?: string };
const lanceurSysteme: Lanceur = (commande, root) => {
  const r = spawnSync('sh', ['-c', commande], { cwd: root, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  return { sortie: r.stdout ?? '', ...(r.error ? { erreur: r.error.message } : {}) };
};

/** Le relevé d'un projet par ses commandes ; `avant` garde la date où une faille critique de production est apparue. */
function releverProjet(root: string, cmds: { toutes: string; production?: string }, now: Date, avant: Releve | undefined, lancer: Lanceur): Releve {
  const t = lancer(cmds.toutes, root);
  const toutes = lireAudit(t.sortie);
  if (!toutes) return { date: now.toISOString(), commande: cmds.toutes, erreur: t.erreur ?? 'sortie non lue (JSON metadata.vulnerabilities attendu)' };
  const production = cmds.production ? lireAudit(lancer(cmds.production, root).sortie) ?? undefined : undefined;
  const critiqueProd = (production ?? toutes).critique > 0;
  const depuis = critiqueProd ? avant?.critiqueProdDepuis ?? now.toISOString() : undefined;
  return { date: now.toISOString(), commande: cmds.toutes, toutes, ...(production ? { production } : {}), ...(depuis ? { critiqueProdDepuis: depuis } : {}) };
}

function lireReleves(home: string): Record<string, Releve> {
  try {
    return JSON.parse(readFileSync(join(home, FICHIER), 'utf8')) as Record<string, Releve>;
  } catch {
    return {};
  }
}

const jjmm = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}`;

/** La ligne ⚠ d'un relevé, ou null quand il ne reste ni critique ni haute. */
function ligne(root: string, r: Releve, now: Date): string | null {
  if (r.erreur) return `⚠ failles : ${basename(root)} · relevé impossible (${r.commande} : ${r.erreur})`;
  const t = r.toutes!;
  if (t.critique + t.haute === 0) return null;
  const prod = r.production ? ` (production : ${r.production.critique} critique, ${r.production.haute} haute)` : '';
  const jours = r.critiqueProdDepuis ? Math.floor((now.getTime() - Date.parse(r.critiqueProdDepuis)) / JOUR_MS) : 0;
  const vieille = r.critiqueProdDepuis ? ` · critique en production depuis le ${jjmm(r.critiqueProdDepuis)}${jours >= 7 ? ` (${jours} j, au-delà de 7 j)` : ''}` : '';
  return `⚠ failles : ${basename(root)} · ${t.critique} critique, ${t.haute} haute${prod}${vieille} · relevé du ${jjmm(r.date)} (${r.commande})`;
}

/** Les commandes et la période d'audit d'un projet, null sans audit (off, aucun gestionnaire), ou la ligne d'erreur d'une clé refusée. */
function projetSecurite(root: string): { cmds: { toutes: string; production?: string }; jours: number } | string | null {
  try {
    const c = readSecurite(join(root, 'cadence.yaml'));
    const cmds = c.off ? null : commandesAudit(root, c);
    return cmds ? { cmds, jours: c.jours ?? 7 } : null;
  } catch (e) {
    return `cadence.yaml · ✗ erreur : ${(e as Error).message.replace(/^.*cadence\.yaml : /, '')}`;
  }
}

/** Vrai quand le relevé manque, date de plus de `jours`, ou vient d'une autre commande. */
const aRelever = (avant: Releve | undefined, p: { cmds: { toutes: string }; jours: number }, now: Date): boolean =>
  !avant || avant.commande !== p.cmds.toutes || now.getTime() - Date.parse(avant.date) >= p.jours * JOUR_MS;

/**
 * Les lignes ⚠ des failles des projets `roots` : chaque relevé de plus de `securite.jours` est rejoué (CADENCE_SECURITE=off : jamais, la suite de
 * tests ne joue pas d'audit réseau), puis retenu dans le foyer de cadence. Une clé `securite:` refusée donne sa ligne d'erreur.
 */
export function tourSecuriteLines(roots: string[], env: NodeJS.ProcessEnv, now: Date, lancer: Lanceur = lanceurSysteme): string[] {
  const home = cadenceHome(env);
  const releves = lireReleves(home);
  const lignes: string[] = [];
  let change = false;
  for (const root of roots) {
    const p = projetSecurite(root);
    if (typeof p === 'string') lignes.push(p);
    if (!p || typeof p === 'string') continue;
    const avant = releves[root];
    if (env.CADENCE_SECURITE !== 'off' && aRelever(avant, p, now)) {
      releves[root] = releverProjet(root, p.cmds, now, avant, lancer);
      change = true;
    }
    const l = releves[root] ? ligne(root, releves[root], now) : null;
    if (l) lignes.push(l);
  }
  if (change) {
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, `${FICHIER}.tmp`), JSON.stringify(releves, null, 1));
    renameSync(join(home, `${FICHIER}.tmp`), join(home, FICHIER));
  }
  return lignes;
}
