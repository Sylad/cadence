import { chargerBras, executeurClaude, modelesDesBras } from '../bench/bras.js';
import type { Executeur } from '../session/claude.js';
import { racineBanc } from '../bench/banc.js';
import { versionClaude } from '../bench/environnement.js';
import { empreinte } from '../bench/cli.js';
import { decisionCourt } from '../bench/bruit.js';
import type { DecisionParallele } from '../bench/parallele.js';
import type { Io } from '../io.js';
import type { preparer } from '../bench/preparer.js';
import { passageSequences, type MesureEtape, type ResultatSequence } from './passage.js';
import { passageSequencesEnParallele, repetitionEnfant, type EnfantsSequence } from './parallele.js';
import { join } from 'node:path';
import { conclureSequence, echecRepetition } from './verdict.js';
import { rejuger } from './rejuger.js';
import { signalerHooksNotification } from '../bench/notifications.js';

export const USAGE_SEQUENCE = 'usage : cadence2 bench sequence <id> [--candidat c] [--reference r] [--repetitions N] [--paralleles N] [--juge modèle] [--arret-au-rouge]';
export const USAGE_REJUGER = 'usage : cadence2 bench sequence --rejuger <rapport.json>… [--candidat c] [--reference r] [--md] [--preuves [--juge modèle]]';
const REFUS = /^(séquence refusée|un passage est déjà en cours|bras «)/;
const REPO = new URL('../../../', import.meta.url).pathname, LANCEUR = join(REPO, 'v2', 'bin', 'cadence2.js');

const option = (args: string[], nom: string): string | undefined => { const i = args.indexOf(`--${nom}`); return i >= 0 ? args[i + 1] : undefined; };

/** Avec `--arret-au-rouge`, le passage s'arrête après une répétition rouge (le run ne peut plus être vert) ; sinon il joue tout. */
const arretAuRouge = (args: string[], verts: boolean[]): (() => boolean) => (args.includes('--arret-au-rouge') ? () => verts.includes(false) : () => false);
/** La ligne « SAUTÉ — » des répétitions non jouées après un rouge, ou rien. */
function sautees(id: string, n: number, verts: boolean[]): string[] {
  const rouge = verts.indexOf(false) + 1, k = verts.length + 1;
  if (k > n || rouge === 0) return [];
  return [`SAUTÉ — séquence ${id} : ${k < n ? `répétitions ${k} à ${n}/${n} non jouées` : `répétition ${k}/${n} non jouée`}, la répétition ${rouge} est rouge : le run ne peut plus être vert`];
}

/** La ligne « SAUTÉ — » des répétitions arrêtées en parallèle (L902) après une répétition rouge, ou rien. */
function arretees(id: string, n: number, ks: number[], verts: { k: number; vert: boolean }[]): string[] {
  const rouge = verts.find((v) => !v.vert)?.k;
  if (!ks.length || rouge === undefined) return [];
  return [`SAUTÉ — séquence ${id} : ${ks.length > 1 ? `répétitions ${ks.join(', ')}/${n} arrêtées` : `répétition ${ks[0]}/${n} arrêtée`}, la répétition ${rouge} est rouge : le run ne peut plus être vert`];
}

/** Substitutions des tests : faux claude, « prêt à passer », jscpd ; `enfants` : lanceur des répétitions jouées en parallèle ; `decision` : celle du parallèle (L902). */
export type Dep = { version?: string; exec?: Executeur; prep?: typeof preparer; pret?: () => string | null; jscpd?: string[]; delaiMs?: number; empreinte?: string; horloge?: () => Date;
  enfants?: Omit<EnfantsSequence, 'paralleles'>; decision?: DecisionParallele };

/**
 * `cadence2 bench sequence` : N répétitions sous un seul run id ; 0 seulement si toutes sont vertes, 2 pour un refus ou un usage faux.
 * `--arret-au-rouge` (le banc complet le passe) ne joue plus les répétitions qui suivent une répétition rouge : le run ne peut plus être
 * vert (verdict.ts, seqOk : toutes ses répétitions vertes), et une ligne « SAUTÉ — » dit lesquelles et pourquoi.
 */
