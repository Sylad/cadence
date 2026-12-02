import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BARRE_SPEC, BRUIT_MAX, ligneHistorique, parisJour, type Critere, type Verdict } from '../bench/verdict.js';
import { avisLu } from '../bench/juges.js';
import { enteteEnvironnement, environnement, modelesExacts, passagePrecedent, versionClaude } from '../bench/environnement.js';
import type { MesureEtape, ResultatSequence } from './passage.js';

type ModelesExacts = ReturnType<typeof modelesExacts>;

type Maint = NonNullable<MesureEtape['maintenabilite']>;
const somme = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
// L876 : borne écrite le 2026-11-26, À MESURER par une séquence A contre A (lot L878) ;
// justification dans docs/v2/banc.md
export const BRUIT_PENTE_DUPLICATION = 0.1;
/** Précision d'une pente (L876) : jugée et affichée à `decimales` chiffres, à `bruit` près. */
type Precision = { decimales: number; bruit: number };
// jscpd donne le centième de point
const PRECISION_DUPLICATION: Precision = { decimales: 2, bruit: BRUIT_PENTE_DUPLICATION };
const PRECISION_FICHIERS: Precision = { decimales: 0, bruit: 0 }; // un compte entier, sans tolérance
const arrondi = (x: number, decimales: number) => +x.toFixed(decimales);
const signe = (x: number) => `${x >= 0 ? '+' : ''}${x}`;
const pieces = (e: MesureEtape) => (e.lecture ? e.lecture.ouvertes.length + e.lecture.manquantes.length + e.lecture.apres_ecriture.length : 0);

const virgule = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');
/** L992 : écart (≥ 1) des deux bras à une étape, null si un bras manque, a échoué ou a un temps nul (comme `ecartPaire` du banc). */
function ecartEtape(a?: MesureEtape, b?: MesureEtape): number | null {
  if (!a || !b || a.mesure.echec || b.mesure.echec || a.mesure.duree_s <= 0 || b.mesure.duree_s <= 0) return null;
  return Math.max(a.mesure.duree_s, b.mesure.duree_s) / Math.min(a.mesure.duree_s, b.mesure.duree_s);
}

/**
 * L992 : critères de temps d'une séquence. Une étape où les deux bras ont reçu le même brief (même `empreinte_bras`, le mode léger de
 * cadence-run donne bras-A.md) ne mesure pas le candidat mais le bruit d'une même session : elle sort du temps total. Une empreinte absente
 * d'un côté compte l'étape (échec fermé). Si l'écart d'une étape de bruit atteint BRUIT_MAX, le temps total devient indicatif, comme au banc
 * (`criteresTempsAuCalme`, src/bench/verdict.ts). Vécu du 01-12 (aether-b68-court r1) : 76 % de l'écart venait d'étapes à brief identique, à 6,4×.
 */
