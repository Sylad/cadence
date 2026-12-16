// L1184 (D-68) : le banc complet borné. Le 13-12, un banc complet a tourné 5 h 26 et brûlé ~26 $ de crédits payants (forfait épuisé
// pendant le banc) pour un rouge que ses premières minutes montraient déjà (hook lecture-obligatoire chargé dans 1 session sur 3).
// Ici : (1) le devis avant lancement et le plafond en $ qui arrête le banc, le refus quand le forfait est épuisé sans --budget ;
// (2) l'instrument vérifié d'abord (charge externe, secrets, hooks de chaque bras dans chaque session) ; (3) un banc éclair vert exigé ;
// (4) l'arrêt du court dès que la relecture aveugle ne peut plus être tenue. Rien n'y dépend d'une machine ni d'un compte : le forfait
// se lit dans le relevé de la bande cadence-hud quand il existe, et son absence se dit (compte pro, mini-blue).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ajouterHooks, type ReleveHooks } from '../../../scripts/environnement-banc.mjs';
import { chargerBanc, listerBancs } from './banc.js';
import { registreCreneaux, seuilCharge } from './charge.js';
import { COURT } from './ordre.js';
import { coutEstime, QUOTA_HEBDO_USD } from './semaine.js';
import { BANCS_COURT, parisJour, PUBLIE } from './verdict.js';

type Ligne = { type?: string; sequence?: string; run?: string; repetition?: number; candidat?: string; reference?: string; date?: string;
  empreinte?: string; bancs?: string[]; niveau?: string; eclair_ok?: boolean; hebdo?: boolean; duree_s?: number; vert?: boolean };
type MesureLue = { cout_usd?: number; duree_s?: number };
const lue = (t: string): Ligne | null => {
  try { const l = JSON.parse(t) as unknown; return l && typeof l === 'object' ? l as Ligne : null; } catch { return null; }
};
const json = (f: string): unknown => { try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as unknown : null; } catch { return null; } };
const duPublie = (l: Ligne) => l.candidat === PUBLIE.candidat && l.reference === PUBLIE.reference;
const duComplet = (l: Ligne) => duPublie(l) && (l.type === 'sequence' || (!l.type && !l.niveau && l.eclair_ok === undefined && !l.hebdo));
const usd = (x: number) => `${x < 10 ? x.toFixed(1).replace('.', ',') : Math.round(x)} $`;
const duree = (s: number) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

/** La partie du banc complet que mesure une ligne d'historique : COURT (court avec juges : bancs 1, 3 et 7, ni éclair, ni niveau, ni hebdo), l'id d'une
 * séquence, ou null. Une ligne d'un autre couple de bras n'en mesure aucune. */
export function partieDe(l: Ligne): string | null {
  if (!duPublie(l)) return null;
  if (l.type === 'sequence') return l.sequence ?? null;
  const bases = [...new Set((l.bancs ?? []).map((b) => b.split('-')[0]))].sort();
  return !l.type && !l.niveau && l.eclair_ok === undefined && !l.hebdo && bases.join(',') === [...BANCS_COURT].sort().join(',') ? COURT : null;
}

/** Coût des bras (juges non comptés) et durée d'une ligne, lus dans son rapport : `rapports/<run>-<séquence>-r<k>.json` d'une répétition, ou
 * `rapports/<jour>-<hhmm>-<empreinte>.json` du court (son nom, à l'heure de Paris) ; null sans rapport lisible ni coût. */
