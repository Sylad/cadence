// Les cinq causes de l'échec de la V1 (docs/v2/2026-11-07-cadence-2-design.md, §0), une ligne chacune au bilan du banc (L919, D-41).
// Vécu 27-11 : Sylvain veut vérifier au re-test de la V2 que les causes C1–C5 sont réglées ; la revue D-30 lit ces lignes sans calcul à la main.
// Ce qui est lu : les états de `cadence run` (`.cadence-run/*.json` à côté des dépôts) dont le départ tombe dans la fenêtre du bilan, et, pour C4,
// l'historique git de v2/ (lignes ajoutées et retirées, v2/options.json au début de la fenêtre). Rien n'est écrit.
// JavaScript sans dépendance hors de v2/src, comme scripts/commandes-du-brief.mjs : les règles anti-rechute de v2 (C1) y bannissent le vocabulaire
// des fiches, que la ligne C1 doit pourtant reconnaître dans les verdicts de revue et les portes rouges.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Un rouge ou un verdict qui parle d'une fiche figée (fiche d'écran, `cadence spec check`, tests scellés ou d'acceptation) : écart à une fiche. */
export const ECART_FICHE = /\bfiches?\b|spec check|scell|\bseal|acceptation|acceptance|golden/i;
/** Même règle que nonConforme (v2/src/run/escalade.ts) : le verdict COMMENCE par « non conforme » / « not compliant ». */
const NON_CONFORME = /^[^\p{L}\p{N}]*(?:non[\s-]*conforme|not\s+compliant|non[\s-]*compliant)/iu;
const nonConforme = (v) => typeof v === 'string' && NON_CONFORME.test(v);
/** Les deux portes du design (§2, C3) : ciblée par le responsable, complète à l'intégration. Au-delà, le run empile. */
export const PORTES_MAX = 2;
/** Ce que la V1 mesurait (design §0) : rappelé en bout de ligne, avec ce que vise la V2. */
export const V1 = {
  C1: 'V1 : 13 lots rendus pour verrou en 30 j ; visé : 0 pour une fiche',
  C2: 'V1 : sessions Sonnet successives par lot ; visé : 1 session Opus par lot',
  C3: 'V1 : 24 min de porte pour 4 min de travail, porte « fin de lot » à 0 rouge ; visé : 2 portes au plus par run',
  C4: 'V1 : src de 6 400 à 39 300 lignes en un mois, 27 options ; visé : aucune option sans rapport de banc',
  C5: 'V1 : 12 interventions sur 8 demandes ; visé : 0 hors vraie question',
};

const fr = (x, d = 1) => x.toFixed(d).replace('.', ',');
const heures = (s) => `${fr(s / 3600)} h`;
const somme = (l, f) => l.reduce((n, x) => n + f(x), 0);
const dans = (r, depuis, jusqua) => { const t = Date.parse(r.debut); return t >= depuis.getTime() && t <= jusqua.getTime(); };
/** Le lot d'un run : dépôt et lot du plan ; un run sans lot est sa propre demande. */
export const cleLot = (r) => `${basename(String(r.repo ?? '?'))} ${r.lot ?? `run ${r.id}`}`;
const grouper = (runs) => runs.reduce((m, r) => m.set(cleLot(r), [...(m.get(cleLot(r)) ?? []), r]), new Map());

/** Le lot a-t-il été rendu, et pourquoi : « fiche » (revue non conforme ou porte rouge qui en parle), « demande » (autre revue non conforme), ou null. */
function renduPour(runs) {
  const revues = runs.flatMap((r) => [r.revue, r.revue_ux]).filter((x) => x && nonConforme(x.verdict)).map((x) => x.verdict);
  const rouges = runs.flatMap((r) => (r.corrections ?? []).map((c) => String(c.rouge ?? '')));
  if ([...revues, ...rouges].some((x) => ECART_FICHE.test(x))) return 'fiche';
  return revues.length ? 'demande' : null;
}

/** C1 : lots rendus pour écart à une fiche contre lots rendus pour écart à la demande. */
export function ligneC1(lots) {
  const pour = [...lots.values()].map(renduPour), n = (k) => pour.filter((x) => x === k).length;
  return `- C1 conformité à une fiche figée : ${n('fiche')} lot(s) rendu(s) pour écart à une fiche contre ${n('demande')} pour écart à la demande,`
    + ` sur ${lots.size} lot(s) — ${V1.C1}`;
}

