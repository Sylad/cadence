// La porte jouée par cadence run, hors de run.ts pour tenir son cliquet de qualité (taille du fichier, complexité de jouerPorte).
// Un verdict n'est noté que pour un arbre égal au commit jugé, avant et après, au même HEAD ; jamais après la porte rapide (tests touchés seulement).
import { execFileSync } from 'node:child_process';
import { fichiersNonCommites } from '../../../scripts/arbre-non-commite.mjs';
import { commiterLeGel } from '../../../scripts/gel-du-run.mjs'; // la base de formatage gelée au premier passage, commitée avant la porte (L1070/t1)
export { lignesGelCommite, TRAILER_GEL } from '../../../scripts/gel-du-run.mjs'; // pour run.ts : ses commits de gel, relus à l'intégration
import { noterVerdict } from '../../../scripts/verdicts-porte.mjs'; // même écriture que src/porte/gate-verdict.ts (verify --gate)
import { AVANCE, repliJoue } from '../../../scripts/porte-rapide.mjs'; // L1149 : la porte ciblée d'après un rebase disjoint, nommée au journal ; son repli
import { PORTE_MS } from '../socle.js';
import { lireRef } from '../../../scripts/qualite.mjs'; // le départ d'une relecture (L1294)
import { estLigneTestsDeLot, lignesTestsDeLot } from '../../../scripts/tests-de-lot.mjs';
import type { SignalRejoue } from '../../../scripts/signal-porte.mjs'; // L1026 : les plantages rejoués, notés à l'état
import { rougeSansOutil, type AvecPreparation } from '../../../scripts/preparation-copie.mjs'; import { jouerCommandes, type Sensible } from './rejeu.js'; // une commande de test rouge rejoue seuls ses rouges

/** Ce que le gel du formatage lit du run : sa cible, son id, son lot (le commit de gel les cite). */
interface EtatGel { cible: string; id: string; lot?: string }
/** Ce que la porte lit et écrit de l'état du run. */
export interface EtatPorte extends EtatGel, AvecPreparation {
  worktree: string; analyse_dite?: string[]; sensibles_charge?: Sensible[]; porte_rapide?: string; portes?: { ciblee: boolean; ok: boolean; duree_s: number; fin?: string }[];
  signaux_rejoues?: SignalRejoue[] }

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** Les fichiers du worktree hors du commit (modifiés, indexés, non suivis même cachés ; les ignorés exceptés), '' s'il est propre ; git muet : sale. */
const horsCommit = (cwd: string) => (fichiersNonCommites(cwd, { tous: true }) ?? ['(git status illisible)']).join('\n');
const compte = (t: string) => t.split('\n').length;

/** La porte nommée dans la demande de correction, et la ligne de la porte rapide reprise au détail de l'état integre. */
export const quelleSuite = (e: EtatPorte) => (e.porte_rapide ? 'rapide (tests touchés)' : 'complète');
export const ligneTestsTouches = (e: EtatPorte) => (e.porte_rapide ? [e.porte_rapide] : []);

/** L932 : la porte rouge d'une commande tuée par un signal au rejeu aussi, ou (L1377) faute d'outil, code 127 (`signal`), n'ouvre aucune correction ; le run est rendu porte-rouge (vrai).
 * Sinon, la correction est ouverte par `corriger` (vrai : rendue au plafond de coût). */
export function sansCorrectionSurSignal(e: { etat: string; detail: string }, rouge: string, signal: number | undefined, corriger: () => boolean): boolean {
  if (signal === undefined) return corriger();
  e.etat = 'porte-rouge';
  e.detail = rouge;
  return true;
}
/** Le code du signal (ou 127, L1377) d'un résultat de porte (jouerPorte), d'une régénération ou d'un refus du registre (aucun). */
export const signalDe = (p: object): number | undefined => (p as { signal?: number }).signal;

/** Pourquoi la porte n'a pas jugé le commit `sha` seul (vide : le verdict peut être noté). */
function sansVerdict(cwd: string, sha: string, avant: string, rapide: string | undefined, excuses: string[]): string[] {
  const apres = horsCommit(cwd), tete = git(cwd, 'rev-parse', 'HEAD'), raisons: string[] = [];
  if (avant) raisons.push(`avant la porte, l'arbre portait des fichiers hors du commit (${compte(avant)})`);
  if (apres) raisons.push(`après la porte, l'arbre porte des fichiers hors du commit (${compte(apres)})`);
  if (tete !== sha) raisons.push(`HEAD est passé à ${tete.slice(0, 7)}`);
  if (rapide) raisons.push(`la porte ${rapide.startsWith(AVANCE) ? 'ciblée après avance disjointe (L1149)' : 'rapide (run.fastGate, L838)'} n'a joué que les tests touchés`);
  return [...raisons, ...excuses]; // un rouge excusé ne vaut pas une suite verte
}