export async function sequence(args: string[], io: Io, dep: Dep = {}): Promise<number> {
  if (args[0] === '_repetition' && args[1]) return repetitionEnfant(args[1], io.out); // processus enfant d'une répétition jouée en parallèle (L902)
  return args.includes('--rejuger') ? rejugerCli(args, io, dep) : passer(args, io, dep);
}

/** `bench sequence --rejuger <rapport.json>…` rejuge des rapports écrits, sans rien rejouer ni écrire (rejuger.ts). Lecture stricte :
 * une option inconnue (dont la valeur passait pour un rapport) ou --candidat/--reference sans valeur donne l'usage ; code 2, comme sans fichier. */
function rejugerCli(args: string[], io: Io, dep: Dep): number {
  const fichiers: string[] = [], v: Record<string, string> = {}, usage = (pourquoi = '') => { io.err(USAGE_REJUGER + pourquoi); return 2; };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, suite = args[i + 1];
    if (['--candidat', '--reference', '--juge'].includes(a)) {
      if (suite === undefined || suite.startsWith('--')) return usage(` (${a} sans valeur)`);
      v[a] = suite; i++;
    } else if (a.startsWith('--') && !['--rejuger', '--md', '--preuves'].includes(a)) return usage(` (option inconnue : ${a})`);
    else if (!a.startsWith('--')) fichiers.push(a);
  }
  if (!fichiers.length) return usage();
  const preuves = preuvesDe(args, v['--juge'], dep);
  if (typeof preuves === 'string') return usage(preuves);
  return rejuger(fichiers, { ref: v['--reference'] ?? 'A', cand: v['--candidat'], md: args.includes('--md'), preuves }, racineBanc(io.env), io.out, io.err);
}

/** L882 : `--preuves [--juge modèle]` (opus par défaut) pour relire les preuves des sorties, ou la raison de l'usage (--juge seul). */
function preuvesDe(args: string[], juge: string | undefined, dep: Dep): { modele: string; exec: Executeur } | string | undefined {
  if (!args.includes('--preuves')) return juge ? ' (--juge ne sert qu\'avec --preuves)' : undefined;
  return { modele: juge ?? 'opus', exec: dep.exec ?? executeurClaude };
}

/** Un entier ≥ 1 d'option : 1 sans l'option, 0 s'il est invalide. */
const nombre = (args: string[], nom: string): number => { const v = option(args, nom); return v === undefined ? 1 : /^[1-9]\d*$/.test(v) ? Number(v) : 0; };

/** L902 : `--paralleles N` (N > 1) n'est permis que si le banc de bruit admet le parallèle ; le nombre de répétitions à la fois, ou null (refusé). */
function aLaFois(id: string, par: number, n: number, x: { racine: string; maintenant: Date; dep: Dep; io: Io }): number | null {
  const k = Math.min(par, n);
  if (k <= 1) return 1;
  const d = x.dep.decision ?? decisionCourt(x.racine, x.maintenant);
  if (!d.admis) { x.io.err(`sequence refusée : --paralleles ${par} (L902) : ${d.raison}`); return null; }
  x.io.out(`séquence ${id} : ${k} répétitions à la fois, chacune avec ses clones et ses ports (L902)`);
  return k;
}

type Conclure = { racine: string; id: string; ref: string; cand: string; n: number; emp: string; modele: string; alias: Record<string, string>; version: string; juge: string; io: Io };
/** Ce qui suit chaque répétition (rapport, historique, ligne VERT/ROUGE), et les verdicts dans l'ordre de fin (`verts`) et par répétition (`parK`). */
export function conclusions(c: Conclure) {
  const verts: boolean[] = [], parK: { k: number; vert: boolean }[] = [], { racine, id, ref, cand, n, emp, modele, io } = c;
  const finies: ResultatSequence[] = []; // L1093 : par numéro de répétition ; la dernière finie juge les sorties au cumul de toutes
  const noter = (k: number, vert: boolean) => { verts.push(vert); parK.push({ k, vert }); };
  const apres = (r: ResultatSequence, repetition: number) => {
    finies[repetition - 1] = r;
    const v = conclureSequence(racine, r, ref, cand, { maintenant: io.now(), empreinte: emp, modele_candidat: modele, repetition, repetitions: n, alias: c.alias, version: c.version,
      juge: c.juge, out: io.out, cumul: { rs: finies.filter(Boolean), n } });
    noter(repetition, v.vert);
    io.out(`${v.vert ? 'VERT' : 'ROUGE'} — séquence ${id}, répétition ${repetition}/${n}, run ${r.run} : ${racine}/rapports/${r.run}-${r.sequence}-r${repetition}.md`);
  };
  const echec = (message: string, repetition: number, run: string, etapes: Record<string, MesureEtape[]>) => {
    const ligne = { message, run, sequence: id, repetition, repetitions: n, maintenant: io.now(), empreinte: emp, candidat: cand, reference: ref, modele_candidat: modele, etapes };
    noter(repetition, echecRepetition(racine, ligne).vert);
    io.err(`ROUGE — séquence ${id}, répétition ${repetition}/${n} non terminée : ${message}`);
  };
  return { verts, parK, apres, echec };
}