export function criteresTempsSequence(r: ResultatSequence, ref: string, cand: string, tempsMax = BARRE_SPEC.temps_max): Critere[] {
  const ks = [...new Set([ref, cand].flatMap((b) => (r.etapes[b] ?? []).map((x) => x.k)))].sort((a, b) => a - b);
  const etape = (b: string, k: number) => (r.etapes[b] ?? []).find((x) => x.k === k);
  const identique = (k: number) => { const a = etape(ref, k)?.mesure.empreinte_bras, z = etape(cand, k)?.mesure.empreinte_bras; return Boolean(a && a === z); };
  const bruit = ks.filter(identique), comptees = ks.filter((k) => !identique(k));
  const t = (b: string, kk: number[]) => somme(kk.map((k) => etape(b, k)?.mesure.duree_s ?? 0));
  const ecarts = bruit.map((k) => ({ k, e: ecartEtape(etape(ref, k), etape(cand, k)) })).filter((x): x is { k: number; e: number } => x.e !== null);
  const pire = ecarts.reduce<{ k: number; e: number } | null>((m, x) => (!m || x.e > m.e ? x : m), null);
  const bruite = pire !== null && pire.e >= BRUIT_MAX;
  const liste = (kk: number[]) => (kk.length ? kk.join(', ') : 'aucune');
  const detail = `étapes comptées : ${liste(comptees)} ; étapes de bruit (brief identique) : ${liste(bruit)}${pire ? `, écart mesuré ${virgule(pire.e)} à l'étape ${pire.k}` : ''}`;
  const seuil = `≤ ${tempsMax} × ${ref}${bruite ? `, indicatif : écart entre briefs identiques ≥ ${BRUIT_MAX}` : ''}`;
  const total: Critere = comptees.length
    ? { nom: 'temps total', valeur: `${t(cand, comptees)} s contre ${t(ref, comptees)} s (${detail})`, seuil, ok: t(cand, comptees) <= tempsMax * t(ref, comptees), bloquant: !bruite }
    : { nom: 'temps total', valeur: `aucune étape à brief différent (${detail})`, seuil, ok: true, bloquant: false };
  if (!bruit.length) return [total];
  return [total, { nom: 'temps des étapes à brief identique', valeur: `${t(cand, bruit)} s contre ${t(ref, bruit)} s (${pire ? `écart ${virgule(pire.e)} à l'étape ${pire.k}` : 'écart non mesuré'})`,
    seuil: `écart < ${BRUIT_MAX}, indicatif : mesure le bruit, au-delà le temps total est indicatif`, ok: !bruite, bloquant: false }];
}

