// L1363 : `cadence inquisition faits | juger | guet | registre | expier` (docs/inquisition.md).
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { type ConfigInquisition, trouverInquisition } from '../inquisition/inquisition-config.js';
import { lireFaits } from '../inquisition/faits.js';
import { FENETRE_JOURS, guetter } from '../inquisition/guet.js';
import { envDuJuge, juger } from '../inquisition/juge.js';
import { expier, lireRegistre } from '../inquisition/registre.js';
import { rendreFaits, rendreSentence } from '../inquisition/texte.js';
import { readDepth } from '../lead/lead.js';
import { RafError } from '../plan/plan.js';
import { RUN_SESSION_VAR } from '../proc.js';
import { cadenceHome } from '../registre/registry.js';
import { realClaude } from '../session-claude/launch.js';
import type { EarlyCtx } from './context.js';

const USAGE = 'usage : cadence inquisition faits [dossier] [--since date] [--depth n] [--json] | juger [dossier] [--since date] [--depth n] | guet [dossier] [--depth n] | '
  + 'registre [dossier] [--json] | expier <I-n> [dossier]';

function profondeur(c: EarlyCtx, dossier: string): number {
  if (c.values.depth === undefined) return readDepth(dossier);
  const n = Number(c.values.depth);
  if (!Number.isInteger(n) || n < 1) throw new RafError(`--depth invalide : ${c.values.depth} (un entier ≥ 1)`);
  return n;
}

/** Une date ISO : le jour, puis au besoin l'heure et son fuseau ; `Date.parse` seul lit aussi « 1 » ou « Nov 23 2026 ». */
const JOUR_ISO = /^\d{4}-\d{2}-\d{2}$/, HEURE_ISO = /^\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const estIso = (d: string): boolean => { const [jour = '', heure] = d.split('T'); return JOUR_ISO.test(jour) && (heure === undefined || HEURE_ISO.test(heure)) && !Number.isNaN(Date.parse(d)); };

function depuis(c: EarlyCtx): Date {
  const { since } = c.values;
  if (since === undefined) return new Date(c.io.now().getTime() - FENETRE_JOURS * 86_400_000);
  if (!estIso(since)) throw new RafError(`--since invalide : ${since} (une date ISO, ex. 2026-10-10 ou 2026-10-10T18:31Z)`);
  return new Date(since);
}

const SANS_CLE = 'pas de clé inquisition: dans cadence.yaml, ici ni au-dessus (ou elle vaut off)';

function exiger(dossier: string): ConfigInquisition {
  const config = trouverInquisition(dossier);
  if (!config) throw new RafError(`${SANS_CLE} : ajouter « inquisition: on » au cadence.yaml du dossier à juger`);
  return config;
}

const lire = (c: EarlyCtx, dossier: string) => lireFaits(dossier, { env: c.io.env, now: c.io.now(), depuis: depuis(c), depth: profondeur(c, dossier) });
const contexte = (c: EarlyCtx) => ({ home: cadenceHome(c.io.env), env: c.io.env, claude: realClaude(c.io.env.CADENCE_CLAUDE_BIN || 'claude', envDuJuge(c.io.env)), now: c.io.now, dire: c.io.out });

function faits(c: EarlyCtx, dossier: string): number {
  const f = lire(c, dossier);
  if (c.values.json) c.io.out(JSON.stringify(f, null, 2));
  else rendreFaits(f).forEach((l) => c.io.out(l));
  return 0;
}

async function controler(c: EarlyCtx, config: ConfigInquisition, id?: string): Promise<number> {
  const lignes = await expier(config, { home: cadenceHome(c.io.env), env: c.io.env, now: c.io.now(), ...(id ? { id } : {}) });
  lignes.forEach((l) => c.io.out(l));
  return 0;
}

async function jugerCommande(c: EarlyCtx, dossier: string): Promise<number> {
  const config = exiger(dossier);
  // les contrôles d'abord : le juge purge ou rouvre ce qui vient d'être expié
  await controler(c, config);
  const f = lire(c, config.racine);
  f.erreurs.forEach((e) => c.io.out(`non lu : ${e}`));
  return await juger(config, f, { ...contexte(c), origine: 'main', declencheurs: [] }) ? 0 : 1;
}

async function guet(c: EarlyCtx, dossier: string): Promise<number> {
  const config = trouverInquisition(dossier);
  if (!config) { c.io.out(`guet : ${SANS_CLE}, rien à guetter`); return 0; }
  return await guetter(config, { ...contexte(c), depth: profondeur(c, config.racine) }) ? 0 : 1;
}

function registre(c: EarlyCtx, dossier: string): number {
  const config = exiger(dossier), r = lireRegistre(config);
  if (c.values.json) c.io.out(JSON.stringify(r, null, 2));
  else if (r.sentences.length) r.sentences.flatMap(rendreSentence).forEach((l) => c.io.out(l));
  else c.io.out(`registre vide : ${config.registre}`);
  return 0;
}

interface Sous { options: readonly string[]; jouer: (c: EarlyCtx, dossier: string) => number | Promise<number>; /** Seulement lue : permise dans une session de run. */ lecture?: true }
const SOUS: Readonly<Record<string, Sous>> = {
  faits: { options: ['since', 'depth', 'json'], jouer: faits, lecture: true },
  juger: { options: ['since', 'depth'], jouer: jugerCommande },
  guet: { options: ['depth'], jouer: guet },
  registre: { options: ['json'], jouer: registre, lecture: true },
  expier: { options: [], jouer: (c, dossier) => controler(c, exiger(dossier), c.rest[1]) },
};

/** `cadence inquisition …` ; code 0, 1 quand le juge n'a rien rendu, 2 pour un appel mal formé ou une clé absente ou mal formée. */
export function cmdInquisition(c: EarlyCtx): number | Promise<number> {
  const [quoi = ''] = c.rest, sous = Object.hasOwn(SOUS, quoi) ? SOUS[quoi]! : null, dossierEn = quoi === 'expier' ? 2 : 1;
  if (!sous || c.rest.length > dossierEn + 1 || c.rest.length < dossierEn) throw new RafError(USAGE);
  const autre = Object.keys(c.values).find((k) => !sous.options.includes(k));
  if (autre) throw new RafError(`inquisition ${quoi} ne prend pas --${autre} ; ${USAGE}`);
  const run = c.io.env[RUN_SESSION_VAR];
  if (run && !sous.lecture) throw new RafError(`inquisition ${quoi} refusé dans une session de run (${run}) : le juge se lance hors de toute session de run`);
  const dossier = resolve(c.io.cwd, c.rest[dossierEn] ?? '.');
  if (!existsSync(dossier) || !statSync(dossier).isDirectory()) throw new RafError(`${dossier} : dossier introuvable ; ${USAGE}`);
  return sous.jouer(c, dossier);
}
