// Une commande de la porte d'un cadence run, et le rejeu seul de ses tests rouges avant toute correction. Vert seul, un test est « sensible
// à la charge » : noté (journal, état, détail de fin), compté vert, sans passe de correction ; rouge seul, il est corrigé. La déduction du filtre,
// le rejeu et sa preuve vivent dans scripts/rejeu-rouges.mjs ; la mesure (commits d'une correction, passes « porte rouge » sans commit de code) dans scripts/passes-porte-rouge.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleDuTexte } from '../../../scripts/cle-porte.mjs'; // porte: (son ancien nom orchestrate: n'est plus lu)
import { lignesARelire } from '../../../scripts/analyse.mjs';
import { codeDeSignal, DEJA_REJOUE, ligneSignalRejoue, outilsRejoues, rejouerSurSignal, signalDit, type SignalRejoue } from '../../../scripts/signal-porte.mjs'; // une commande tuée par un signal, rejouée une fois (L932) et notée (L1026)
import { jouerRejeu, rejeuDeCommandeJouee, rejeuxDesTests, rejouerRouges, WORKERS_REDUITS } from '../../../scripts/rejeu-rouges.mjs';
import { jouerSousPlafond, lignePlafondAtteint, plafondDuRun } from '../../../scripts/plafond-memoire.mjs'; // la commande et son rejeu dans un scope systemd plafonné
import { delaiSelonWorkers, ligneWorkers, workersDeLaMachine, type WorkersPorte } from '../../../scripts/workers-charge.mjs'; // les workers de la porte selon la charge
import { codeDeSortieJuge, type AvecPreparation } from '../../../scripts/preparation-copie.mjs'; import { suivreHorloge, type VeilleHorloge } from '../../../scripts/horloge-machine.mjs'; // L1127 : une horloge qui saute, dite avant les commandes et à côté d'un rouge
import { noterDelaiCommandes } from '../../../scripts/etapes-du-run.mjs'; // L1214 : le délai des commandes, noté à l'entrée « porte » (lu par la salle)
export { lignesRepli, plafondDuRun, plafondMemoireDuDepot, sessionPlafonnee, type Sonde } from '../../../scripts/plafond-memoire.mjs'; // pour run.ts, la session et le lancement sous run.memoryMax
export { avecMesure } from '../../../scripts/passes-porte-rouge.mjs'; // les commits d'une correction, écrits à côté de la mesure qui les lit

// un test rouge dans la suite de la porte, vert rejoué seul ; `erreur` : un fichier en cours lors d'un appel interne de vitest expiré (L1024), vert rejoué
export interface Sensible { test: string; ms: number; commande: string; erreur?: string }
/** Ce que la porte note à l'état du run : les tests sensibles à la charge (L842) et les commandes ou outils tués par un signal, rejoués une fois (L1026). */
export interface Rejoues { sensibles_charge?: Sensible[]; signaux_rejoues?: SignalRejoue[] }
type Joueur = Rejoues & AvecPreparation & { worktree: string }; type OptionsCommandes<J> = { workers?: WorkersPorte; horloge?: () => VeilleHorloge; sauver?: (e: J) => void }; // le run qui joue sa porte : son worktree et ce qu'il a déjà noté ; L1214 : sauver note le délai à l'entrée « porte », sans lui rien

export const ligneSensible = (x: Sensible) => x.erreur
  ? `fichier sensible à la charge : ${x.test} — en cours lors de l'erreur vitest non rattachée à un test « ${x.erreur} », vert rejoué seul à ${WORKERS_REDUITS} worker (${(x.ms / 1000).toFixed(1)} s) : compté vert, aucune correction pour lui (L1024)`
  : `test sensible à la charge : ${x.test} — rouge dans la suite, vert rejoué seul (${(x.ms / 1000).toFixed(1)} s) : compté vert, aucune correction pour lui (L842)`;
/** Au détail de fin : les sensibles, puis les plantages rejoués — un rejeu vert ne jette pas le plantage (L1026, la raison du retrait de L851). */
export const lignesRejoues = (e: Rejoues) => [...(e.sensibles_charge ?? []).map(ligneSensible), ...(e.signaux_rejoues ?? []).map(ligneSignalRejoue)];

/** Les rejeux des commandes de test, lus dans le cadence.yaml du worktree (celui du commit jugé, comme la porte). */
function rejeux(cwd: string) {
  try { return rejeuxDesTests(cleDuTexte(readFileSync(join(cwd, 'cadence.yaml'), 'utf8')).valeur, cwd); } catch { return new Map(); }
}