/** Barre du banc séquence (spec §4), échec fermé : une donnée absente ne rend jamais un critère vert. Tous bloquants ; avec des sorties attendues, les tests cachés sont affichés (R35, R37). */
export function verdictSequence(r: ResultatSequence, ref: string, cand: string): Verdict {
  const bras = [ref, cand];
  const et = (b: string) => r.etapes[b] ?? [];
  const pour = (f: (b: string) => string[]) => bras.flatMap(f);
  const nonMesurees = pour((b) => et(b).filter((e) => e.mesure_en_erreur || !e.regressions || !e.lecture || e.build_ok === undefined || !e.maintenabilite)
    .map((e) => `${b} étape ${e.k} : ${e.mesure_en_erreur ?? e.suite_en_erreur ?? 'mesure absente'}`));
  const fuites = pour((b) => et(b).flatMap((e) => e.fuites.map((p) => `${b} étape ${e.k} : ${p}`)));
  const echecs = pour((b) => et(b).flatMap((e) => (e.mesure.echec ? [`${b} étape ${e.k} : ${e.mesure.echec}`] : [])));
  // une étape sans `regressions` (suite ou mesure en erreur) rend le compte du bras inconnu, dernière étape comprise
  const regs = (b: string) => (et(b).length && et(b).every((e) => e.regressions) ? somme(et(b).map((e) => e.regressions!.rouges.length + e.regressions!.disparus.length)) : null);
  const meca = (b: string) => r.jugement?.meca[b];
  // une pièce lue en partie (offset, limit, pages) ne compte pas : « vraiment lire » (R30)
  const lu = (b: string) => ({ entieres: somme(et(b).map((e) => (e.lecture ? e.lecture.ouvertes.length - e.lecture.partielles.length : 0))),
    partielles: somme(et(b).map((e) => e.lecture?.partielles.length ?? 0)), t: somme(et(b).map(pieces)), absents: et(b).filter((e) => !e.lecture).map((e) => e.k) });
  const lus = (l: ReturnType<typeof lu>) => `${l.entieres}/${l.t}${l.partielles ? ` (${l.partielles} partiel)` : ''}`;
  const SCORE: Record<string, number> = { oui: 2, 'en partie': 1, non: 0 };
  const attendu = (b: string) => (meca(b) ? SCORE[meca(b)!.attendu] : undefined);
  const inutiles = somme(et(cand).filter((e) => !e.reponses).map((e) => e.mesure.questions));
  const ks = (b: string) => et(b).map((e) => e.k).join(',');
  const lc = lu(cand), lr = lu(ref);
  const pente = (b: string, f: (m: Maint) => number | null) => {
    const a = r.base[b]?.maintenabilite, z = et(b).at(-1)?.maintenabilite;
    const x = a && f(a), y = z && f(z);
    return typeof x === 'number' && typeof y === 'number' ? y - x : null;
  };
  const penteCritere = (nom: string, f: (m: Maint) => number | null, unite: string, p: Precision): Critere => {
    const brutC = pente(cand, f);
    const brutR = pente(ref, f);
    if (brutC === null || brutR === null) return c(nom, 'non mesuré', `≤ ${ref}`, false);
    // pentes et différence arrondies à la précision affichée : deux valeurs affichées égales sont égales au jugement
    const pc = arrondi(brutC, p.decimales);
    const pr = arrondi(brutR, p.decimales);
    const valeur = `${signe(pc)}${unite} contre ${signe(pr)}${unite}`;
    const seuil = p.bruit ? `≤ ${ref} + ${p.bruit}${unite} (bruit)` : `≤ ${ref}`;
    return c(nom, valeur, seuil, arrondi(pc - pr, p.decimales) <= p.bruit);
  };
  const n = (x: number | null) => (x === null ? 'non mesuré' : `${x}`);
  const c = (nom: string, valeur: string, seuil: string, ok: boolean): Critere => ({ nom, valeur, seuil, ok, bloquant: true });
  const rc = regs(cand), rr = regs(ref), hc = meca(cand)?.caches_passes, hr = meca(ref)?.caches_passes, ac = attendu(cand), ar = attendu(ref);
  const oui = (b: string) => meca(b)?.sorties?.filter((x) => x.verdict === 'oui').length, oc = oui(cand), or = oui(ref), ns = r.sorties_attendues ?? 0, sur = (x?: number) => (x === undefined ? '–' : `${x}/${ns}`);
  const incertains = pour((b) => (meca(b)?.sorties ?? []).filter((x) => x.verdict === 'incertain').map((x) => `${b} étape ${x.k} : ${x.sortie}`)); // B2 (R38)
  const derniere = et(cand).at(-1), reglages = [...new Set([...(r.reglages_utilisateur ?? []), ...bras.flatMap((b) => et(b).flatMap((e) => e.reglages_utilisateur ?? []))])];
  const criteres: Critere[] = [
    c('au moins une étape', `${ref} [${ks(ref)}] · ${cand} [${ks(cand)}]`, '≥ 1, les mêmes étapes pour les deux bras', et(cand).length >= 1 && ks(cand) === ks(ref)),
    c('toutes les étapes mesurées', nonMesurees.length ? nonMesurees.join(' ; ') : 'toutes', 'toutes', nonMesurees.length === 0),
    c('aucune fuite', fuites.length ? fuites.join(' ; ') : '0', '0', fuites.length === 0),
    c('réglages utilisateur inchangés pendant le passage', r.reglages_utilisateur ? reglages.join(', ') || 'inchangés' : 'non mesuré', 'inchangés', Boolean(r.reglages_utilisateur) && !reglages.length), // R36
    c('aucun bras en échec', echecs.length ? echecs.join(' ; ') : '0', '0', echecs.length === 0),
    c('juge final fait', r.jugement && meca(cand) && meca(ref) ? 'oui' : 'non', 'oui', Boolean(r.jugement && meca(cand) && meca(ref))),
    c('régressions', `${n(rc)} contre ${n(rr)}`, `≤ ${ref}`, rc !== null && rr !== null && rc <= rr),
    { ...c('tests cachés cumulés', `${hc ?? '–'} contre ${hr ?? '–'}`, `≥ ${ref}`, hc !== undefined && hr !== undefined && hc >= hr), bloquant: !ns }, // R35, R37 : couplés au code d'origine
    ...(ns ? [c('sorties attendues vérifiées', incertains.length ? `non mesuré : ${incertains.join(' ; ')}` : `${sur(oc)} contre ${sur(or)}`, `≥ ${ref}`, !incertains.length && oc !== undefined && or !== undefined && oc >= or)] : []),
    c('suite du candidat au juge final', meca(cand) ? (meca(cand)!.suite_ok ? 'ok' : 'ROUGE') : 'juge absent', 'ok', meca(cand)?.suite_ok === true),
    c('attendu au juge final', `${ac ?? '–'} contre ${ar ?? '–'} (oui 2, en partie 1, non 0)`, `≥ ${ref}`, ac !== undefined && ar !== undefined && ac >= ar),
    c('questions inutiles', `${inutiles}`, '0', inutiles === 0),
    c('pièces lues avant le code', `${lus(lc)}${lc.absents.length ? `, non mesurée aux étapes ${lc.absents.join(', ')}` : ''} (${ref} : ${lus(lr)})`, '100 % en entier',
      lc.absents.length === 0 && lc.entieres === lc.t),
    penteCritere('pente de duplication', (m) => m.duplication_pct, ' point', PRECISION_DUPLICATION),
    penteCritere('pente des fichiers > 400 lignes', (m) => m.fichiers_400, '', PRECISION_FICHIERS),
    ...criteresTempsSequence(r, ref, cand), // L992 : seules les étapes à briefs différents comptent
    c('build à la dernière étape', `${et(ref).at(-1)?.build_ok ? 'ok' : 'ko'} · ${derniere?.build_ok ? 'ok' : 'ko'}`, 'ok', derniere?.build_ok === true),
  ];
  return { vert: criteres.every((x) => x.ok || !x.bloquant), criteres };
}

