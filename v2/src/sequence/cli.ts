import { chargerBras, executeurClaude } from '../bench/bras.js';
import type { Executeur } from '../session/claude.js';
import { racineBanc } from '../bench/banc.js';
import { versionClaude } from '../bench/environnement.js';
import { empreinte } from '../bench/cli.js';
import type { Io } from '../io.js';
import type { preparer } from '../bench/preparer.js';
import { passageSequences } from './passage.js';
import { conclureSequence, echecRepetition } from './verdict.js';
import { rejuger } from './rejuger.js';
import { signalerHooksNotification } from '../bench/notifications.js';

export const USAGE_SEQUENCE = 'usage : cadence2 bench sequence <id> [--candidat c] [--reference r] [--repetitions N] [--juge modèle] [--arret-au-rouge]';
export const USAGE_REJUGER = 'usage : cadence2 bench sequence --rejuger <rapport.json>… [--candidat c] [--reference r] [--md] [--preuves [--juge modèle]]';
const REFUS = /^(séquence refusée|un passage est déjà en cours|bras «)/;
const REPO = new URL('../../../', import.meta.url).pathname;

const option = (args: string[], nom: string): string | undefined => { const i = args.indexOf(`--${nom}`); return i >= 0 ? args[i + 1] : undefined; };

/** Avec `--arret-au-rouge`, le passage s'arrête après une répétition rouge (le run ne peut plus être vert) ; sinon il joue tout. */
const arretAuRouge = (args: string[], verts: boolean[]): (() => boolean) => (args.includes('--arret-au-rouge') ? () => verts.includes(false) : () => false);
/** La ligne « SAUTÉ — » des répétitions non jouées après un rouge, ou rien. */
function sautees(id: string, n: number, verts: boolean[]): string[] {
  const rouge = verts.indexOf(false) + 1, k = verts.length + 1;
  if (k > n || rouge === 0) return [];
  return [`SAUTÉ — séquence ${id} : ${k < n ? `répétitions ${k} à ${n}/${n} non jouées` : `répétition ${k}/${n} non jouée`}, la répétition ${rouge} est rouge : le run ne peut plus être vert`];
}

/** Substitutions des tests : faux claude, « prêt à passer », jscpd. */
export type Dep = { version?: string; exec?: Executeur; prep?: typeof preparer; pret?: () => string | null; jscpd?: string[]; delaiMs?: number; empreinte?: string; horloge?: () => Date };

/**
 * `cadence2 bench sequence` : N répétitions sous un seul run id ; 0 seulement si toutes sont vertes, 2 pour un refus ou un usage faux.
 * `--arret-au-rouge` (le banc complet le passe) ne joue plus les répétitions qui suivent une répétition rouge : le run ne peut plus être
 * vert (verdict.ts, seqOk : toutes ses répétitions vertes), et une ligne « SAUTÉ — » dit lesquelles et pourquoi.
 */
export async function sequence(args: string[], io: Io, dep: Dep = {}): Promise<number> {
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

async function passer(args: string[], io: Io, dep: Dep): Promise<number> {
  const [id] = args, rep = option(args, 'repetitions'), ref = option(args, 'reference') ?? 'A', cand = option(args, 'candidat') ?? 'sequence-v2';
  const n = rep === undefined ? 1 : /^[1-9]\d*$/.test(rep) ? Number(rep) : 0;
  if (!id || id.startsWith('--') || n === 0) { io.err(USAGE_SEQUENCE + (n === 0 ? ' (--repetitions : entier ≥ 1)' : '')); return 2; }
  const racine = racineBanc(io.env), emp = dep.empreinte ?? empreinte(REPO), maintenant = io.now();
  if (ref === cand) { io.err(`sequence refusée : --candidat et --reference désignent le même bras (${ref})`); return 2; }
  if (emp === 'inconnue' || !io.env.HOME) { io.err(`sequence refusée : ${io.env.HOME ? 'empreinte inconnue (pas de dépôt git)' : 'HOME vide, les réglages utilisateur ne peuvent pas être contrôlés (R36)'}`); return 2; }
  let modele = '', alias: Record<string, string> = {}; const version = dep.version ?? versionClaude(); // version au lancement
  try { alias = Object.fromEntries(Object.values(chargerBras(racine)).map((d) => [d.nom, d.modele])); modele = alias[cand] ?? ''; } catch { /* bras.yaml illisible : passageSequences le dira */ }
  const verts: boolean[] = [], juge = option(args, 'juge') ?? 'opus';
  signalerHooksNotification(io.env, io.out); // L1074
  try {
    passageSequences({ racine, id, ref, cand, juge, exec: dep.exec ?? executeurClaude, maintenant, empreinte: emp, home: io.env.HOME, arreter: arretAuRouge(args, verts),
      out: io.out, ...(dep.pret && { pret: dep.pret }), jscpd: dep.jscpd, prep: dep.prep, delaiMs: dep.delaiMs, horloge: dep.horloge, garderClones: args.includes('--garder-clones') }, n, (r, repetition) => {
      const v = conclureSequence(racine, r, ref, cand, { maintenant: io.now(), empreinte: emp, modele_candidat: modele, repetition, repetitions: n, alias, version, juge, out: io.out });
      verts.push(v.vert);
      io.out(`${v.vert ? 'VERT' : 'ROUGE'} — séquence ${id}, répétition ${repetition}/${n}, run ${r.run} : ${racine}/rapports/${r.run}-${r.sequence}-r${repetition}.md`);
    }, (message, repetition, run, etapes) => {
      verts.push(echecRepetition(racine, { message, run, sequence: id, repetition, repetitions: n, maintenant: io.now(), empreinte: emp, candidat: cand, reference: ref, modele_candidat: modele, etapes }).vert);
      io.err(`ROUGE — séquence ${id}, répétition ${repetition}/${n} non terminée : ${message}`);
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    io.err(`cadence2 bench sequence : ${m}`); return REFUS.test(m) ? 2 : 1;
  }
  sautees(id, n, verts).forEach((l) => io.out(l));
  return verts.length === n && verts.every(Boolean) ? 0 : 1;
}
