// L902 (D-39) : les répétitions d'une séquence jouées en même temps, chacune dans son processus, avec ses clones (`r<k>/c1`, `c2`) et ses ports.
// Le banc complet ne s'en sert que quand le banc de bruit admet le parallèle (../bench/parallele.ts) ; sinon `passageSequences`, en série.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { chargerBras, executeurClaude } from '../bench/bras.js';
import { archiver, enParallele, horlogeAPas, pretAPasser, verrouiller } from '../bench/cli.js';
import { avecPorts } from '../bench/ports.js';
import { passer, RepetitionInterrompue, runId, type MesureEtape, type Opt, type ResultatSequence } from './passage.js';
import { chargerSequence } from './sequence.js';
import { dossierDuLancement } from '../../../scripts/temoins-calibrage.mjs';

const REPO = join(import.meta.dirname, '..', '..', '..');

/** Les répétitions jouées en même temps : un processus `cadence2 bench sequence _repetition <tache.json>` par répétition, `paralleles` à la fois,
 * chacun sur les ports de sa voie. `pas_horloge_ms` (tests) : horloge des bras des enfants à pas fixe. */
export type EnfantsSequence = { lanceur: string[]; paralleles: number; env?: NodeJS.ProcessEnv; pas_horloge_ms?: number };
/** Ce qu'un enfant écrit dans `<tache.json>.joue.json` : le résultat de sa répétition, ou la cause de son échec avec les étapes jouées. */
type JoueRepetition = { r: ResultatSequence } | { echec: string; etapes: Record<string, MesureEtape[]> };
/** La tâche d'un enfant, sérialisable : les options d'une répétition, sans exécuteur (claude) ni fonctions. */
type TacheRepetition = {
  racine: string; id: string; ref: string; cand: string; juge: string; maintenant: string; empreinte: string; home: string; delaiMs?: number;
  repetition: number; repetitions: number; epingle?: Parameters<typeof chargerSequence>[2]; garderClones?: boolean; jscpd?: string[]; pas_horloge_ms?: number;
  bras: ReturnType<typeof chargerBras>;
}; // bras (L1090) : lus une fois par le parent, jamais relus par l'enfant ; epingle (L1089) : référence et base résolues par le parent
type Apres = (r: ResultatSequence, repetition: number) => void;
type Echec = (message: string, repetition: number, run: string, etapes: Record<string, MesureEtape[]>) => void;

const texte = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Processus enfant : joue UNE répétition avec claude, sans verrou (le parent le tient), écrit `<f>.joue.json`. */
export function repetitionEnfant(f: string, out: (l: string) => void): number {
  const t = JSON.parse(readFileSync(f, 'utf8')) as TacheRepetition;
  const horloge = t.pas_horloge_ms ? horlogeAPas(t.maintenant, t.pas_horloge_ms) : undefined;
  const { bras, ...reste } = t, o: Opt = { ...reste, maintenant: new Date(t.maintenant), exec: executeurClaude, out, horloge };
  let j: JoueRepetition;
  try { j = { r: passer(o, bras, chargerSequence(t.racine, t.id, t.epingle)) }; }
  catch (e) { j = { echec: texte(e), etapes: e instanceof RepetitionInterrompue ? e.etapes : {} }; }
  writeFileSync(`${f}.joue.json`, JSON.stringify(j));
  return 0;
}

/** Le résultat écrit par l'enfant, ou la cause de son absence. */
function lireJoue(f: string, cause: string | undefined): JoueRepetition {
  if (cause) return { echec: cause, etapes: {} };
  try { return JSON.parse(readFileSync(`${f}.joue.json`, 'utf8')) as JoueRepetition; }
  catch (x) { return { echec: `résultat de la répétition illisible (${texte(x)})`, etapes: {} }; }
}

/** Où et comment lancer un enfant : sa tâche, sa voie (ses ports), ses lignes de sortie, et qui le suit tant qu'il vit. */
type Lancement = { t: TacheRepetition; f: string; voie: number; out: (l: string) => void; vivant: (p: ChildProcess) => void };