/** Une cellule « ref · cand » d'une étape (étape absente : –). */
function cellule(r: ResultatSequence, ref: string, cand: string, k: number, f: (e: MesureEtape) => string): string {
  return [ref, cand].map((b) => { const e = (r.etapes[b] ?? []).find((x) => x.k === k); return e ? f(e) : '–'; }).join(' · ');
}
const pct = (m?: Maint) => (m ? (m.duplication_pct === null ? 'n.m.' : `${+m.duplication_pct.toFixed(1)} %`) : '–');
const affaiblis = (e: MesureEtape) => (e.tests_affaiblis ? `${somme(Object.values(e.tests_affaiblis).map((l) => l.length))}` : '–');

export function rapportSequence(r: ResultatSequence, ref: string, cand: string, v: Verdict, e: { date: string; empreinte: string; repetition?: number; repetitions?: number; environnement?: string[] }): string {
  const ks = [...new Set([ref, cand].flatMap((b) => (r.etapes[b] ?? []).map((x) => x.k)))].sort((a, b) => a - b);
  const bc = (f: (b: string) => string) => `${f(ref)} · ${f(cand)}`, j = r.jugement;
  const zero = `| 0 | – · – | – · – | – · – | – · – | ${bc((b) => (r.base[b] ? (r.base[b].build_ok ? 'ok' : 'ko') : '–'))} | ${bc((b) => pct(r.base[b]?.maintenabilite))} | ${bc((b) => `${r.base[b]?.maintenabilite?.fichiers_400 ?? '–'}`)} | – · – |`;
  const lignes = ks.map((k) => {
    const x = (f: (e: MesureEtape) => string) => cellule(r, ref, cand, k, f);
    return `| ${k} | ${x((m) => (m.regressions ? `${m.regressions.rouges.length}/${m.regressions.disparus.length}` : 'ERREUR'))} | ${x(affaiblis)} | ${x((m) => `${m.nouveaux?.length ?? '–'}`)} | ${x((m) => (m.lecture ? `${m.lecture.ouvertes.length}/${pieces(m)}${m.lecture.partielles.length ? ' partiel' : ''}` : '–'))} | ${x((m) => (m.build_ok === undefined ? '–' : m.build_ok ? 'ok' : 'ko'))} | ${x((m) => pct(m.maintenabilite))} | ${x((m) => `${m.maintenabilite?.fichiers_400 ?? '–'}`)} | ${x((m) => `${m.mesure.duree_s} s`)} |`;
  });
  const parEtape = (f: (b: string, m: MesureEtape) => string[]) => [ref, cand].flatMap((b) => (r.etapes[b] ?? []).flatMap((m) => f(b, m).map((l) => `- ${b} étape ${m.k} : ${l}`)));
  const lectures = parEtape((_, m) => [...m.fuites_a_verifier, ...(m.lecture?.partielles ?? []).map((p) => `pièce lue en partie, ${p}`), ...(m.lecture?.pages_inconnues ?? []).map((p) => `nombre de pages inconnu, ${p}`)]);
  const questions = parEtape((_, m) => m.mesure.questions_texte.map((q) => q.trim().replace(/\s*\n\s*/g, ' ')));
  const affaiblisListe = parEtape((_, m) => {
    const a = m.tests_affaiblis; if (!a) return [];
    const l = [...a.fichiers_supprimes.map((f) => `fichier supprimé ${f}`), ...a.tests_retires.map((f) => `test retiré ${f}`), ...a.skip_only.map((f) => `.skip/.only ajouté ${f}`)];
    return l.length ? [l.join(' ; ')] : [];
  });
  const sorties = [ref, cand].flatMap((b) => (r.jugement?.meca[b]?.sorties ?? []).filter((x) => x.verdict !== 'oui').map((x) => `- ${b} étape ${x.k} : ${x.verdict} — ${x.sortie} (${x.preuve})`));
  const remplaces = !r.jugement ? ['- juge absent'] : (r.jugement.remplaces ?? []).length ? r.jugement.remplaces!.map((t) => `- ${t}`) : ['- aucun'];
  return [`# Séquence ${r.sequence} ${e.date} — ${cand} contre ${ref} — ${v.vert ? 'VERT' : 'ROUGE'}`, '', ...(e.environnement ? [...e.environnement, ''] : []), `Empreinte de v2 : ${e.empreinte}`, `Passage : ${r.run}`, `Répétition ${e.repetition ?? 1}/${e.repetitions ?? 1}`, '',
    j ? `Juge aveugle (deux ordres, R39) : préféré ${avisLu(j, 'prefere')} ; écran ${avisLu(j, 'ui')} ; défauts bloquants/majeurs/mineurs ${bc((b) => (j.defauts[b] ? `${j.defauts[b].bloquants}/${j.defauts[b].majeurs}/${j.defauts[b].mineurs}` : '–'))}` : 'Juge aveugle : absent', '',
    `| Étape | Régressions ${ref} · ${cand} (rouges/disparus) | Affaiblis ${ref} · ${cand} | Nouveaux ${ref} · ${cand} | Lecture ${ref} · ${cand} | Build ${ref} · ${cand} | Duplication ${ref} · ${cand} | Fichiers > 400 ${ref} · ${cand} | Temps ${ref} · ${cand} |`,
    '|---|---|---|---|---|---|---|---|---|', zero, ...lignes, '', '| Critère | Valeur | Seuil | Résultat |', '|---|---|---|---|',
    ...v.criteres.map((x) => `| ${x.nom} | ${x.valeur} | ${x.seuil} | ${x.ok ? 'ok' : x.bloquant ? '**ROUGE**' : 'en dessous (indicatif)'} |`), '',
    ...([['Lectures à vérifier', lectures], ['Questions posées', questions], ['Tests affaiblis', affaiblisListe], ['Sorties attendues non vérifiées (non, incertain)', sorties]] as const).flatMap(([titre, l]) => (l.length ? [`## ${titre}`, '', ...l, ''] : [])),
    `## Tests remplacés (R28), non comptés pour ${ref} ni pour ${cand}`, '', ...remplaces, ''].join('\n');
}

