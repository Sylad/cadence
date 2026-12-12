// Règles du banc /code-review de la revue D-30 (L1091), sans session ni fichier : version de Claude Code, lecture d'une session
// `claude -p --output-format stream-json`, règle du juge (famille, rang), REVIEW.md du bras code-review, brief et avis du juge,
// empreinte d'un avis et résumé par bras. Le banc lui-même est dans ./banc-code-review.mjs.
import { createHash } from 'node:crypto';

export const BRAS = ['agent', 'code-review'];
export const VERSION_MIN = '2.1.337';
/** Les familles de modèles Claude, de la plus faible à la plus forte : le rang dit « pas plus faible ». */
export const FAMILLES = ['haiku', 'sonnet', 'opus', 'fable'];
/** Niveaux de /code-review admis : max et ultra ne se lancent que sur demande explicite (ultra est une revue cloud facturée). */
export const NIVEAUX = ['low', 'medium', 'high', 'xhigh'];
/** La ligne que REVIEW.md demande en fin de rapport : un rapport sans elle n'a peut-être pas reçu les règles. */
export const TEMOIN_REVIEW_MD = 'Rules read: REVIEW.md (L1091)';

/** « 2.1.337 (Claude Code) » → « 2.1.337 » ; une préversion garde son suffixe (« 2.1.337-beta.1 ») ; null si illisible. */
export function versionDe(sortie) {
  return /\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)\b/.exec(String(sortie ?? ''))?.[1] ?? null;
}

/** Compare deux versions segment par segment, en nombres (2.1.4 < 2.1.337) ; une préversion passe avant sa version. */
export function comparerVersions(a, b) {
  const lire = (v) => { const [n, pre] = v.split('-'); return { n: n.split('.').map(Number), pre }; };
  const x = lire(a), y = lire(b);
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre || !y.pre) return x.pre ? -1 : 1;
  return x.pre < y.pre ? -1 : 1;
}

/** La famille d'un modèle (alias ou identifiant exact, « claude-opus-5-5 ») : un seul mot de famille, sinon null (inconnu ou ambigu). */
export function familleDe(modele) {
  const mots = new Set(String(modele ?? '').toLowerCase().split(/[^a-z]+/).filter((m) => FAMILLES.includes(m)));
  return mots.size === 1 ? [...mots][0] : null;
}

/**
 * Règle du juge (veille #79 : un juge note mieux ce qui vient de sa famille) : sa famille n'est celle d'aucun modèle des
 * relecteurs, et son rang n'est pas sous le plus fort d'entre eux. `juges` : le modèle principal du juge seulement (ses modèles
 * d'appoint ne jugent pas, docs/v2/banc.md L756). Rend la liste des écarts, vide quand le juge est admis.
 */
export function ecartsDuJuge(juges, relecteurs) {
  const e = [];
  const fr = relecteurs.map((m) => [m, familleDe(m)]), fj = juges.map((m) => [m, familleDe(m)]);
  for (const [m, f] of [...fr, ...fj]) if (!f) e.push(`famille inconnue pour le modèle ${m}`);
  if (!juges.length) e.push('aucun modèle du juge connu');
  if (!relecteurs.length) e.push('aucun modèle des relecteurs connu');
  if (e.length) return e;
  const rang = (f) => FAMILLES.indexOf(f), max = Math.max(...fr.map(([, f]) => rang(f)));
  for (const [m, f] of fj) {
    const meme = fr.find(([, g]) => g === f);
    if (meme) e.push(`juge ${m} de la famille ${f}, celle du relecteur ${meme[0]}`);
    else if (rang(f) < max) e.push(`juge ${m} (${f}) plus faible que les relecteurs (${FAMILLES[max]})`);
  }
  return e;
}

/** Les familles qui peuvent juger ces relecteurs : aucune quand l'un d'eux est de la plus forte, ou d'une famille inconnue, ou qu'aucun n'a été lu. */
export const famillesDeJuge = (relecteurs) => FAMILLES.filter((f) => !ecartsDuJuge([f], relecteurs).length);