export function mesureLigne(racine: string, l: Ligne): { cout: number; duree_s: number } | null {
  let mesures: MesureLue[];
  if (l.type === 'sequence') {
    const r = json(join(racine, 'rapports', `${l.run}-${l.sequence}-r${l.repetition ?? 1}.json`)) as { resultat?: { etapes?: Record<string, { mesure?: MesureLue }[]> } } | null;
    mesures = Object.values(r?.resultat?.etapes ?? {}).flat().map((e) => e?.mesure ?? {});
  } else {
    const d = new Date(l.date ?? ''), { jour, hhmm } = Number.isNaN(d.getTime()) ? { jour: '', hhmm: '' } : parisJour(d);
    const r = jour ? json(join(racine, 'rapports', `${jour}-${hhmm}-${l.empreinte}.json`)) as { resultats?: { mesures?: Record<string, MesureLue> }[] } | null : null;
    mesures = (Array.isArray(r?.resultats) ? r.resultats : []).flatMap((x) => Object.values(x?.mesures ?? {}));
  }
  const somme = (k: keyof MesureLue) => mesures.reduce((s, m) => s + (typeof m[k] === 'number' && Number.isFinite(m[k]) ? m[k] : 0), 0);
  const cout = somme('cout_usd');
  return cout > 0 ? { cout, duree_s: typeof l.duree_s === 'number' && l.type !== 'sequence' ? l.duree_s : somme('duree_s') } : null;
}

export type Estimation = { partie: string; cout: number | null; duree_s: number | null };

/** (1) Le devis : pour chaque partie, la médiane de ses derniers passages mesurés (comme le banc ciblé, semaine.ts), × `repetitions` pour une
 * séquence ; une partie jamais mesurée a un coût et une durée null. Les durées supposent les répétitions jouées l'une après l'autre. */
export function devis(racine: string, hist: string[], parties: string[], repetitions: number): Estimation[] {
  const mesurees = new Map<string, { cout: number; duree_s: number }[]>();
  for (const t of hist) {
    const l = lue(t), p = l && partieDe(l);
    if (!p || !parties.includes(p)) continue;
    const m = mesureLigne(racine, l);
    if (m) mesurees.set(p, [...(mesurees.get(p) ?? []), m]);
  }
  return parties.map((partie) => {
    const ms = mesurees.get(partie) ?? [], k = partie === COURT ? 1 : repetitions;
    const c = coutEstime(ms.map((m) => m.cout)), d = coutEstime(ms.map((m) => m.duree_s));
    return { partie, cout: c === null ? null : c * k, duree_s: d === null ? null : d * k };
  });
}

/** Ce qu'une partie jamais mesurée compte au plafond : la plus chère des parties mesurées (0 si aucune ne l'est). */
export const coutPrudent = (e: Estimation, tous: Estimation[]): number => e.cout ?? Math.max(0, ...tous.map((x) => x.cout ?? 0));

/** Part du quota hebdo estimé (semaine.ts) prise comme plafond quand aucune partie n'a jamais été mesurée et que --budget manque. */
export const PART_COMPLET = 0.1;
/** Marge du plafond par défaut sur le devis : un banc qui coûte une fois et demie son devis est arrêté. */
export const MARGE_DEVIS = 1.5;

/** `--budget <$>` (nombre > 0), absent (null), ou le refus d'une valeur qui n'en est pas un. */
export function budgetDonne(args: string[]): number | null | string {
  const i = args.indexOf('--budget');
  if (i < 0) return null;
  const v = args[i + 1], n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) && n > 0 ? n : `--budget attend un montant en dollars > 0, pas « ${v ?? ''} »`;
}

/** Le plafond du banc et sa source : --budget, sinon MARGE_DEVIS × le devis (parties jamais mesurées au prix de la plus chère), sinon PART_COMPLET du quota. */
export function plafond(budget: number | null, es: Estimation[]): { usd: number; source: string } {
  if (budget !== null) return { usd: budget, source: '--budget' };
  const total = es.reduce((s, e) => s + coutPrudent(e, es), 0);
  if (total > 0) return { usd: Math.ceil(total * MARGE_DEVIS), source: `${MARGE_DEVIS.toString().replace('.', ',')} × le devis, --budget pour un autre` };
  return { usd: Math.round(QUOTA_HEBDO_USD * PART_COMPLET), source: `aucune partie mesurée : ${PART_COMPLET * 100} % du quota hebdo estimé, --budget pour un autre` };
}