/**
 * L1294 (revue du 30-12) : les signalements « fichier de test au nom d'un lot » d'une porte verte sont relus juste avant d'être écrits au détail de
 * l'état integre, contre `depart` (la cible que le run vient d'avancer). Le plan dont ils dépendent change sans que le run y touche (commit de plan
 * arrivé sur la cible pendant la porte, intégré sans la rejouer ; `raf add` dans l'arbre principal) : le détail dit alors ce que
 * `cadence analyse --contre` dit du commit intégré. `analysee` : la porte du run a une étape analyse ; à défaut, seule une porte qui a déjà parlé est
 * relue. Une ligne neuve est dite au journal ; une relecture impossible garde ce que la porte a dit.
 */
export function relireTestsDeLot<E extends EtatPorte>(e: E, depart: string, analysee: boolean, out: (l: string) => void): void {
  const dites = e.analyse_dite ?? [];
  if (!e.portes?.length || !(analysee || dites.some(estLigneTestsDeLot))) return;
  let relues: string[];
  try {
    const { touches, existe } = lireRef(e.worktree, depart);
    if (!touches || !existe) return;
    relues = lignesTestsDeLot(e.worktree, { touches, existe });
  } catch { return; }
  for (const l of relues) if (!dites.includes(l)) out(l);
  const tout = [...dites.filter((l) => !estLigneTestsDeLot(l)), ...relues];
  e.analyse_dite = tout.length ? tout : undefined;
}

/** Joue la porte du run dans son worktree, garde sa mesure (`portes`) et note le verdict du commit jugé quand il le peut ; `sauver` : le délai noté (L1214). */
export function jouerPorte<E extends EtatPorte>(cmds: string[], e: E, out: (l: string) => void, sauver?: (e: E) => void) {
  // L1070/t1 : la base de formatage gelée au premier passage est commitée AVANT la porte, qui juge alors un arbre égal au commit intégré
  for (const l of commiterLeGel({ worktree: e.worktree, cible: e.cible, cmds, lot: e.lot, id: e.id })) out(l);
  const cwd = e.worktree, sha = git(cwd, 'rev-parse', 'HEAD'), avant = horsCommit(cwd), t0 = Date.now(); repliJoue(cwd); // la marque d'une porte coupée
  const { p: { ok, sortie, signal, code }, dites, excuses } = jouerCommandes(cmds, e, out, PORTE_MS, { sauver }); // L1214 : délai sauvé ; verts seuls, une commande rouge compte verte ; signal : L932
  if (!cmds.length) return { ok, sortie }; // --sans-porte : aucune porte n'a jugé, rien n'est noté
  // Une porte verte n'est pas muette — dit une fois par changement (comme porte_changee), gardé pour le détail de l'état integre.
  if (ok) {
    for (const l of dites) if (!e.analyse_dite?.includes(l)) out(l);
    e.analyse_dite = dites.length ? dites : undefined;
  }
  e.portes = [...(e.portes ?? []), { ciblee: !!e.porte_rapide && !repliJoue(cwd), ok, duree_s: Math.round((Date.now() - t0) / 100) / 10, fin: new Date().toISOString() }]; // L1149 (revue) : repliée sur la suite complète, pas comptée ciblée
  const absent = ok ? null : rougeSansOutil(e, code, out), raisons = sansVerdict(cwd, sha, avant, e.porte_rapide, absent ? [...excuses, 'un outil de la porte est introuvable (code 127)'] : excuses);
  if (!raisons.length) noterVerdict(cwd, sha, ok ? 0 : 1, new Date());
  else out(`porte du run : aucun verdict noté pour ${sha.slice(0, 7)} — ${raisons.join(' ; ')} : la porte n'a pas jugé ce commit seul, le hook pre-push exigera une porte de verify à ce sha`);
  return absent ? { ok, sortie: `${absent}\n${sortie}`, signal: 127 } : { ok, sortie, signal };
}
