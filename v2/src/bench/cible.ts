// Le banc ciblé (le banc complet systématique a pris 29 % du quota : 570 $ sur 1 950 $ en 120 h). Le banc complet ne tourne qu'avant
// une publication (la garde le demande ; `cadence release` ne la lit plus, L1305) ; le reste du temps (porte d'un lot qui touche v2/, minuteur du week-end), on ne
// joue que les séquences que touche le diff de v2/, une répétition chacune, cadence-run contre A.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parse } from 'yaml';
import type { Io } from '../io.js';
import { sequence } from '../sequence/cli.js';
import { racineBanc, sequencesDe } from './banc.js';
import { REPO } from './cli.js';
import { CONSTRUCTION, construireAvant, type Construction } from './complet.js';
import { noterRefus } from './refus-complet.js';
import { coutsMesures, plafondSemaine, refusSoir, sousPlafond } from './semaine.js';
import { PUBLIE } from './verdict.js';

export const USAGE_CIBLE = 'usage : cadence2 bench cible [--depuis <ref>] [--liste] [--juge modèle] [--sans-plafond] [--malgre-heure]';

/** Ce que le candidat (`cadence run`) exécute à coup sûr : les briefs, les hooks, la CLI et tout v2/src/run/ ; le reste de v2/src seulement s'il en
 * est importé (`codeDuCandidat`). Le code du banc seul (v2/src/bench, v2/src/sequence hors imports du run), les tests, les scripts et la doc ne
 * changent pas ce que fait le candidat : ils ne touchent aucune séquence (leurs tests suffisent, et le banc complet les mesure avant de publier). */
const TOUJOURS = ['v2/briefs/', 'v2/hooks/', 'v2/src/run/'];
const CLI = 'v2/src/cli.ts';

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/** Les fichiers de v2/src (chemins du dépôt) que le candidat importe, de proche en proche, depuis v2/src/run/. */
export function codeDuCandidat(repo: string): Set<string> {
  const vus = new Set<string>(), aLire: string[] = [];
  const tous = (d: string): string[] => (existsSync(join(repo, d)) ? readdirSync(join(repo, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tous(`${d}/${e.name}`) : [`${d}/${e.name}`])) : []);
  const ajouter = (f: string) => { if (!vus.has(f) && existsSync(join(repo, f))) { vus.add(f); aLire.push(f); } };
  tous('v2/src/run').filter((f) => /\.(ts|mts|mjs|js)$/.test(f)).forEach(ajouter);
  while (aLire.length) {
    const f = aLire.pop()!;
    const valeurs = readFileSync(join(repo, f), 'utf8').replace(/^(?:import|export) type [^;]*;/gm, ''); // un import de type n'exécute rien
    for (const [, cible] of valeurs.matchAll(IMPORT)) {
      const p = posix.normalize(posix.join(posix.dirname(f), cible));
      if (!p.startsWith('v2/')) continue; // scripts/ de la racine : hors du diff de v2/
      ajouter(p.endsWith('.js') && existsSync(join(repo, p.replace(/\.js$/, '.ts'))) ? p.replace(/\.js$/, '.ts') : p);
    }
  }
  return vus;
}

/** Les fichiers du diff qui changent le candidat. */
export const fichiersDuCandidat = (fichiers: string[], code: Set<string>): string[] =>
  fichiers.filter((f) => f === CLI || TOUJOURS.some((p) => f.startsWith(p)) || code.has(f));

/** `couvre` d'une séquence (clé facultative de `sequence.yaml`) : chemins du dépôt mesuré (fichier ou dossier) ; null : la séquence couvre tout le candidat. */
export function couvertureDe(racine: string, id: string): string[] | null {
  const f = join(racine, 'sequences', id, 'sequence.yaml');
  const y = (existsSync(f) ? parse(readFileSync(f, 'utf8')) ?? {} : {}) as { couvre?: unknown };
  if (y.couvre === undefined || y.couvre === null) return null;
  if (!Array.isArray(y.couvre) || !y.couvre.length || !y.couvre.every((c) => typeof c === 'string' && c.trim() !== ''))
    throw new Error(`séquence ${id} : « couvre » doit être une liste non vide de chemins du dépôt (fichier ou dossier, ex. v2/src/run/)`);
  return (y.couvre as string[]).map((c) => c.trim());
}

