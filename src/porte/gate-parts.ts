// Porte de tests déclarée en parties : `porte.test: [{ dir, run, replay? }]`. Une porte composée en chaîne (`backend && frontend`) refuse `testReplay`,
// donc ni rejeu seul, ni délai trop juste, ni rouge au départ : ses rouges instables coûtent des corrections pour rien.
// cadence lance donc chaque partie séparément, dans son dossier, et attribue chaque rouge à la partie qui l'a imprimé ; une partie sans `replay`
// garde ses rouges comptés ; la forme chaîne reste telle quelle.
// Ce module ne change que le lieu du lancement et l'attribution des noms : les règles de verdict (deux rejeux, fichier vu dans la sortie, délai trop juste)
// restent celles de workers.ts.

import { failedTests, hasUnnamedFailure } from './baseline.js';
import { isComposedGate, replayRed, type TightTest } from './workers.js';
import { codeDeSignal } from '../../scripts/signal-porte.mjs';
import { commandeDePartie, lirePorteTest } from '../../scripts/etapes-porte.mjs';

/**
 * Une partie de la porte : son dossier (relatif au dépôt), sa commande, et la commande de rejeu seul où `{files}`
 * devient les fichiers rouges qu'elle a imprimés.
 */
export interface GatePart {
  dir: string;
  run: string;
  replay?: string;
}

/** `porte.test` : une commande (comme avant) ou une liste de parties. */
export type GateTest = string | GatePart[];

type Runner = (command: string) => Promise<{ code: number; output: string }>;

/** Le résultat d'une partie : ce que son lanceur a imprimé, d'où ses rouges sont lus. */
export interface PartRan {
  part: GatePart;
  code: number;
  output: string;
}

/** Le résultat d'une porte : code et sortie fusionnée ; `parts` quand la porte est en parties (absent pour la forme chaîne). */
export interface GateRan {
  code: number;
  output: string;
  parts?: PartRan[];
}

const isParts = (t: GateTest | undefined): t is GatePart[] => Array.isArray(t);

/** Lecture de `porte.test` (contrat A1) : la chaîne telle quelle, ou la liste des parties validées ; `bad` fabrique l'erreur de cadence.yaml. Même lecture que
 * la porte de `cadence run` (scripts/etapes-porte.mjs). */
export function readGateTest(raw: unknown, bad: (what: string) => Error): GateTest {
  const r = lirePorteTest(raw);
  if (r.refus !== undefined) throw bad(r.refus);
  return r.porte;
}

/** `porte.testReplay` face à `porte.test` : `{files}` exigé ; refusé avec une liste de parties (le rejeu se déclare par partie)
 * et sur une porte composée en chaîne. */
export function checkTestReplay(test: GateTest | undefined, replay: string | undefined, bad: (what: string) => Error): void {
  if (!replay) return;
  if (!replay.includes('{files}')) throw bad('testReplay : la commande doit contenir {files} (remplacé par les fichiers des tests rouges)');
  if (isParts(test)) throw bad('testReplay : refusé quand test est une liste de parties : déclarer replay dans chaque partie');
  if (test && isComposedGate(test)) throw bad('testReplay : refusé quand test est une porte composée (&&, ||, sous-shell) : le rejeu seul ne vaut que pour un lanceur unique');
}

/** `porte.testRelated` face à `porte.test` : `{files}` exigé ; refusé avec une liste de parties (les fichiers n'atteindraient qu'une partie) ; accepté avec une
 * porte composée, la commande liée étant alors la seule jouée en ciblé. */
export function checkTestRelated(test: GateTest | undefined, related: string | undefined, bad: (what: string) => Error): void {
  if (!related) return;
  if (!related.includes('{files}')) throw bad('testRelated : la commande doit contenir {files} (remplacé par les fichiers modifiés du lot)');
  if (isParts(test)) throw bad('testRelated : refusé quand test est une liste de parties : le lot ne joue alors que la suite complète');
}

/**
 * Le libellé d'une porte (R9 b) : la chaîne telle quelle ; les parties « dir : run » jointes par « ; ». Sert aux
 * messages, aux briefs, au CheckRun et à la clé de cache de la ligne de base.
 */
export const gateLabel = (t: GateTest): string => (isParts(t) ? t.map((p) => `${p.dir} : ${p.run}`).join(' ; ') : t);

/** La porte a de quoi rejouer un rouge seul : `testReplay` pour une chaîne, au moins une partie avec `replay` pour une liste. */
export const gateReplayable = (t: GateTest | undefined, replay: string | undefined): boolean => (isParts(t) ? t.some((p) => !!p.replay) : !!replay);

/**
 * La commande d'une partie jouée depuis la racine du lieu (worktree local ou de l'hôte) : un dossier introuvable fait
 * sortir le shell en échec en le nommant (« can't cd to dir »), sans test nommé.
 */