/** La ligne « DEVIS — » du banc : coût et durée estimés, partie par partie, et le plafond. */
export function ligneDevis(es: Estimation[], p: { usd: number; source: string }): string {
  const nom = (x: string) => (x === COURT ? 'court' : `séquence ${x}`);
  const total = es.reduce((s, e) => s + (e.cout ?? 0), 0), temps = es.reduce((s, e) => s + (e.duree_s ?? 0), 0), inconnues = es.filter((e) => e.cout === null);
  const detail = es.map((e) => (e.cout === null ? `${nom(e.partie)} jamais mesurée` : `${nom(e.partie)} ~${usd(e.cout)} · ${duree(e.duree_s ?? 0)}`)).join(' ; ');
  return `DEVIS — banc complet : ~${usd(total)} et ~${duree(temps)} hors pré-vol (~20 min)${inconnues.length ? `, plus ${inconnues.length} partie(s) jamais mesurée(s)` : ''} `
    + `(${detail}) ; plafond ${usd(p.usd)} (${p.source}) : aucune partie ne part si ce qu'elle coûterait le dépasse`;
}

/** Le montant d'historique déjà là au départ du banc (en octets) : la dépense ne compte que les lignes écrites après. */
export const tailleHistorique = (racine: string): number => { try { return statSync(join(racine, 'historique.jsonl')).size; } catch { return 0; } };

/** Ce que le banc a dépensé depuis `depart` (octets de l'historique) : les lignes de court ou de séquence du couple publié écrites depuis (un court
 * arrêté par la relecture aveugle n'a pas tous ses bancs : il compte aussi), lues dans leurs rapports. Une ligne écrite pendant le banc par un autre
 * banc du même couple de bras compte aussi : la dépense est comptée en trop, jamais en moins. Le pré-vol, sans ligne d'historique, n'y est pas. */
export function depense(racine: string, depart: number): number {
  let texte: string;
  try { texte = readFileSync(join(racine, 'historique.jsonl')).subarray(depart).toString('utf8'); } catch { return 0; }
  return texte.split('\n').reduce((s, t) => { const l = lue(t); return s + (l && duComplet(l) ? mesureLigne(racine, l)?.cout ?? 0 : 0); }, 0);
}

export type Forfait = { epuise: boolean; ligne: string };
/** Le forfait hebdo d'après le relevé de la bande cadence-hud (`hud-quota.json` de CADENCE_HOME, même fichier que le tour du lead). Épuisé :
 * fenêtre seven_day, ≥ 100 %, remise à zéro à venir (ou non dite). Absent, d'une autre fenêtre ou d'avant la remise : inconnu, jamais épuisé. */
export function lireForfait(env: NodeJS.ProcessEnv, maintenant: Date): Forfait {
  const q = json(join(registreCreneaux(env), 'hud-quota.json')) as { window?: unknown; percent?: unknown; resetsAt?: unknown; at?: unknown } | null;
  const inconnu = (pourquoi: string) => ({ epuise: false, ligne: `forfait hebdo inconnu (${pourquoi}) : le plafond seul borne le banc` });
  if (!q || typeof q !== 'object') return inconnu('pas de relevé de la bande cadence-hud sur cette machine');
  if (q.window !== 'seven_day' || typeof q.percent !== 'number' || !Number.isFinite(q.percent)) return inconnu('relevé de la bande illisible ou d\'une autre fenêtre');
  const reset = typeof q.resetsAt === 'string' ? Date.parse(q.resetsAt) : NaN, now = maintenant.getTime();
  if (Number.isFinite(reset) && reset <= now) return inconnu('relevé d\'avant la remise à zéro');
  const age = typeof q.at === 'number' && now - q.at > 15 * 60_000 ? `, relevé il y a ${duree((now - q.at) / 1000)}` : '';
  const quand = Number.isFinite(reset) ? `, remise à zéro ${new Date(reset).toISOString()}` : '';
  return { epuise: q.percent >= 100, ligne: `forfait hebdo : ${Math.round(q.percent)} %${quand}${age}` };
}