const couvert = (f: string, c: string) => f === c || f.startsWith(c.endsWith('/') ? c : `${c}/`);

/** Les séquences que touchent les fichiers du candidat, chacune avec le premier fichier qui la touche. */
export function sequencesTouchees(candidat: string[], sequences: { id: string; couvre: string[] | null }[]): { id: string; par: string }[] {
  return sequences.flatMap(({ id, couvre }) => {
    const par = candidat.find((f) => couvre === null || couvre.some((c) => couvert(f, c)));
    return par ? [{ id, par }] : [];
  });
}

const git = (repo: string, args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** La dernière publication : le dernier tag `v*`, sinon le dernier commit « release: x.y.z » (celui que `cadence release` fait écrire) ; null sinon. */
export function dernierePublication(repo: string): string | null {
  try { return git(repo, ['describe', '--tags', '--abbrev=0', '--match', 'v*']); } catch { /* aucun tag */ }
  try { return git(repo, ['log', '-1', '--format=%H', '--grep=^release: ']) || null; } catch { return null; }
}

/** Les fichiers de v2/ que change HEAD depuis `depuis` (depuis leur ancêtre commun). */
export const diffV2 = (repo: string, depuis: string): string[] => git(repo, ['diff', '--name-only', `${depuis}...HEAD`, '--', 'v2/']).split('\n').filter(Boolean);

type Deps = { repo: string; sequence: typeof sequence; construction?: Construction };

/**
 * `cadence2 bench cible [--depuis <ref>] [--liste] [--juge m]` : les séquences que touche le diff de v2/ depuis `<ref>` (défaut : la dernière
 * publication), une répétition chacune, cadence-run contre A. `--liste` dit lesquelles sans rien jouer. 0 si rien n'est touché ou si tout est
 * vert, 1 si une séquence est rouge, 2 pour un usage faux ou un refus. Un rouge lève l'alerte de la garde comme au banc complet ; un vert la lève
 * pour cette séquence. Il n'autorise jamais seul la publication : il ne joue ni le court ni les séquences non touchées. L937 : seules les séquences
 * touchées qui tiennent sous le plafond de coût (semaine.ts) sont jouées, et il refuse de partir après l'arrêt du soir en semaine (--malgre-heure).
 */
export async function cible(args: string[], io: Io, d: Deps = { repo: REPO, sequence, construction: CONSTRUCTION }): Promise<number> {
  const o = optionsCible(args);
  if (!o) { io.err(USAGE_CIBLE); return 2; }
  const racine = racineBanc(io.env);
  const soir = o.liste || o.malgreHeure ? null : refusSoir(io.now()); // L937 : pas de banc de semaine lancé après l'arrêt du soir
  if (soir) { io.err(soir); return 2; }
  const plafond = plafondSemaine(io.env);
  if (typeof plafond === 'string') { io.err(`bench cible refusé : ${plafond}`); return 2; }
  if (!o.liste) { // le minuteur ne mesure jamais un dist périmé
    const refuser = () => { noterRefus(racine, io.now(), 'banc ciblé : v2/dist périmé, non construit (journal : ~/bench-cadence/cible.log)'); return 2; };
    const construit = await construireAvant({ sous: 'cible', args, io, suivi: io, racine, c: d.construction, refuser });
    if (construit !== null) return construit;
  }
  const touchees = choisir(d.repo, racine, o.depuis, io);
  if (typeof touchees === 'number') return touchees;
  for (const t of touchees) io.out(`banc ciblé : séquence ${t.id} (touchée par ${t.par})`);
  const ids = o.sansPlafond ? touchees.map((t) => t.id) : plafonner(racine, touchees.map((t) => t.id), plafond, io);
  if (o.liste || !ids.length) return 0;
  const rc = await jouer(ids, o.juge, io, d.sequence);
  const hist = historique(racine), mesure = ids.map((id) => coutsMesures(racine, hist, id).at(-1) ?? 0).reduce((a, b) => a + b, 0);
  io.out(`banc ciblé : coût mesuré des bras ${Math.round(mesure)} $ (plafond ${plafond} $, L937)`);
  return rc;
}

const historique = (racine: string): string[] => (existsSync(join(racine, 'historique.jsonl')) ? readFileSync(join(racine, 'historique.jsonl'), 'utf8').split('\n') : []);

/** L937 : les séquences touchées qui tiennent sous le plafond de coût du banc de semaine ; les autres restent au banc complet de la publication. */
function plafonner(racine: string, ids: string[], plafond: number, io: Io): string[] {
  const hist = historique(racine), s = sousPlafond(racine, hist, ids, plafond);
  for (const l of s.laissees) io.out(`banc ciblé : séquence ${l.id} laissée au banc complet de la publication (${l.raison})`);
  const total = s.jouees.reduce((a, j) => a + j.cout, 0);
  io.out(s.jouees.length ? `banc ciblé : ${s.jouees.map((j) => `${j.id} ~${Math.round(j.cout)} $`).join(', ')} ; coût estimé ${Math.round(total)} $ sous le plafond de ${plafond} $ (2 % du quota hebdo, L937 ; --sans-plafond pour tout jouer)`
    : `banc ciblé : aucune séquence touchée ne tient sous le plafond de ${plafond} $ (L937) ; rien joué, le banc complet de la publication les mesurera (--sans-plafond pour les jouer)`);
  return s.jouees.map((j) => j.id);
}

/** Les options, ou null sur un usage faux (option inconnue, sans valeur, argument en trop). */
function optionsCible(args: string[]): { depuis?: string; juge?: string; liste: boolean; sansPlafond: boolean; malgreHeure: boolean } | null {
  const opt = (n: string) => { const v = args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined; return v?.startsWith('--') ? undefined : v; };
  const depuis = opt('depuis'), juge = opt('juge'), avecValeur = ['--depuis', '--juge'];
  const faux = args.some((a, i) => (a.startsWith('--') ? !['--liste', '--sans-plafond', '--malgre-heure', ...avecValeur].includes(a) : !avecValeur.includes(args[i - 1])));
  if (faux || (args.includes('--depuis') && !depuis) || (args.includes('--juge') && !juge)) return null;
  return { depuis, juge, liste: args.includes('--liste'), sansPlafond: args.includes('--sans-plafond'), malgreHeure: args.includes('--malgre-heure') };
}

/** Les séquences touchées depuis `depuis` (défaut : la dernière publication) ; un code quand il n'y a rien à jouer (0) ou un refus (2). */
function choisir(repo: string, racine: string, depuisDonne: string | undefined, io: Io): { id: string; par: string }[] | number {
  const depuis = depuisDonne ?? dernierePublication(repo);
  if (!depuis) { io.err(`bench cible refusé : aucune publication trouvée (ni tag v*, ni commit « release: ») ; donner --depuis <ref>. ${USAGE_CIBLE}`); return 2; }
  let fichiers: string[], seqs: { id: string; couvre: string[] | null }[];
  try {
    fichiers = diffV2(repo, depuis);
    seqs = sequencesDe(racine).map((id) => ({ id, couvre: couvertureDe(racine, id) }));
  } catch (e) { io.err(`bench cible refusé : ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`); return 2; }
  const candidat = fichiersDuCandidat(fichiers, codeDuCandidat(repo));
  io.out(`banc ciblé : diff de v2/ depuis ${depuis} : ${fichiers.length} fichier(s), dont ${candidat.length} du candidat (${PUBLIE.candidat})`);
  if (!candidat.length) { io.out('banc ciblé : rien à mesurer, aucun fichier du candidat touché ; la publication demandera le banc complet (L975)'); return 0; }
  const touchees = sequencesTouchees(candidat, seqs);
  if (!touchees.length) { io.out(`banc ciblé : aucune séquence ne couvre ${candidat.join(', ')} (clé « couvre » de sequence.yaml) ; rien à mesurer`); return 0; }
  return touchees;
}

/** Une répétition de chaque séquence, cadence-run contre A : 0 tout vert, 1 un rouge, 2 au premier refus. */
async function jouer(ids: string[], juge: string | undefined, io: Io, lancer: typeof sequence): Promise<number> {
  const codes: number[] = [];
  for (const id of ids) {
    const c = await lancer([id, '--repetitions', '1', '--candidat', PUBLIE.candidat, '--reference', PUBLIE.reference, ...(juge ? ['--juge', juge] : [])], io);
    if (c === 2) return 2;
    codes.push(c);
  }
  return codes.every((c) => c === 0) ? 0 : 1;
}