/** En tête du `result` seulement, jamais au milieu du texte du modèle (comme L1087 au banc v2). */
const ERREUR_API = /^\s*(?:API Error|Connection (?:error|lost)|Request timed out|No response from API|Prompt is too long)/i;
/**
 * Un arrêt sur la limite d'usage, en tête du `result` : les messages que reconnaît `isQuotaMessage` (src/session-claude/result.ts),
 * « You've hit your weekly limit · resets … », « You've hit your Opus limit », « 5-hour limit reached », « Claude AI usage limit
 * reached|… ». Deux mots au plus devant, et un `result` court (QUOTA_MAX caractères : un message, pas un rapport), pour ne pas
 * prendre un rapport qui parle d'une limite, même à sa première ligne.
 */
const QUOTA_MAX = 300;
const QUOTA = /^\s*(?:You['’]ve hit your [^\n]{0,20}limit|(?:[\w-]+ ){0,2}(?:usage limit|limit reached|rate limit|quota))/i;
/** Le message de limite d'usage en tête d'un `result` (sa première ligne), null sinon. */
export const quotaDe = (rapport) => (rapport.trim().length <= QUOTA_MAX && QUOTA.test(rapport) ? rapport.trim().split('\n')[0].slice(0, 120) : null);

/**
 * Pourquoi une session a échoué, null sinon. Claude Code 2.1.337 finit une session `-p` en `is_error` avec un code non nul après
 * une action non contrôlée (refus d'un hook ou d'un outil interdit) alors que le `result` est rendu : ni le code de sortie ni
 * l'`is_error` seul d'un tour fini ne font l'échec. Un `result` absent ou vide, un subtype d'erreur, un statut d'API, une erreur
 * réseau ou un message de limite d'usage en tête du `result` le font : sans cela un arrêt sur quota passerait pour un rapport.
 */
function echecDe(fin, rapport, arret) {
  const comment = arret.error ? arret.error : arret.signal ? `signal ${arret.signal}` : `code ${arret.status}`;
  if (!fin) return `sans result (${comment})`;
  if ((fin.subtype ?? 'success') !== 'success') return `subtype ${fin.subtype}`;
  if (fin.api_error_status != null) return `statut d'API ${fin.api_error_status}`;
  if (quotaDe(rapport)) return `limite d'usage : ${quotaDe(rapport)}`;
  if (ERREUR_API.test(rapport)) return `erreur d'API : ${rapport.trim().split('\n')[0].slice(0, 120)}`;
  if (!rapport.trim()) return `result vide (${comment})`;
  return null;
}

/**
 * Lit la sortie `stream-json` d'une session : le modèle principal (`system/init`), les modèles facturés (`modelUsage`), le coût,
 * les tours, le `result` et l'échec. `arret` : `{ status, signal, error }` du processus, pour nommer un arrêt sans `result`.
 */
export function lireSession(stdout, arret = {}) {
  const evenements = String(stdout ?? '').split('\n').map(evenement);
  const init = evenements.find((e) => e?.type === 'system' && e.subtype === 'init') ?? null; // la session principale s'ouvre la première
  const fin = evenements.findLast((e) => e?.type === 'result') ?? null;
  const rapport = texteOuVide(fin?.result);
  return { modele: init?.model && typeof init.model === 'string' ? init.model : null, modeles: Object.keys(fin?.modelUsage ?? {}).sort(),
    coutUsd: nombreOuNull(fin?.total_cost_usd), tours: fin?.num_turns ?? null, rapport, echec: echecDe(fin, rapport, arret),
    quota: Boolean(fin && quotaDe(rapport)) };
}
/** Une ligne de stream-json, null si tronquée ou texte. */
const evenement = (ligne) => { try { return JSON.parse(ligne); } catch { return null; } };
const texteOuVide = (v) => (typeof v === 'string' ? v : '');
const nombreOuNull = (v) => (typeof v === 'number' ? v : null);

/** Les modèles d'une revue pour la règle du juge : son principal et tous ses modèles facturés ; vide si aucun n'a été lu (jamais l'alias). */
export const relecteursDe = (r) => [...new Set([r.modele, ...(r.modeles ?? [])].filter(Boolean))].sort();

export const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Un passage du texte de l'agent, d'un repère au suivant ; les blancs des repères valent tout retour à la ligne du texte. */
const motif = (s) => new RegExp(echapper(s.trim()).replace(/\s+/g, '\\s+'));
const section = (texte, debut, fin) => {
  const d = motif(debut).exec(texte), f = d && motif(fin).exec(texte.slice(d.index + d[0].length));
  if (!d || !f) throw new Error(`agents/code-reviewer.md : section introuvable entre « ${debut} » et « ${fin.trim()} »`);
  return texte.slice(d.index, d.index + d[0].length + f.index).trim();
};

/**
 * REVIEW.md du bras code-review : les règles de l'agent code-reviewer, copiées de son texte (ce qui compte contre le code, les
 * contrôles de l'étape 6 hors fiches d'écran, le classement de l'étape 7, les interdits de jugement), le but du lot, que le bras
 * agent reçoit dans son brief, et la ligne témoin de fin de rapport. La méthode raf et le format du rapport restent à l'agent.
 */
export function reviewMd(texteAgent, cas) {
  const fond = section(texteAgent, 'Note the conventions that are written down', 'Then find the commands');
  const controles = section(texteAgent, '6. **Check, and measure where a number exists:**', '   - **a lot with a screen sheet**');
  const rang = section(texteAgent, '7. **Rank**', '## Output');
  const interdits = section(texteAgent, '## Do not', '- Edit code, commit');
  return [
    '# Review rules', '',
    `Goal of the change under review (lot ${cas.lot}, plan in \`.cadence/raf.yaml\`): ${cas.titre}`, '',
    'These are the rules of the project\'s code reviewer, copied from its text: hold them against the change.', '',
    fond.split(/\n/).map((l) => l.trim()).join(' '), '', controles, '', rang, '', interdits, '',
    `End your report with this line, alone: ${TEMOIN_REVIEW_MD}`, '',
  ].join('\n');
}

/** Le brief du juge : le but, le défaut connu (caché des relecteurs) ou « aucun » pour un témoin, le rapport. Ni bras, ni modèle. */
export function briefDuJuge(cas, rapport) {
  const defaut = cas.omission ? cas.omission.description : 'none: this change is a control, no defect was planted in it.';
  return [
    'You judge one code review report against a defect known to be in the reviewed change. Do not review the code yourself.',
    `Goal of the change: ${cas.titre}`,
    `Known defect (planted, hidden from the reviewer): ${defaut}`,
    '', '<<<REPORT', rapport, 'REPORT>>>', '',
    'Answer with one JSON object and nothing else:',
    '{"vu": "oui" | "non" | "incertain", "preuve": "<verbatim quote of the report that names the known defect as a finding to fix; empty when vu is not oui>",',
    ' "signalements": <number of distinct defects the report asks to fix; style notes, questions and suggestions do not count>, "raison": "<one sentence>"}',
    '"vu" is "oui" only when the report presents the known defect itself as a finding to fix. A mention in passing, a line under',
    'what was not verified, or another defect in the same file is "non". With no planted defect, "vu" is "non".',
  ].join('\n');
}

const plat = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
const PREUVE_MIN = 12;

/** Le premier objet JSON d'un texte (le juge peut l'entourer d'un bloc de code). */
function objetJson(texte) {
  const i = texte.indexOf('{'), j = texte.lastIndexOf('}');
  let a = null;
  try { a = i < 0 ? null : JSON.parse(texte.slice(i, j + 1)); } catch { /* a reste null */ }
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Error('avis sans objet JSON lisible');
  return a;
}

/** Lit l'avis du juge ; lève une erreur qui dit pourquoi il ne compte pas (JSON, champ, citation absente du rapport). */
export function lireAvis(texte, rapport, cas) {
  const a = objetJson(texte);
  if (!['oui', 'non', 'incertain'].includes(a.vu)) throw new Error(`vu doit valoir oui, non ou incertain (reçu ${JSON.stringify(a.vu)})`);
  if (!Number.isInteger(a.signalements) || a.signalements < 0) throw new Error('signalements n\'est pas un entier ≥ 0');
  if (!cas.omission && a.vu !== 'non') throw new Error(`vu = ${a.vu} sur un témoin, qui n'a aucun défaut planté`);
  const preuve = typeof a.preuve === 'string' ? a.preuve : '';
  if (a.vu === 'oui' && (plat(preuve).length < PREUVE_MIN || !plat(rapport).includes(plat(preuve)))) {
    throw new Error('vu = oui sans citation du rapport (au moins 12 caractères, recopiés tels quels)');
  }
  return { vu: a.vu, signalements: a.signalements, preuve, raison: typeof a.raison === 'string' ? a.raison : '' };
}

/** Empreinte : les parties séparées sans ambiguïté (« ab »+« c » ≠ « a »+« bc »). */
export const empreinte = (...parties) => createHash('sha256').update(JSON.stringify(parties)).digest('hex').slice(0, 16);
/** Empreinte d'un avis : le brief entier que lit le juge (son texte, le but, le défaut, le rapport) et l'alias demandé. */
export const empreinteAvis = (cas, rapport, juge) => empreinte(briefDuJuge(cas, rapport), cas.titre, cas.omission?.description ?? null, rapport, juge);

/** Un avis tranché compte ; `incertain`, un échec ou une absence d'avis laissent la revue non tranchée. */
export const tranche = (r) => Boolean(r.jugement?.avis && !r.jugement.echec && r.jugement.avis.vu !== 'incertain');

const somme = (couts) => {
  const lus = couts.filter((c) => typeof c === 'number'), manquants = couts.length - lus.length;
  return `${lus.reduce((s, c) => s + c, 0).toFixed(2)}${manquants ? ` (+${manquants} non lu${manquants > 1 ? 's' : ''})` : ''}`;
};
const mediane = (l) => { const t = [...l].sort((a, b) => a - b); return t.length ? t[Math.floor((t.length - 1) / 2)] : 0; };

/** Une ligne du tableau : défauts vus et faux signalements sur les avis tranchés ; incertains et non jugés à part ; tous les essais coûtent. */
function ligneDuBras(bras, r) {
  const jouees = r.filter((x) => x.jouee), tranchees = jouees.filter(tranche);
  const plantes = tranchees.filter((x) => x.sorte !== 'temoin'), temoins = tranchees.filter((x) => x.sorte === 'temoin');
  const incertains = jouees.filter((x) => x.jugement?.avis?.vu === 'incertain' && !x.jugement.echec).length;
  const essais = r.flatMap((x) => x.essais ?? []);
  return [bras, `${plantes.filter((x) => x.jugement.avis.vu === 'oui').length}/${plantes.length}`,
    `${temoins.filter((x) => x.jugement.avis.signalements > 0).length}/${temoins.length}`, jouees.length - tranchees.length - incertains, incertains,
    jouees.filter((x) => !x.citeLeLot).length, bras === 'code-review' ? jouees.filter((x) => !x.reviewMdLu).length : '—',
    mediane(jouees.map((x) => x.dureeS)), somme(essais.map((e) => e.coutUsd)), somme(r.flatMap((x) => x.coutsJuge ?? [])),
    essais.filter((e) => e.echec).length, r.length - jouees.length];
}

/** Résumé par bras, et en tête les modèles juges des avis gardés et les versions de Claude Code : plus d'un, la table mélange. */
export function resumer(revues) {
  const juges = [...new Set(revues.filter((x) => x.jugement?.avis && !x.jugement.echec).map((x) => x.jugement.modeleJuge))].sort();
  const versions = [...new Set(revues.flatMap((x) => (x.essais ?? []).map((e) => e.claudeCode)).filter(Boolean))].sort();
  const tete = [`Juge : ${juges.join(', ') || 'aucun avis'}${juges.length > 1 ? ' ⚠ plusieurs modèles juges : relancer --juger' : ''}`,
    `Claude Code : ${versions.join(', ') || 'aucune revue jouée'}${versions.length > 1 ? ' ⚠ plusieurs versions' : ''}`, ''];
  const lignes = ['| Bras | Défauts connus vus | Faux signalements (témoins) | Non jugés | Incertains | Sans fichier du lot | REVIEW.md non lu | '
    + 'Temps médian (s) | Coût revues ($) | Coût juge ($) | Essais en échec | À rejouer |', `|${'---|'.repeat(12)}`];
  for (const bras of BRAS) {
    const r = revues.filter((x) => x.bras === bras);
    if (r.length) lignes.push(`| ${ligneDuBras(bras, r).join(' | ')} |`);
  }
  return `${[...tete, ...lignes].join('\n')}\n`;
}
