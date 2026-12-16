// Le pré-vol du banc complet : un banc complet qui rougit tard perd des heures. Avant le court et les séquences (plusieurs heures), une
// vingtaine de minutes : le banc 1 sans juge, puis les ETAPES_PREVOL premières étapes de chaque séquence, une répétition, cadence-run contre A,
// détecteurs de fuite compris. Il ne juge pas la qualité (deux étapes ne disent rien du verdict), seulement ce qui rend le banc complet rouge quoi
// que fasse le candidat : un bras qui plante ou ne livre rien, une fuite, une suite ou une mesure en erreur, des réglages changés. Au premier de
// ces rouges, tout s'arrête.
import type { Io } from '../io.js';
import type { ResultatSequence } from '../sequence/passage.js';
import { passageSequences } from '../sequence/passage.js';
import { racineBanc } from './banc.js';
import { chargerBras, executeurClaude } from './bras.js';
import type { DefBras, Executeur } from '../session/claude.js';
import { nombreCoeurs, seuilCharge } from './charge.js';
import { depotMesure, empreinte, passage, pretAPasser, REPO } from './cli.js';
import { COURT } from './ordre.js';
import { hooksIncomplets, INSTRUMENT } from './borne.js';
import { preparer } from './preparer.js';
import { PUBLIE, type ResultatBanc } from './verdict.js';

/** Étapes jouées de chaque séquence, et le banc du court joué (le plus court des trois, celui du banc micro). */
export const ETAPES_PREVOL = 2, BANC_PREVOL = '1';

/** Les rouges systémiques d'un banc du court joué sans juge : bras en échec ou sans livrable, fuite certaine. */
export function systemiqueBanc(r: ResultatBanc): string[] {
  return Object.entries(r.mesures).flatMap(([b, m]) => [
    ...(m.echec ? [`banc ${r.banc}, bras ${b} en échec : ${m.echec}`] : []),
    ...(r.fuites[b] ?? []).map((f) => `banc ${r.banc}, bras ${b} : fuite certaine ${f}`),
    ...(r.non_livre?.[b] ? [`banc ${r.banc}, bras ${b} sans livrable : ${r.non_livre[b]}`] : []),
  ]);
}

/** Les rouges systémiques des étapes jouées d'une séquence : bras en échec, fuite certaine, suite ou mesure en erreur, réglages utilisateur changés
 * (R36) ; une suite de la base en erreur interrompt la répétition (`preparerBras`). Les régressions, le build, les temps et les juges ne sont pas
 * lus : ils jugent le candidat (ou le projet de la séquence), pas le banc. */
export function systemiqueSequence(r: ResultatSequence): string[] {
  const s = `séquence ${r.sequence}`;
  const etapes = Object.entries(r.etapes).flatMap(([b, es]) => es.flatMap((e) => {
    const ici = `${s} étape ${e.k}, bras ${b}`;
    return [...(e.mesure.echec ? [`${ici} en échec : ${e.mesure.echec}`] : []), ...e.fuites.map((f) => `${ici} : fuite certaine ${f}`),
      ...(e.suite_en_erreur ? [`${ici} : suite en erreur (${e.suite_en_erreur})`] : []), ...(e.mesure_en_erreur ? [`${ici} : mesure en erreur (${e.mesure_en_erreur})`] : [])];
  }));
  return [...etapes, ...(r.reglages_utilisateur?.length ? [`${s} : réglages utilisateur changés pendant le passage (${r.reglages_utilisateur.join(', ')})`] : [])];
}

/** Ce que joue le pré-vol, substitué par les tests : le banc du court, et le début d'une séquence ; chacun rend ses rouges systémiques. */
export type JouerPrevol = { court: (io: Io) => Promise<string[]>; sequence: (id: string, io: Io) => Promise<string[]> };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0];

/** Ce que joue le banc du court réel, remplacé par les tests : bras, préparation des clones, contrôle « prêt à passer », empreinte. */
export type DepsCourt = { exec: Executeur; prep: typeof preparer; pret: (racine: string, bras: Record<string, DefBras>) => string | null; empreinte: () => string };
const COURT_REEL: DepsCourt = { exec: executeurClaude, prep: preparer, pret: (racine, bras) => pretAPasser(REPO, bras, racine), empreinte: () => empreinte(REPO) };