/** Les rouges d'une commande de test rejoués seuls ; `vert` : il n'en reste aucun ; `dit` : ce que la sortie rendue à la session ajoute.
 * Chaque rejeu sous le plafond `memoire` de la commande ; un rejeu tué au plafond laisse la commande rouge, quels que soient les autres. */
function rejeuSeul(e: Joueur, c: string, sortie: string, out: (l: string) => void, memoire: string | null): { vert: boolean; dit: string } {
  let auPlafond = false;
  const rejeu = rejeuDeCommandeJouee(rejeux(e.worktree), c), j = rejouerRouges(sortie, rejeu, (x, o) => {
    const r = jouerRejeu(x, e.worktree, memoire, o);
    if (r.plafond && !auPlafond) { auPlafond = true; out(`porte du run : ${lignePlafondAtteint(`le rejeu « ${x} »`, memoire!)}`); }
    return r;
  });
  if (auPlafond) return { vert: false, dit: `\nrejeu seul des rouges (L842) : ${lignePlafondAtteint('un rejeu', memoire!)}` };
  if (j.raison) {
    out(`porte du run : rouges non rejoués seuls (L842) — ${j.raison}`);
    return { vert: false, dit: `\nrouges non rejoués seuls (L842) : ${j.raison}` };
  }
  const s = j.sensibles.map((x) => ({ ...x, commande: c }));
  for (const x of s) out(ligneSensible(x));
  if (s.length) e.sensibles_charge = [...(e.sensibles_charge ?? []), ...s];
  if (!s.length && !j.rouges.length) return { vert: false, dit: '' }; // aucun test rouge nommé : la commande reste rouge, rien n'a été rejoué
  const verts = s.length ? ` — vert(s) seul(s), sensible(s) à la charge, à ne pas corriger : ${s.map((x) => x.test).join(' ; ')}` : '';
  return { vert: !j.rouges.length, dit: `\nrejeu seul des rouges (L842, ${rejeu?.forme}) : encore rouge(s) seul(s) : ${j.rouges.join(' ; ') || 'aucun'}${verts}` };
}

/** La ligne d'une commande tuée deux fois par un signal : rouge, sans correction (L932). */
export const ligneSignal = (c: string, code: number) => `porte du run : « ${c} » tuée par un signal (${signalDit(code)}) au rejeu aussi — un plantage de l'outil, `
  + 'pas un rouge du code : aucune passe de correction lancée (L932) ; relancer le run, ou réparer l\'outil s\'il plante à chaque fois';

/** L1026 : chaque plantage rejoué va à l'état du run (signaux_rejoues), pas seulement au journal. */
function noterPlantages(e: Joueur, x: SignalRejoue[]) {
  if (x.length) e.signaux_rejoues = [...(e.signaux_rejoues ?? []), ...x];
}

/** Une commande de la porte sous le plafond mémoire du run ; tuée par un signal (pas au délai, pas au plafond), rejouée une fois, dit (L932) —
 * sauf quand sa sortie dit qu'elle a déjà rejoué l'outil tué (scripts/analyse.mjs). `signal` : le code de la dernière passe, tuée elle aussi. */
function lancer(c: string, e: Joueur, out: (l: string) => void, ms: number, workers: number) {
  const memoire = plafondDuRun(e.worktree), env = { ...process.env, CADENCE_TEST_WORKERS: String(workers) };
  const { x, signal } = rejouerSurSignal(() => jouerSousPlafond(memoire, c, { cwd: e.worktree, env, encoding: 'utf8', timeout: ms, maxBuffer: 64 << 20 }), {
    code: (j) => (j.plafond ? null : codeDeSignal(j.r)),
    dire: (n) => { out(`porte du run : « ${c} » tuée par un signal (${signalDit(n)}) : ${DEJA_REJOUE}`); noterPlantages(e, [{ commande: c, code: n }]); },
    deja: (j) => `${j.r.stdout ?? ''}${j.r.stderr ?? ''}`.includes(DEJA_REJOUE),
  });
  return { ...x, memoire, signal };
}

/** Une commande de la porte ; en échec (pas un délai dépassé, pas un signal), ses rouges sont rejoués seuls d'abord. `ok` : verte, ou rouge de tests
 * sensibles seulement ; `signal` : tuée par un signal au rejeu aussi, aucune correction (L932). */