/** Usage faux, même bras, empreinte inconnue ou HOME vide : le refus écrit, et vrai ; sinon faux. */
function refusee(x: { id?: string; n: number; par: number; ref: string; cand: string; emp: string }, io: Io): boolean {
  const usage = !x.id || x.id.startsWith('--') || x.n === 0 || x.par === 0;
  if (usage) io.err(USAGE_SEQUENCE + (x.n === 0 ? ' (--repetitions : entier ≥ 1)' : x.par === 0 ? ' (--paralleles : entier ≥ 1)' : ''));
  else if (x.ref === x.cand) io.err(`sequence refusée : --candidat et --reference désignent le même bras (${x.ref})`);
  else if (x.emp === 'inconnue' || !io.env.HOME) io.err(`sequence refusée : ${io.env.HOME ? 'empreinte inconnue (pas de dépôt git)' : 'HOME vide, les réglages utilisateur ne peuvent pas être contrôlés (R36)'}`);
  else return false;
  return true;
}

/** Le modèle de chaque bras de bras.yaml ; illisible ou refusé : aucun (passageSequences lève alors l'erreur de chargerBras, qui nomme le bras). */
const aliasDe = (racine: string): Record<string, string> => modelesDesBras(racine, chargerBras).modeles;

async function passer(args: string[], io: Io, dep: Dep): Promise<number> {
  const [id] = args, ref = option(args, 'reference') ?? 'A', cand = option(args, 'candidat') ?? 'sequence-v2', n = nombre(args, 'repetitions'), par = nombre(args, 'paralleles');
  const racine = racineBanc(io.env), emp = dep.empreinte ?? empreinte(REPO), maintenant = io.now();
  if (refusee({ id, n, par, ref, cand, emp }, io)) return 2;
  const alias = aliasDe(racine), modele = alias[cand] ?? '', version = dep.version ?? versionClaude(); // version au lancement
  const juge = option(args, 'juge') ?? 'opus', k = aLaFois(id!, par, n, { racine, maintenant, dep, io });
  if (k === null) return 2;
  const { verts, parK, apres, echec } = conclusions({ racine, id: id!, ref, cand, n, emp, modele, alias, version, juge, io });
  signalerHooksNotification(io.env, io.out); // L1074
  const o = { racine, id, ref, cand, juge, exec: dep.exec ?? executeurClaude, maintenant, empreinte: emp, home: String(io.env.HOME), arreter: arretAuRouge(args, verts),
    out: io.out, ...(dep.pret && { pret: dep.pret }), jscpd: dep.jscpd, prep: dep.prep, delaiMs: dep.delaiMs, horloge: dep.horloge, garderClones: args.includes('--garder-clones') };
  let arretes: number[] = [];
  try {
    if (k > 1) arretes = (await passageSequencesEnParallele(o, n, { lanceur: [process.execPath, LANCEUR], ...dep.enfants, paralleles: k }, apres, echec)).arretees;
    else passageSequences(o, n, apres, echec);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    io.err(`cadence2 bench sequence : ${m}`); return REFUS.test(m) ? 2 : 1;
  }
  (k > 1 ? arretees(id, n, arretes, parK) : sautees(id, n, verts)).forEach((l) => io.out(l));
  return verts.length === n && verts.every(Boolean) ? 0 : 1;
}