export const partCommand = (p: GatePart, command = p.run): string => commandeDePartie(p, command);

/**
 * Joue la porte : la chaîne en un bloc ; les parties toutes, chacune dans son dossier (R8 : une partie rouge ne coupe
 * pas les suivantes), code de la première non nulle, sorties fusionnées sous un en-tête « [dir] ».
 */
export async function runGate(run: Runner, test: GateTest): Promise<GateRan> {
  if (!isParts(test)) return run(test);
  const parts: PartRan[] = [];
  for (const part of test) {
    const r = await run(partCommand(part));
    parts.push({ part, code: r.code, output: r.output });
  }
  return { code: parts.find((p) => p.code !== 0)?.code ?? 0, output: parts.map((p) => `[${p.part.dir}]\n${p.output}`).join('\n'), parts };
}

/**
 * La porte a échoué pour autre chose qu'un test nommé : forme chaîne, `hasUnnamedFailure` ; parties, une partie rouge qui ne nomme aucun test
 * (erreur de compilation, « can't cd to », lanceur planté) ou dont la sortie porte un échec sans nom (seuil de couverture, fichier qui ne se charge pas).
 * Rien n'est alors rejoué ni excusé : la porte reste rouge, quoi que le rejeu des autres parties dise (jamais de faux vert).
 */
export function gateUnnamed(ran: GateRan): boolean {
  if (!ran.parts) return hasUnnamedFailure(ran.output);
  return ran.parts.some((p) => p.code !== 0 && (hasUnnamedFailure(p.output) || failedTests(p.output).length === 0));
}

/**
 * Le code d'une commande de la porte (n'importe quelle partie) qui n'est pas allée au bout, ou null : 124, tuée à son délai (`sh`, l'hôte, `timeout`), ou
 * 128 + n, tuée par un signal (`timeout -s KILL` ; même lecture que la porte de `cadence run`). Le reste de sa suite n'a pas été joué : ses rouges verts
 * rejoués seuls n'excusent rien (L1345). Le code seul fait foi, jamais le texte de la sortie.
 */
export const gateCoupee = (ran: GateRan): number | null =>
  (ran.parts ?? [ran]).map((p) => (p.code === 124 ? p.code : codeDeSignal({ status: p.code }))).find((c) => c !== null) ?? null;

/**
 * Par partie rouge, les noms de `names` qu'elle a imprimés et le verdict de `judge` sur eux seuls ; null (rien de
 * prouvable) pour une partie sans `replay` ou à échec sans nom.
 */
async function perPart<T>(parts: PartRan[], names: string[], judge: (p: PartRan, own: string[]) => Promise<T>): Promise<{ own: string[]; v: T | null }[]> {
  const out: { own: string[]; v: T | null }[] = [];
  for (const p of parts) {
    if (p.code === 0) continue;
    const printed = new Set(failedTests(p.output));
    const own = names.filter((n) => printed.has(n));
    if (own.length) out.push({ own, v: p.part.replay && !hasUnnamedFailure(p.output) ? await judge(p, own) : null });
  }
  return out;
}

/** Un nom est excusé seulement si CHAQUE partie qui l'a imprimé rouge l'excuse (jamais de faux vert) ;
 * un nom qu'aucune partie rouge n'a imprimé ne l'est pas. */
const everyPart = <T>(judged: { own: string[]; v: T | null }[], names: string[], ok: (v: T, n: string) => boolean): string[] =>
  [...new Set(names)].filter((n) => {
    const mine = judged.filter((j) => j.own.includes(n));
    return mine.length > 0 && mine.every((j) => j.v !== null && ok(j.v, n));
  });

type Replayed = { red: string[]; unstable: string[]; tight: TightTest[] };

/**
 * Rejeu seul des rouges `names` : forme chaîne, `replayRed` tel quel ; parties, chaque partie rouge rejoue dans son dossier, par son `replay`, les seuls noms
 * qu'elle a imprimés (R4), et un nom imprimé par plusieurs parties n'est instable que si toutes le voient vert (R5) ; le délai trop juste d'un instable est
 * celui lu dans l'une d'elles.
 */
export async function replayGate(run: Runner, replay: string | undefined, names: string[], ran: GateRan): Promise<Replayed> {
  if (!ran.parts) return replayRed(run, replay!, names, ran.output);
  const judged = await perPart(ran.parts, names, (p, own) => replayRed((c) => run(partCommand(p.part, c)), p.part.replay!, own, p.output));
  const unstable = everyPart(judged, names, (v, n) => v.unstable.includes(n));
  const tight = unstable.flatMap((n) => judged.map((j) => j.v?.tight.find((k) => k.test === n)).filter((k): k is TightTest => !!k).slice(0, 1));
  return { red: [...new Set(names)].filter((n) => !unstable.includes(n)), unstable, tight };
}