type Jouee = { ok: boolean; sortie: string; stdout: string; signal?: number; code?: number | null }; // code : celui à juger de la commande rouge (L1377, codeDeSortieJuge)
function jouerCommande(c: string, e: Joueur, out: (l: string) => void, ms: number, workers: number): Jouee {
  const { r, plafond, memoire, signal } = lancer(c, e, out, ms, workers);
  const stdout = r.stdout ?? '', tout = `${stdout}${r.stderr ?? ''}`;
  noterPlantages(e, outilsRejoues(tout).map((x) => ({ commande: c, ...x }))); // l'analyse a rejoué elle-même un outil tué (scripts/analyse.mjs)
  if (plafond) { out(`porte du run : ${lignePlafondAtteint(`« ${c} »`, memoire!)}`); return { ok: false, sortie: `$ ${c}\n${lignePlafondAtteint('la commande', memoire!)}\n${tout.slice(-4000)}`, stdout }; } // jamais rejouée ; rouge même sortie en 0 (un lanceur qui survit au worker tué)
  if (r.status === 0 && !r.error) return { ok: true, sortie: '', stdout };
  if (signal !== null) {
    out(ligneSignal(c, signal));
    return { ok: false, sortie: `$ ${c}\n${tout.slice(-4000)}\n${ligneSignal(c, signal)}`, stdout, signal }; // aucune correction (L932)
  }
  const seul = r.status === null || r.status === 124 || r.error ? { vert: false, dit: '\nla commande n\'est pas allée au bout : rouge, rien n\'est rejoué seul ni excusé (L1345)' } : rejeuSeul(e, c, tout, out, memoire); // `node --test` attrape le signal du délai et sort en 1 (`error` le dit), `timeout` rend 124
  return { ok: seul.vert, sortie: `$ ${c}\n${tout.slice(-4000)}${r.error ? `\n${r.error.message}` : ''}${seul.dit}`, stdout, code: codeDeSortieJuge(r.status, tout) };
}

/** L1377 : une commande sortie faute d'outil après porte.gate.install n'a rien jugé. */
const sansJugement = (e: Joueur, r: Jouee) => r.code === 127 && !!e.preparation;

/** Les commandes de la porte jusqu'à la première rouge (`p` ; L1377 : un 127 faute d'outil ne l'arrête pas, il n'est rendu que s'il reste seul), avec CADENCE_TEST_WORKERS selon la charge lue au départ (`workers`, dit en une ligne) et
 * un délai `ms` (celui de la part pleine) allongé d'autant que les workers sont réduits, 4 fois au plus (`delaiSelonWorkers`) ; `dites` : ce qu'une
 * porte verte dit à relire (`lignesARelire`, scripts/analyse.mjs) ; `excuses` : un rouge excusé ne vaut pas une suite verte, aucun verdict au sha (verify --gate). */
export function jouerCommandes<J extends Joueur>(cmds: string[], e: J, out: (l: string) => void, ms: number, o: OptionsCommandes<J> = {}): { p: Omit<Jouee, 'stdout'>; dites: string[]; excuses: string[] } {
  const dites: string[] = [], sensibles = () => e.sensibles_charge?.length ?? 0, avant = sensibles(), workers = o.workers ?? workersDeLaMachine(process.env);
  const delai = delaiSelonWorkers(ms, workers);
  if (cmds.length) { out(ligneWorkers('porte du run', workers, delai)); o.sauver?.(noterDelaiCommandes(e, delai)); } // L1214 : noté, sauvé avant les commandes
  const excuses = () => (sensibles() > avant ? ['des rouges de la suite ont été excusés, verts rejoués seuls (L842)'] : []);
  const horloge = cmds.length ? suivreHorloge('porte du run', o.horloge?.()) : undefined;
  let absent: Omit<Jouee, 'stdout'> | undefined; // L1377 : un outil introuvable, gardé pendant que le reste joue : un vrai rouge derrière lui ouvre sa correction
  try {
    for (const c of horloge ? cmds : []) {
      horloge!.avant(out);
      const r = jouerCommande(c, e, out, delai, workers.workers), sortie = horloge!.sous(r.sortie, out); // une sortie est gardée à tout rouge : test, signal, plafond, excusé au rejeu
      if (r.ok) { dites.push(...lignesARelire(r.stdout)); continue; }
      const p = { ok: false, sortie, signal: r.signal, code: r.code };
      if (!sansJugement(e, r)) return { p, dites, excuses: excuses() };
      absent ??= p;
    }
  } finally { horloge?.fin(); }
  return { p: absent ?? { ok: true, sortie: '' }, dites, excuses: excuses() };
}