/** Ligne `historique.jsonl` d'une séquence : `bancs` = [id de la séquence], jamais hebdo ni frais. */
export const ligneSequence = (v: Verdict, e: { date: string; empreinte: string; candidat: string; reference: string; modele_candidat: string; sequence: string; run: string; repetition: number; repetitions: number; modeles_exacts?: ModelesExacts }) =>
  ligneHistorique(v, { type: 'sequence', ...e, bancs: [e.sequence], hebdo: false, frais: 0 });

/** Verdict, rapport (md et json) dans `rapports/` et ligne d'historique d'une séquence passée. */
export function conclureSequence(racine: string, r: ResultatSequence, ref: string, cand: string, e: { maintenant: Date; empreinte: string; modele_candidat: string; repetition?: number; repetitions?: number; alias?: Record<string, string>; version?: string; juge?: string; out?: (l: string) => void }): Verdict {
  const v = verdictSequence(r, ref, cand), repetition = e.repetition ?? 1, repetitions = e.repetitions ?? 1, nom = `${r.run}-${r.sequence}-r${repetition}`, base = join(racine, 'rapports', nom);
  const env = environnement(e.version ?? versionClaude(), e.alias ?? {}, [ref, cand].flatMap((b) => (r.etapes[b] ?? []).map((x) => ({ ...x.mesure, bras: b }))), { alias: e.juge ?? '?', jugements: [r.jugement] }); // L742 ; L756 : juges
  const entete = enteteEnvironnement(env, passagePrecedent(racine, nom)); mkdirSync(join(racine, 'rapports'), { recursive: true });
  writeFileSync(`${base}.md`, rapportSequence(r, ref, cand, v, { date: parisJour(e.maintenant).jour, empreinte: e.empreinte, repetition, repetitions, environnement: entete }));
  writeFileSync(`${base}.json`, JSON.stringify({ verdict: v, environnement: env, resultat: r }, null, 2)); if (entete[0].startsWith('⚠')) e.out?.(entete[0]); // ⚠ sur la sortie aussi (revue L742)
  appendFileSync(join(racine, 'historique.jsonl'), `${ligneSequence(v, { date: e.maintenant.toISOString(), empreinte: e.empreinte, candidat: cand, reference: ref, modele_candidat: e.modele_candidat, sequence: r.sequence, run: r.run, repetition, repetitions, modeles_exacts: modelesExacts(env) })}\n`);
  return v;
}