/** Le refus de lancer (ou de continuer) quand le forfait est épuisé et que --budget n'accepte pas de payer ; null sinon. */
export const refusForfait = (f: Forfait, budget: number | null, quand: string): string | null => (f.epuise && budget === null
  ? `${quand} : ${f.ligne}, épuisé ; le banc paierait en crédits (13-12 : ~26 $ pour un rouge) ; attendre la remise à zéro, ou --budget <$> pour accepter de payer` : null);

/** (3) Le refus du banc complet sans banc éclair vert sur l'empreinte mesurée (cadence-run contre A) ; seul le DERNIER éclair de l'empreinte compte :
 * un vert suivi d'un rouge ne suffit plus. Null s'il est vert. */
export function refusEclair(hist: string[], emp: string): string | null {
  const l = hist.map(lue).filter((x): x is Ligne => x !== null && x.eclair_ok !== undefined && x.empreinte === emp && duPublie(x)).at(-1);
  const faire = `lancer d'abord cadence2 bench eclair (banc 1, quelques $ ; D-68)`;
  if (!l) return `aucun banc éclair sur l'empreinte ${emp} (${PUBLIE.candidat} contre ${PUBLIE.reference}) : ${faire}`;
  return l.eclair_ok === true && l.vert === true ? null : `le dernier banc éclair de l'empreinte ${emp} (${l.date ?? 'date inconnue'}) est rouge : ${faire}, vert`;
}

/** (2) Les secrets des bancs du court au format que lit le code : banc.yaml chargé, `secrets/<banc>/mesure.md` (le juge mécanique le lit). */
export function secretsDuCourt(racine: string): string[] {
  const ids = listerBancs(racine, BANCS_COURT), manquants = BANCS_COURT.filter((n) => !ids.some((id) => id.split('-')[0] === n));
  return [...manquants.map((n) => `banc ${n} du court absent de ${join(racine, 'bancs')}`), ...ids.flatMap((id) => {
    try { const b = chargerBanc(racine, id); return existsSync(join(b.secrets, 'mesure.md')) ? [] : [`banc ${id} : ${join(b.secrets, 'mesure.md')} absent`]; }
    catch (e) { return [`banc ${id} : ${e instanceof Error ? e.message : String(e)}`]; }
  })];
}

/** (2) La charge externe au départ contre le seuil (charge.ts) ; null quand elle tient, ou qu'elle ne se lit pas (dit dans la ligne de l'appelant). */
export const refusChargeExterne = (externe: number | null, seuil: number): string | null => (externe !== null && externe > seuil
  ? `charge externe ${externe.toFixed(2).replace('.', ',')} au-dessus du seuil ${seuil.toString().replace('.', ',')} : les temps ne se mesureraient pas` : null);

/** Préfixe des lignes de l'instrument : le pré-vol les dit « instrument invalide », pas « rouge systémique ». */
export const INSTRUMENT = 'instrument invalide — ';

/** (2) Les hooks d'un bras chargés dans toutes ses sessions : chaque hook chargé dans moins de sessions que le bras n'en a lancé, et chaque session sans
 * system/init (rien n'y est relevé), sont des lignes INSTRUMENT. `releves` : bras → relevés de ses étapes ou bancs, sommés ici. */