/** C2 : sessions qui codent par lot (ids de session distincts des runs qui ont joué au moins une passe) et le modèle de chaque passe. */
export function ligneC2(lots) {
  const parLot = [...lots].map(([k, runs]) => [k, new Set(runs.filter((r) => r.passes?.length).map((r) => r.session || r.id)).size]);
  const n = (f) => parLot.filter(([, x]) => f(x)).length, max = parLot.reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0]);
  const modeles = {};
  for (const p of [...lots.values()].flat().flatMap((r) => r.passes ?? [])) modeles[p.modele ?? '?'] = (modeles[p.modele ?? '?'] ?? 0) + 1;
  const m = Object.entries(modeles).sort((a, b) => b[1] - a[1]).map(([k, x]) => `${k} ${x}`).join(', ') || 'aucune';
  return `- C2 contexte découpé : sessions qui codent par lot : 1 pour ${n((x) => x === 1)} lot(s), 2 pour ${n((x) => x === 2)},`
    + ` 3 ou plus pour ${n((x) => x >= 3)}${max[1] > 1 ? ` (au plus ${max[1]} : ${max[0]})` : ''} ; passes par modèle : ${m} — ${V1.C2}`;
}

const dureePortes = (portes) => somme(portes, (p) => Number(p.duree_s) || 0);
/** Portes d'une portée, et combien rouges ; « sans rouge » : une portée qui n'attrape rien (la porte « fin de lot » de la V1). */
function portee(portes, ciblee) {
  const l = portes.filter((p) => !!p.ciblee === ciblee), r = l.filter((p) => !p.ok).length;
  return `${l.length} ${ciblee ? 'ciblée(s)' : 'complète(s)'} dont ${r} rouge(s)${l.length && !r ? ' (sans rouge)' : ''}`;
}

/** Temps de travail d'un run : la somme de ses tronçons de travail (`travail`, noté par cadence run depuis la revue de L919), sans l'attente du lead
 * entre une fin et un --reponse, ni ce qui suit la dernière fin (--clore, réécriture de l'état) ; null pour un état d'avant, qui ne les note pas. */
export function tempsTravail(r) {
  if (!Array.isArray(r.travail)) return null;
  return somme(r.travail, (x) => Math.max(0, (Date.parse(x.fin) - Date.parse(x.debut)) / 1000) || 0);
}

/** C3 : temps de porte contre temps de travail (tronçons de travail du run moins ses portes), portes rouges par portée, runs à plus de PORTES_MAX portes. */
export function ligneC3(runs) {
  const portes = runs.flatMap((r) => r.portes ?? []), avecPortes = runs.filter((r) => r.portes?.length);
  const mesures = avecPortes.filter((r) => tempsTravail(r) !== null);
  const porte = dureePortes(mesures.flatMap((r) => r.portes));
  const travail = somme(mesures, (r) => Math.max(0, tempsTravail(r) - dureePortes(r.portes)));
  const rapport = travail > 0 ? `${heures(travail)} de travail (${fr(porte / travail, 2)} h de porte par heure de travail)` : 'un travail non mesuré';
  const notes = mesures.length < avecPortes.length ? ` (travail noté sur ${mesures.length} run(s) à porte sur ${avecPortes.length}, noté depuis la revue de L919)` : '';
  const empiles = runs.filter((r) => (r.portes?.length ?? 0) > PORTES_MAX).length;
  return `- C3 portes empilées : ${portes.length} porte(s) jouée(s) : ${portee(portes, true)}, ${portee(portes, false)} ;`
    + ` temps de porte ${heures(porte)} pour ${rapport}${notes} ; runs à plus de ${PORTES_MAX} portes : ${empiles} — ${V1.C3}`;
}