/** Le banc BANC_PREVOL, sans juge ni ligne d'historique (`prevol` de passage), après le même contrôle « prêt à passer » que `bench`. */
export async function courtReel(io: Io, d: DepsCourt = COURT_REEL): Promise<string[]> {
  const racine = racineBanc(io.env), bras = chargerBras(racine), { candidat: cand, reference: ref } = PUBLIE;
  const refus = d.pret(racine, { [ref]: bras[ref], [cand]: bras[cand] });
  if (refus) return [`banc ${BANC_PREVOL} refusé : ${refus}`];
  const v = await passage({ racine, numeros: [BANC_PREVOL], niveau: 'micro', prevol: true, ref, cand, hebdo: false, juge: 'opus', exec: d.exec, prep: d.prep,
    maintenant: io.now(), empreinte: d.empreinte(), home: io.env.HOME ?? '', out: io.out, depot: depotMesure(REPO), reglagesCharge: { seuil: seuilCharge(nombreCoeurs(), io.env) } });
  const res = v.resultats ?? [];
  const releves = Object.fromEntries([ref, cand].map((b) => [b, res.map((r) => r.mesures[b]?.claude?.hooks)]));
  return [...res.flatMap(systemiqueBanc), ...hooksIncomplets(`banc ${BANC_PREVOL}`, releves)];
}

/** Les ETAPES_PREVOL premières étapes de la séquence, une répétition, sans juges ni ligne d'historique ; une répétition interrompue est un rouge. */
function sequenceReelle(id: string, io: Io): Promise<string[]> {
  const interrompue: string[] = [];
  const rs = passageSequences({ racine: racineBanc(io.env), id, ref: PUBLIE.reference, cand: PUBLIE.candidat, juge: 'opus', exec: executeurClaude, maintenant: io.now(),
    empreinte: empreinte(REPO), home: io.env.HOME ?? '', out: io.out, prevol: ETAPES_PREVOL }, 1, undefined, (m) => { interrompue.push(`séquence ${id} interrompue : ${m.split('\n')[0]}`); });
  const hooksDe = (b: string) => rs.flatMap((r) => (r.etapes[b] ?? []).map((e) => e.mesure.claude?.hooks)); // L1184 : un relevé par étape jouée
  const releves = Object.fromEntries([PUBLIE.reference, PUBLIE.candidat].map((b) => [b, hooksDe(b)]));
  const hooks = rs.length ? hooksIncomplets(`séquence ${id}`, releves) : []; // une répétition interrompue a déjà son rouge
  return Promise.resolve([...interrompue, ...rs.flatMap(systemiqueSequence), ...hooks]);
}

/** La ligne ROUGE d'un pré-vol et sa cause ; un instrument invalide (L1184) passe devant : il ne dit rien du candidat. */
function rougePrevol(nom: string, tous: string[]): { ligne: string; cause: string } {
  const inst = tous.filter((r) => r.startsWith(INSTRUMENT)), rouges = [...inst, ...tous.filter((r) => !r.startsWith(INSTRUMENT))];
  const quoi = inst.length ? `instrument invalide (pré-vol, ${nom}) : les bras ne sont pas mesurés tels que publiés` : `pré-vol, ${nom} : rouge systémique`;
  const plus = rouges.length > 3 ? ` (et ${rouges.length - 3} autre(s))` : '';
  return { ligne: `ROUGE — ${quoi}, banc complet arrêté avant toute mesure : ${rouges.slice(0, 3).join(' ; ')}${plus}`,
    cause: `${inst.length ? 'instrument invalide, ' : ''}pré-vol rouge (${nom}) : ${rouges[0]}` };
}

export const PREVOL_REEL: JouerPrevol = { court: courtReel, sequence: sequenceReelle };

/**
 * Le pré-vol, dans l'ordre du banc complet (`parties` : COURT ou ids de séquences, ce qui rougit le plus souvent d'abord) ; le banc du court
 * est toujours joué (il vérifie aussi les détecteurs de fuite des bancs), en dernier s'il n'est pas à rejouer. Null quand tout passe ; sinon la cause
 * du premier rouge systémique, avec sa ligne « ROUGE — pré-vol » (que `banc-mini-blue.sh attendre` montre), et rien d'autre n'est joué.
 */
export async function prevol(parties: string[], io: Io, d: JouerPrevol = PREVOL_REEL): Promise<string | null> {
  const ordre = parties.includes(COURT) ? parties : [...parties, COURT];
  io.out(`pré-vol (L987) : banc ${BANC_PREVOL} sans juge et ${ETAPES_PREVOL} étapes de chaque séquence, une répétition, ${PUBLIE.candidat} contre ${PUBLIE.reference}, fuites comprises ; aucune ligne d'historique`);
  for (const p of ordre) {
    const nom = p === COURT ? `banc ${BANC_PREVOL}` : `séquence ${p}`;
    let rouges: string[];
    try { rouges = await (p === COURT ? d.court(io) : d.sequence(p, io)); } catch (e) { rouges = [`${nom} : ${message(e)}`]; }
    if (rouges.length) {
      const r = rougePrevol(nom, rouges);
      io.err(r.ligne);
      return r.cause;
    }
    io.out(`pré-vol : ${nom} sans rouge systémique`);
  }
  return null;
}
