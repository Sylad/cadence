// `cadence moteur passe|bilan|oublier|lu` (L1081) : le moteur de lots, joué par un minuteur depuis le dossier parent des projets.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDay } from '../dates.js';
import { RafError } from '../plan/plan.js';
import { RUN_SESSION_VAR } from '../proc.js';
import { cadenceHome } from '../registre/registry.js';
import { passage } from '../lead/moteur.js';
import { marquerLus, oublier } from '../lead/moteur-gestes.js';
import { bilan, jourLocal } from '../lead/moteur-etat.js';
import { revoir } from '../lead/moteur-revues.js';
import { tourDeReprise } from '../lead/moteur-quota.js';
import type { EarlyCtx } from './context.js';

const USAGE = 'usage : cadence moteur passe [dossier] [--depth n] | moteur bilan [--jour AAAA-MM-JJ] [--json] | moteur oublier <projet:lot> | moteur lu <projet:lot|tout> | moteur revoir <dépôt> <lot> <branche> <sha> <fichier> | moteur reprise <run> [--json]';

/** `moteur passe [dossier] [--depth n]` : un passage depuis le dossier parent. */
function passe(c: EarlyCtx, home: string): number {
  const { rest, values, io, today } = c;
  if (rest.length > 2) throw new RafError(USAGE);
  const depth = values.depth === undefined ? undefined : Number(values.depth);
  if (depth !== undefined && !(Number.isInteger(depth) && depth >= 1)) throw new RafError(`--depth invalide : ${values.depth} (un entier ≥ 1)`);
  const parent = resolve(io.cwd, rest[1] ?? '.');
  if (!existsSync(parent)) throw new RafError(`moteur : dossier introuvable : ${parent}`);
  const now = io.now();
  io.out(`passage du moteur à ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  for (const l of passage(parent, today, { env: io.env, now, horloge: io.now, home, depth })) io.out(l);
  return 0;
}

/** `moteur bilan [--jour AAAA-MM-JJ] [--json]` : la mesure du jour (aujourd'hui par défaut, RAF_TODAY compris). */
function bilanJour(c: EarlyCtx, home: string): number {
  const { rest, values, io, today } = c;
  if (rest.length > 1) throw new RafError(USAGE);
  const jour = (values.jour as string | undefined) ?? (io.env.RAF_TODAY ? today : jourLocal(io.now().toISOString()));
  if (!isDay(jour)) throw new RafError(`--jour invalide : ${jour} (AAAA-MM-JJ)`);
  const b = bilan(home, jour, io.now());
  if (values.json) {
    io.out(JSON.stringify(b, null, 2));
    return 0;
  }
  io.out(`${b.jour} · trous sans raison valable : ${b.trous} (${b.minutes} min, cible 0) · lots lancés : ${b.lances} · lancements refusés : ${b.refus}`);
  for (const d of b.detail) {
    io.out(`  trou ${d.machine} depuis ${d.depuis.slice(11, 16)} UTC, ${d.minutes} min${d.ouvert ? ' (ouvert)' : ''} : ${d.cause}`);
    if (d.sautes.length && !d.cause.includes('projets sautés')) io.out(`    projets sautés : ${d.sautes.map((x) => `${x.projet} (${x.cause})`).join(' ; ')}`);
  }
  return 0;
}

/** `moteur lu <projet:lot|tout>` : les FINI du lot, ou tous, sont lus ; `lead tour` ne les montre plus. */
function lu(c: EarlyCtx, home: string): number {
  const { rest, io } = c;
  const cible = rest[1];
  if (rest.length !== 2 || !cible || (cible !== 'tout' && !cible.includes(':'))) throw new RafError(USAGE);
  const { cle, lus: n } = marquerLus(home, cible, io.now(), { cwd: io.cwd, env: io.env });
  const s = n > 1 ? 's' : '';
  io.out(n ? `${n} FINI marqué${s} lu${s}${cle === cible ? '' : ` (${cle})`}` : `${cle} : aucun FINI non lu`);
  return 0;
}

/**
 * `moteur reprise <run>` (L1250), joué par un run qui attendait le quota, depuis son dépôt, avant de reprendre sa session : code 0, son
 * tour est venu ; code 1, il attend (places prises, machine au-dessus des seuils de `lancement:`, passage en cours) ; la ligne dit pourquoi.
 * `--json` : `{ "accord": true|false, "raison": "…" }`, ce que lit le run (scripts/tour-reprise.mjs).
 */
function reprise(c: EarlyCtx, home: string): number {
  const { rest, io } = c;
  if (rest.length !== 2 || !rest[1]) throw new RafError(USAGE);
  const t = tourDeReprise(io.cwd, rest[1], { env: io.env, now: io.now(), home });
  if (c.values.json) io.out(JSON.stringify(t));
  else io.out(`reprise de ${rest[1]} : ${t.accord ? 'tour venu' : 'en attente'} (${t.raison})`);
  return t.accord ? 0 : 1;
}

/** `cadence moteur …` ; code 0, 2 pour un appel mal formé ou une clé moteur: absente ou mal formée. */
export function cmdMoteur(c: EarlyCtx): number | Promise<number> {
  const { rest, io } = c;
  // L1250 : demandé par le processus d'un run qui attendait le quota, avant de reprendre : avant le refus fait aux sessions de run
  if (rest[0] === 'reprise') return reprise(c, cadenceHome(io.env));
  if (io.env[RUN_SESSION_VAR]) throw new RafError(`moteur refusé dans une session de run (${io.env[RUN_SESSION_VAR]}) : c'est le travail du lead`);
  const home = cadenceHome(io.env);
  if (rest[0] === 'passe') return passe(c, home);
  if (rest[0] === 'bilan') return bilanJour(c, home);
  if (rest[0] === 'lu') return lu(c, home);
  // L1167/t2 : la revue jetable qu'un passage lance en processus détaché (moteur-revues.ts) ; jouable à la main pour rejouer une revue
  if (rest[0] === 'revoir' && rest.length === 6) {
    const [, depot, lot, branche, sha, fichier] = rest as [string, string, string, string, string, string];
    // une revue du lot en cours (verrou à côté du fichier) n'est pas relancée : refus, code 2
    const t = { depot: resolve(io.cwd, depot), lot, branche, sha, fichier: resolve(io.cwd, fichier) };
    return revoir(t, io.env, io.now()).then((v) => { io.out(`VERDICT: ${v}`); return 0; });
  }
  if (rest[0] !== 'oublier' || rest.length !== 2 || !rest[1]!.includes(':')) throw new RafError(USAGE);
  // L1303 : la clé entière est dite ; une clé inconnue ou ambiguë est refusée (code 2) avec les clés possibles
  io.out(`${oublier(home, rest[1]!, { cwd: io.cwd, env: io.env })} oublié : le moteur peut le tirer de nouveau`);
  return 0;
}