export function hooksIncomplets(nom: string, releves: Record<string, (ReleveHooks | undefined)[]>): string[] {
  return Object.entries(releves).flatMap(([b, rs]) => {
    const r = rs.reduce<ReleveHooks | undefined>((s, x) => ajouterHooks(s, x), undefined);
    if (!r) return [`${INSTRUMENT}${nom}, bras ${b} : hooks non relevés`];
    const ici = `${INSTRUMENT}${nom}, bras ${b}`;
    return [...(r.sans_init ? [`${ici} : ${r.sans_init} session(s) sur ${r.sessions} sans system/init, hooks non relevés`] : []),
      ...Object.entries(r.hooks).filter(([, x]) => x.chargees < r.sessions).map(([n, x]) => `${ici} : hook ${n} chargé dans ${x.chargees} session(s) sur ${r.sessions}`)];
  });
}

type Suivi = { noter: (bid: string, prefere: string | undefined) => void; perdu: () => boolean; pourRef: () => number; bases: number };
/** (4) Le suivi de la relecture aveugle d'un passage avec juges (verdict.ts : plus de la moitié des bancs de base sans préférence pour la référence).
 * Un banc de base est acquis à la référence quand toutes ses répétitions sont jouées et la préfèrent ; dès que ceux-là sont la moitié des bancs de base,
 * le critère ne peut plus être tenu, même si tous les autres préfèrent le candidat : `perdu`. Une réponse tardive (banc déjà parti) ne fait que s'ajouter ;
 * une réponse en trop (doublon) est ignorée, et `perdu` ne revient jamais à faux. */
export function suiviRelecture(bids: string[], ref: string): Suivi {
  const total = new Map<string, number>(), pour = new Map<string, number>(), notes = new Map<string, number>(), contre = new Set<string>();
  for (const b of bids) total.set(b, (total.get(b) ?? 0) + 1);
  const pourRef = () => [...total].filter(([b, k]) => !contre.has(b) && (pour.get(b) ?? 0) === k).length;
  let perdu = false;
  return {
    noter: (bid, prefere) => {
      const n = notes.get(bid) ?? 0;
      if (n >= (total.get(bid) ?? 0)) return; // réponse en trop (doublon, banc inconnu) : un banc toutes répétitions notées reste ce qu'il est
      notes.set(bid, n + 1);
      if (prefere === ref) pour.set(bid, (pour.get(bid) ?? 0) + 1); else contre.add(bid);
    },
    perdu: () => (perdu ||= total.size > 0 && pourRef() * 2 >= total.size), pourRef, bases: total.size,
  };
}

type Juge = { r: { jugement?: { prefere?: string } | null } };
/** (4) dans un passage avec juges (ni niveau, ni pré-vol, ni --jusquau-bout) : `garde(f)` (`attendre` en parallèle) ne lance plus de banc une fois la relecture perdue (null à
 * sa place) et note le juge de chaque banc revenu, même parti avant ; `joues` retire les null et dit les bancs non joués (« SAUTÉ — »). */
type Passage = { niveau?: unknown; prevol?: boolean; auBout?: boolean; ref: string; out: (l: string) => void };
export function relectureDuPassage<T extends { bid: string }>(o: Passage, taches: T[], id: (t: T) => string) {
  const s = o.niveau || o.prevol || o.auBout ? undefined : suiviRelecture(taches.map((t) => t.bid), o.ref), restes: string[] = [];
  const noter = <J extends Juge>(t: T, j: J): J => { s?.noter(t.bid, j.r.jugement?.prefere); return j; };
  const saute = (t: T): null => { restes.push(id(t)); return null; };
  return {
    garde: <J extends Juge>(f: (t: T) => J) => (t: T): J | null => (s?.perdu() ? saute(t) : noter(t, f(t))),
    attendre: <A extends unknown[], J extends Juge>(f: (t: T, ...a: A) => Promise<J>) =>
      async (t: T, ...a: A): Promise<J | null> => (s?.perdu() ? saute(t) : noter(t, await f(t, ...a))),
    joues: <J>(js: (J | null)[]): J[] => {
      if (s && restes.length) o.out(`SAUTÉ — relecture aveugle hors d'atteinte (${s.pourRef()} banc(s) de base sur ${s.bases} préfèrent ${o.ref} ; il en faut moins de `
        + `la moitié), passage arrêté, verdict rouge (--jusquau-bout pour tout jouer) : bancs non joués : ${restes.join(', ')}`);
      return js.filter((j): j is J => j !== null);
    },
  };
}