/** C4 : lignes de v2/ ajoutées et retirées sur la fenêtre, options ajoutées à v2/options.json sans rapport de banc (hors docs/v2/mesures/). */
export function ligneC4(c4) {
  if (!c4) return `- C4 mécanismes sans mesure : non mesuré (historique git de v2/ illisible) — ${V1.C4}`;
  const sansBanc = c4.optionsAjoutees.filter(([, j]) => !/(^|\/)mesures\/|rapports\//.test(String(j)));
  return `- C4 mécanismes sans mesure : v2/ +${c4.ajoutees} −${c4.retirees} lignes sur la fenêtre (${c4.lignes} aujourd'hui, budget ${c4.budget}) ;`
    + ` options ajoutées : ${c4.optionsAjoutees.length}, dont ${sansBanc.length} sans rapport de banc`
    + `${sansBanc.length ? ` (${sansBanc.map(([o]) => o).join(', ')})` : ''} — ${V1.C4}`;
}

/** Les gestes du lead : relances (runs du lot au-delà du premier), réponses (`--reponse`, notées depuis L919), clôtures (`--clore`). */
function gestes(lots) {
  const runs = [...lots.values()].flat(), notes = runs.filter((r) => Array.isArray(r.reponses)), reponses = notes.flatMap((r) => r.reponses);
  const questions = reponses.filter((x) => x?.etat === 'attente').length;
  return { relances: somme([...lots.values()], (rs) => rs.length - 1), reponses: reponses.length - questions, questions,
    clotures: runs.filter((r) => r.clos).length, notes: notes.length, runs: runs.length };
}

/** C5 : gestes du lead par lot, les vraies questions à part. */
export function ligneC5(lots) {
  const g = gestes(lots), total = g.relances + g.reponses + g.clotures, par = lots.size ? fr(total / lots.size, 2) : 'n/d';
  return `- C5 lead qui rattrape la machine : ${total} geste(s) du lead sur ${lots.size} lot(s) (${par} par lot : relances ${g.relances},`
    + ` réponses hors question ${g.reponses}, clôtures ${g.clotures}) ; vraies questions à Sylvain : ${g.questions}`
    + `${g.notes < g.runs ? ` ; réponses notées sur ${g.notes} run(s) sur ${g.runs} (notées depuis L919)` : ''} — ${V1.C5}`;
}

/** Les lignes de la section : `runs` (tous les états lus), la fenêtre du bilan, et ce que git dit de v2/ (null : illisible). */
export function lignesCausesV1({ runs, depuis, jusqua, c4 }) {
  const fenetre = runs.filter((r) => dans(r, depuis, jusqua)), lots = grouper(fenetre);
  return ['', `Les 5 causes de l'échec de la V1 (L919, D-41) : ${fenetre.length} run(s) de cadence run, ${lots.size} lot(s), sur la fenêtre`,
    ligneC1(lots), ligneC2(lots), ligneC3(fenetre), ligneC4(c4), ligneC5(lots)];
}

const estEtat = (e) => !!e && typeof e === 'object' && typeof e.id === 'string' && typeof e.debut === 'string' && typeof e.etat === 'string';
/** Les états de `cadence run` d'un dossier de runs (`.cadence-run/`) ; un fichier illisible ou qui n'est pas un état est ignoré. La date du fichier
 * n'est pas lue : --clore ou un --reponse tardif la repoussent (revue L919), le temps de travail vient des tronçons notés (`travail`). */
export function lireRuns(dossier) {
  if (!existsSync(dossier)) return [];
  return readdirSync(dossier).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try {
      const e = JSON.parse(readFileSync(join(dossier, f), 'utf8'));
      return estEtat(e) ? [e] : [];
    } catch { return []; }
  });
}

const git = (repo, args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
const compte = (f) => /\.(ts|mjs)$/.test(f) && !f.endsWith('.d.ts'); // même règle que v2/test/budget.test.ts
function lignesDe(d) {
  if (!existsSync(d)) return 0;
  return readdirSync(d).reduce((n, e) => {
    const p = join(d, e);
    if (statSync(p).isDirectory()) return n + lignesDe(p);
    return n + (compte(e) ? readFileSync(p, 'utf8').split('\n').length : 0);
  }, 0);
}
/** Lignes ajoutées et retirées de v2/src et v2/hooks depuis le commit `debut`. */
function numstat(repo, debut) {
  let ajoutees = 0, retirees = 0;
  for (const l of git(repo, ['diff', '--numstat', debut, '--', 'v2/src', 'v2/hooks']).split('\n')) {
    const [a, r, f] = l.split('\t');
    if (f && compte(f) && /^\d+$/.test(a)) { ajoutees += Number(a); retirees += Number(r); }
  }
  return { ajoutees, retirees };
}
const options = (lire) => { try { return JSON.parse(lire()).options ?? {}; } catch { return {}; } };

/** C4 lu dans le dépôt : lignes de v2/src et v2/hooks (celles du budget de v2/budget.json) ajoutées et retirées depuis le dernier commit d'avant
 * `depuis`, et les options de v2/options.json apparues depuis ; null hors d'un dépôt git ou sans v2/. */
export function c4DuDepot(repo, depuis) {
  try {
    const debut = git(repo, ['rev-list', '-1', `--before=${depuis.toISOString()}`, 'HEAD']).trim();
    if (!debut || !existsSync(join(repo, 'v2', 'budget.json'))) return null;
    const b = JSON.parse(readFileSync(join(repo, 'v2', 'budget.json'), 'utf8'));
    const avant = options(() => git(repo, ['show', `${debut}:v2/options.json`])), apres = options(() => readFileSync(join(repo, 'v2', 'options.json'), 'utf8'));
    return { ...numstat(repo, debut), lignes: lignesDe(join(repo, 'v2', 'src')) + lignesDe(join(repo, 'v2', 'hooks')),
      budget: (b.noyau?.total ?? 0) + (b.mesure?.total ?? 0), optionsAjoutees: Object.entries(apres).filter(([k]) => !(k in avant)) };
  } catch { return null; }
}