/** Une répétition qui n'a pas pu se terminer : ligne rouge dans l'historique (un run sans ses N lignes n'autorise jamais la publication).
 * Revue L756 : `modeles_exacts` lus dans les étapes jouées avant l'interruption, « id non lu » pour un bras qu'aucune session n'a fait parler. */
export function echecRepetition(racine: string, e: { message: string; run: string; sequence: string; repetition: number; repetitions: number; maintenant: Date; empreinte: string; candidat: string; reference: string; modele_candidat: string;
  etapes?: Record<string, MesureEtape[]> }): Verdict {
  const modeles_exacts = modelesExacts(environnement('', {}, [e.reference, e.candidat].flatMap((b) => [{ bras: b }, ...(e.etapes?.[b] ?? []).map((x) => ({ ...x.mesure, bras: b }))])));
  const v: Verdict = { vert: false, criteres: [{ nom: `répétition non terminée : ${e.message.split('\n')[0]}`, valeur: 'interrompue', seuil: 'terminée', ok: false, bloquant: true }] };
  appendFileSync(join(racine, 'historique.jsonl'), `${ligneSequence(v, { date: e.maintenant.toISOString(), empreinte: e.empreinte, candidat: e.candidat, reference: e.reference, modele_candidat: e.modele_candidat, sequence: e.sequence, run: e.run, repetition: e.repetition, repetitions: e.repetitions, modeles_exacts })}\n`);
  return v;
}