/** Ce que le banc complet lit hors de lui, remplacé par les tests : la charge externe (charge.ts, load average sans /proc), les cœurs, le forfait. */
export type Rigueur = { externe: () => number | null; coeurs: () => number; forfait: (env: NodeJS.ProcessEnv, maintenant: Date) => Forfait };
type Sortie = { out: (l: string) => void; err: (l: string) => void; env: NodeJS.ProcessEnv; now: () => Date };
/** Le banc borné : `avant(p)` avant chaque partie, la cause de l'arrêt (plafond atteint, forfait épuisé en route) ou null. */
export type Borne = { avant: (p: string) => string | null };
type Lancement = { args: string[]; io: Sortie; racine: string; hist: string[]; ordre: string[]; emp: string; repetitions: number; r: Rigueur };

/**
 * (1) à (3), avant toute session : le devis et le plafond, montrés ; `--devis` s'arrête là (0). Puis les refus (code 2, cause sur la sortie d'erreur) :
 * --budget invalide, forfait épuisé sans --budget, devis au-dessus de --budget, pas de banc éclair vert, et l'instrument (charge externe, secrets du
 * court) : ceux-là rendent aussi `instrument`, la cause datée comme premier rouge. Sinon la borne du banc.
 */
export function avantLancement({ args, io, racine, hist, ordre, emp, repetitions, r }: Lancement): Borne | { code: 0 | 2; instrument?: string } {
  const budget = budgetDonne(args);
  if (typeof budget === 'string') { io.err(`bench complet refusé : ${budget}`); return { code: 2 }; }
  const es = devis(racine, hist, ordre, repetitions), p = plafond(budget, es), forfait = r.forfait(io.env, io.now());
  io.out(ligneDevis(es, p));
  io.out(`banc complet : ${forfait.ligne}`);
  if (args.includes('--devis')) return { code: 0 };
  const total = es.reduce((s, e) => s + coutPrudent(e, es), 0);
  const refus = refusForfait(forfait, budget, 'bench complet refusé, aucun bras lancé')
    ?? (budget !== null && total > budget ? `bench complet refusé, aucun bras lancé : le devis (~${usd(total)}, parties jamais mesurées au prix de la plus chère) dépasse --budget ${usd(budget)} ; le banc s'arrêterait sans verdict` : null);
  if (refus) { io.err(refus); return { code: 2 }; }
  const eclair = refusEclair(hist, emp);
  if (eclair) { io.err(`bench complet refusé, aucun bras lancé : ${eclair}`); return { code: 2 }; }
  const seuil = seuilCharge(r.coeurs(), io.env);
  const instrument = [refusChargeExterne(r.externe(), seuil), ...(ordre.includes(COURT) ? secretsDuCourt(racine) : [])].filter((x): x is string => x !== null);
  if (instrument.length) {
    io.err(`ROUGE — ${INSTRUMENT}banc complet arrêté avant toute session : ${instrument.join(' ; ')}`);
    return { code: 2, instrument: `${INSTRUMENT}${instrument[0]}` };
  }
  const depart = tailleHistorique(racine);
  return { avant: (partie) => {
    const deja = depense(racine, depart), e = es.find((x) => x.partie === partie) ?? { partie, cout: null, duree_s: null }, cout = coutPrudent(e, es);
    if (deja + cout > p.usd) return `plafond ${usd(p.usd)} (${p.source}) : ~${usd(deja)} dépensés, ${partie === COURT ? 'le court' : `la séquence ${partie}`} en coûterait ~${usd(cout)}`;
    return refusForfait(r.forfait(io.env, io.now()), budget, 'forfait épuisé pendant le banc');
  } };
}
