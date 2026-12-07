// `cadence moteur passe|bilan|oublier` (L1081) : le moteur de lots, joué par un minuteur depuis le dossier parent des projets.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDay } from '../dates.js';
import { RafError } from '../plan/plan.js';
import { RUN_SESSION_VAR } from '../proc.js';
import { cadenceHome } from '../registre/registry.js';
import { oublier, passage } from '../lead/moteur.js';
import { bilan, jourLocal } from '../lead/moteur-etat.js';
import type { EarlyCtx } from './context.js';

const USAGE = 'usage : cadence moteur passe [dossier] [--depth n] | moteur bilan [--jour AAAA-MM-JJ] [--json] | moteur oublier <projet:lot>';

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
  for (const l of passage(parent, today, { env: io.env, now, home, depth })) io.out(l);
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
  for (const d of b.detail) io.out(`  trou ${d.machine} depuis ${d.depuis.slice(11, 16)} UTC, ${d.minutes} min${d.ouvert ? ' (ouvert)' : ''} : ${d.cause}`);
  return 0;
}

/** `cadence moteur …` ; code 0, 2 pour un appel mal formé ou une clé moteur: absente ou mal formée. */
export function cmdMoteur(c: EarlyCtx): number {
  const { rest, io } = c;
  if (io.env[RUN_SESSION_VAR]) throw new RafError(`moteur refusé dans une session de run (${io.env[RUN_SESSION_VAR]}) : c'est le travail du lead`);
  const home = cadenceHome(io.env);
  if (rest[0] === 'passe') return passe(c, home);
  if (rest[0] === 'bilan') return bilanJour(c, home);
  if (rest[0] !== 'oublier' || rest.length !== 2 || !rest[1]!.includes(':')) throw new RafError(USAGE);
  io.out(oublier(home, rest[1]!) ? `${rest[1]} oublié : le moteur peut le tirer de nouveau` : `${rest[1]} : rien à oublier`);
  return 0;
}