/** Une répétition dans son processus (groupe à lui, pour l'arrêter avec ses sessions) ; un enfant mort sans résultat rend la cause. */
function repetitionDansEnfant(e: EnfantsSequence, { t, f, voie, out, vivant }: Lancement): Promise<JoueRepetition> {
  writeFileSync(f, JSON.stringify(e.pas_horloge_ms ? { ...t, pas_horloge_ms: e.pas_horloge_ms } : t)); // dans le dossier de CE lancement (L1089)
  return new Promise((fin) => {
    let erreur: string | undefined, fini = false;
    const finir = (cause?: string) => { if (!fini) { fini = true; fin(lireJoue(f, cause)); } };
    const env = avecPorts(e.env ?? process.env, voie);
    const p = spawn(e.lanceur[0], [...e.lanceur.slice(1), 'bench', 'sequence', '_repetition', f], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    vivant(p);
    for (const flux of [p.stdout, p.stderr]) createInterface({ input: flux }).on('line', (l) => out(`r${t.repetition} | ${l}`));
    p.on('error', (x) => {
      erreur = x.message;
      if (p.pid === undefined) finir(`processus de la répétition non démarré (${erreur})`);
    });
    p.on('close', (code, signal) => {
      if (existsSync(`${f}.joue.json`)) finir();
      else finir(`processus de la répétition arrêté sans résultat (${erreur ?? signal ?? `code ${code}`})`);
    });
  });
}

/** La tâche sérialisable de la répétition `k` sur `n`. */
const tache = (o: Opt, k: number, n: number, bras: TacheRepetition['bras'], epingle?: TacheRepetition['epingle']): TacheRepetition => ({
  racine: o.racine, id: o.id, ref: o.ref, cand: o.cand, juge: o.juge, maintenant: o.maintenant.toISOString(), empreinte: o.empreinte, home: o.home,
  repetition: k, repetitions: n, epingle, garderClones: o.garderClones, jscpd: o.jscpd, delaiMs: o.delaiMs, bras,
});

/** Le prêt à passer et les bras, comme `passageSequences` ; lève le refus, rend les bras lus. */
function exigerPret(o: Opt): TacheRepetition['bras'] {
  const bras = chargerBras(o.racine);
  for (const b of [o.ref, o.cand]) if (!bras[b]) throw new Error(`bras « ${b} » absent de ${o.racine}/bras.yaml`);
  const refus = (o.pret ?? ((x) => pretAPasser(REPO, x, o.racine)))({ [o.ref]: bras[o.ref], [o.cand]: bras[o.cand] });
  if (refus) throw new Error(`séquence refusée : ${refus}`);
  return bras;
}

/** Délai avant SIGKILL au groupe d'une répétition qui survit à SIGTERM (l'enveloppe de chaque session claude arrête la sienne en ~1 s). */
const DELAI_KILL_MS = 10_000;
/** Signaux du parent qui arrêtent aussi les répétitions (revue L902) : détachées, elles ne reçoivent ni le Ctrl-C du terminal ni un kill du parent. */
const SIGNAUX = ['SIGINT', 'SIGTERM'] as const;

/** Les enfants vivants ; `arreter` tue le groupe de processus de chacun (sessions claude comprises) et note sa répétition arrêtée. */
function suivi() {
  const vivants = new Map<number, ChildProcess>(), arretees: number[] = [];
  const signal = (p: ChildProcess, s: NodeJS.Signals) => { try { if (p.pid) process.kill(-p.pid, s); } catch { /* déjà fini */ } };
  const tuer = (p: ChildProcess) => {
    signal(p, 'SIGTERM');
    setTimeout(() => { if (p.exitCode === null && p.signalCode === null) signal(p, 'SIGKILL'); }, DELAI_KILL_MS).unref();
  };
  const arreter = () => { for (const [k, p] of vivants) { arretees.push(k); tuer(p); } };
  const toutTuer = () => vivants.forEach(tuer);
  return { vivants, arretees, arreter, toutTuer };
}

/**
 * `n` répétitions en même temps, sous UN run id, UN verrou et UNE vérification de prêt, comme `passageSequences` ; chacune dans son processus,
 * avec ses clones et ses ports. `apres` ou `echec` reçoit chaque répétition dès qu'elle finit (dans l'ordre de fin : la garde lit les répétitions
 * d'un run sans ordre). Dès que `o.arreter` est vrai (une répétition rouge, `--arret-au-rouge`), les répétitions encore en cours sont arrêtées
 * (leur groupe de processus, sessions claude comprises), celles pas encore parties ne partent pas ; aucune n'écrit de ligne, leurs clones sont
 * effacés. Rend les répétitions arrêtées. SIGINT ou SIGTERM reçu par le parent (Ctrl-C, kill du banc) : les répétitions en cours sont arrêtées de
 * même, le verrou rendu, puis le parent meurt du même signal (`relever`) ; l'erreur levée « interrompue par SIGINT » n'est lue que si un autre
 * écouteur du signal le garde en vie.
 */
export async function passageSequencesEnParallele(o: Opt, n: number, e: EnfantsSequence, apres?: Apres, echec?: Echec): Promise<{ arretees: number[] }> {
  const bras = exigerPret(o);
  const liberer = verrouiller(o.racine), s = suivi();
  let stop = false, recu: NodeJS.Signals | undefined;
  const surSignal = (sig: NodeJS.Signals) => {
    if (recu) return;
    recu = sig; stop = true;
    o.out(`ARRÊT — séquence ${o.id} : ${sig} reçu, répétitions en cours arrêtées (sessions comprises), aucune ligne d'historique`);
    s.arreter();
  };
  process.once('exit', s.toutTuer); // le banc qui s'arrête n'en laisse pas tourner
  for (const sig of SIGNAUX) process.on(sig, surSignal);
  try {
    const { reference, baseTemoin } = chargerSequence(o.racine, o.id); // invalide : refusée avant tout processus ; L1089 : référence et base épinglées pour les enfants
    const run = runId(o), dir = dossierDuLancement(join(o.racine, 'runs', run, o.id, 'taches')); // L1089 : un dossier neuf par lancement
    await enParallele(Array.from({ length: n }, (_, i) => i + 1), e.paralleles, async (k, voie) => {
      if (stop) { s.arretees.push(k); return; }
      const t = tache(o, k, n, bras, { reference, baseTemoin });
      const j = await repetitionDansEnfant(e, { t, f: join(dir, `r${k}.tache.json`), voie, out: o.out, vivant: (p) => s.vivants.set(k, p) });
      s.vivants.delete(k);
      if (s.arretees.includes(k)) return;
      if ('r' in j) apres?.(j.r, k); else echec?.(j.echec, k, run, j.etapes);
      if (!stop && o.arreter?.()) { stop = true; s.arreter(); }
    });
    if (!o.garderClones) for (const k of s.arretees) for (const c of ['c1', 'c2']) archiver(join(o.racine, 'runs', run, o.id, `r${k}`, c), undefined);
    return { arretees: [...s.arretees].sort((a, b) => a - b) };
  } finally {
    process.off('exit', s.toutTuer);
    for (const sig of SIGNAUX) process.off(sig, surSignal);
    try { rmSync(join(o.racine, 'en-cours.json'), { force: true }); } finally { liberer(); }
    if (recu) relever(recu);
  }
}

/** Le signal reçu, rendu au parent une fois ses répétitions arrêtées et son verrou libéré : sans autre écouteur, il meurt de ce signal (code 130, 143). */
function relever(sig: NodeJS.Signals): never {
  process.kill(process.pid, sig);
  throw new Error(`séquence interrompue par ${sig}`);
}
