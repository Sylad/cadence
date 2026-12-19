// L1254 (D-108) : le contrat du lot. Au lancement de `cadence run --lot`, deux lectures indépendantes (sessions isolées, comme `cadence run --relire`)
// découpent la demande mot pour mot, l'entrée du lot au plan et chaque pièce (--piece) en points, chacun citant sa source ; les points sont appariés
// (un point d'une seule lecture est gardé et dit au lead), écrits dans .cadence/contrats/<lot>.json et commités dans le worktree avant toute session.
// À la fin du run, chaque point porte son rendu : fait + preuve (un fichier commité, ligne facultative), ou non fait + raison. Un point sans rendu
// valable rend le run « contrat-incomplet », jamais intégré ni « fini ». Minimum de machinerie (précision de Sylvain) : un fichier de points, un
// rendu par point, un refus du programme. JavaScript hors de v2/src (budget de lignes R29) : run.ts n'en garde que les appels, sans branche.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { SUJET_QA, SUJET_REVUE } from './etapes-du-run.mjs';
import { gitSpawnSync } from './git-tampon.mjs';
import { argsRelecture, lotPourRelecture } from './relecture-brief.mjs';

/** Le sujet de la session reprise pour rendre les points manquants (etapes-du-run.mjs : une session sans étape propre). */
export const SUJET_CONTRAT = 'contrat incomplet';
/** Le contrat d'un lot, dans le dépôt (relatif à sa racine). */
export const fichierContrat = (lot) => `.cadence/contrats/${lot}.json`;
/** Les champs d'un point que la session ne change pas : le contrôle les compare à ceux du lancement. */
const FIGES = ['texte', 'source', 'ou', 'citation'];

const git = (cwd, ...a) => gitSpawnSync(a, { cwd, encoding: 'utf8' });

/** Le texte comparé : casse, espaces, guillemets et apostrophes typographiques, ponctuation de bord. Deux citations qui ne diffèrent que par là sont la même. */
export function normaliser(s) {
  const t = String(s ?? '').normalize('NFKC').toLowerCase().replace(/\\"/g, '"').replace(/[‘’ʼ`]/g, "'").replace(/[«»“”„"]/g, ' ').replace(/…/g, '...')
    .replace(/\s+/g, ' ');
  const bord = (c) => " .,;:!?'—–-".includes(c);
  let i = 0, j = t.length;
  while (i < j && bord(t[i])) i++;
  while (j > i && bord(t[j - 1])) j--;
  return t.slice(i, j);
}

/** Le prompt d'une lecture : la demande mot pour mot, l'entrée du lot au plan, les pièces (chemins absolus) et le format JSON attendu. */
export function promptContrat(demande, o = {}) {
  const plan = o.plan ? `\n\n<plan lot="${o.lot}">\n${o.plan}\n</plan>` : '';
  const pieces = o.pieces?.length ? `\n\nPièces jointes, à lire en entier avec Read (seuls fichiers que tu peux lire) :\n${o.pieces.map((p) => `- ${p}`).join('\n')}` : '';
  return `Tu découpes une demande en points de contrat, avant qu'elle soit confiée à une personne qui la codera seule. Tu ne connais ni le projet ni son code : juge le texte seul.

<demande>
${demande}
</demande>${plan}${pieces}

Un point est une exigence vérifiable : une chose à livrer, un comportement, une contrainte, un critère d'acceptation, un cas à tester. Découpe finement : deux exigences dans une même phrase font deux points. N'invente rien, ne fusionne rien, n'omets rien : chaque exigence de la demande, du plan et des pièces donne un point. Le contexte, l'historique et les justifications ne sont pas des points.

Rends UNIQUEMENT un objet JSON, sans texte autour :
{"points":[{"texte":"l'exigence en une phrase","source":"demande, plan, ou le chemin absolu de la pièce","ou":"page ou section dans la pièce, sinon une chaîne vide","citation":"l'extrait copié MOT POUR MOT de la source, le plus court qui porte l'exigence"}],"pieces_absentes":[{"document":"le document nommé","citation":"l'extrait mot pour mot de la demande ou du plan qui le cite"}]}

"pieces_absentes" : chaque document (maquette, spec, norme, capture, fichier…) que la demande ou le plan demande de suivre ou de lire et qui n'est ni une pièce jointe ni un chemin de fichier du dépôt ; [] s'il n'y en a aucun.`;
}

/** La réponse d'une lecture, de la première accolade à la dernière ; une réponse illisible lève (le lancement est refusé, rien n'est créé). */
export function lectureDe(texte) {
  const t = String(texte ?? ''), i = t.indexOf('{'), j = t.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('aucun objet JSON');
  const v = JSON.parse(t.slice(i, j + 1));
  if (!Array.isArray(v?.points)) throw new Error('« points » absent ou pas une liste');
  const chaine = (x) => (typeof x === 'string' ? x : '');
  const points = v.points.filter((p) => p && typeof p === 'object')
    .map((p) => ({ texte: chaine(p.texte), source: chaine(p.source), ou: chaine(p.ou), citation: chaine(p.citation) }));
  const absentes = (Array.isArray(v.pieces_absentes) ? v.pieces_absentes : []).filter((p) => p && typeof p.document === 'string')
    .map((p) => ({ document: p.document, citation: chaine(p.citation) }));
  return { points, pieces_absentes: absentes };
}

/** La source d'un point dite comme dans le contrat : demande, plan, ou le chemin de la pièce relatif au dépôt (absolu hors du dépôt). La lecture peut
 * rendre le chemin absolu, relatif, ou sa fin (« b/fiche.yaml ») : une fin de chemin désigne la pièce qui finit ainsi, à un « / » près, si elle est seule ;
 * deux pièces de même nom ne se confondent jamais (revue L1254) : un nom ambigu reste tel quel, et sa citation est dite introuvable. */
export function sourceDite(source, repo, pieces) {
  const s = source.trim(), dite = (p) => { const r = relative(repo, p); return r.startsWith('..') || isAbsolute(r) ? p : r; };
  if (/^demande$/i.test(s) || /^plan$/i.test(s)) return s.toLowerCase();
  const exacte = pieces.find((p) => p === s || dite(p) === s);
  if (exacte) return dite(exacte);
  const finissent = pieces.filter((p) => finitPar(p, s));
  return finissent.length === 1 ? dite(finissent[0]) : s;
}
/** Le chemin `p` finit par `fin` à une limite de dossier (« /x/clients/m.png » finit par « clients/m.png », pas « /x/panneau-clients/m.png »). */
const finitPar = (p, fin) => { const f = fin.replace(/\\/g, '/').replace(/^(\.\/)+/, ''); return f !== '' && (p === f || p.endsWith(`/${f}`)); };

/** Les mots d'un texte, sans accents ni casse : la racine des mots pleins (suffixes courants retirés) et, à part, les mots de négation. */
const NEGATIONS = new Set(['ne', 'n', 'pas', 'non', 'sans', 'jamais', 'aucun', 'aucune', 'ni', 'plus', 'not', 'no', 'never', 'without']);
const VIDES = new Set(['le', 'la', 'les', 'l', 'un', 'une', 'des', 'de', 'du', 'd', 'et', 'ou', 'a', 'au', 'aux', 'en', 'sa', 'son', 'ses', 'sur', 'dans', 'par',
  'pour', 'est', 'sont', 'etre', 'doit', 'doivent', 'qui', 'que', 'qu', 'ce', 'cette', 'se', 's', 'the', 'an', 'of', 'to', 'and', 'is', 'be', 'must', 'should']);
const SUFFIXES = ['ements', 'ement', 'ations', 'ation', 'ages', 'age', 'ees', 'ee', 'es', 'er', 'ez', 'e', 's', 'x'];
function racine(m) {
  if (/\d/.test(m)) return m;
  const x = SUFFIXES.find((f) => m.endsWith(f) && m.length - f.length >= 3);
  return x ? m.slice(0, -x.length) : m;
}
function motsDe(texte) {
  const mots = String(texte ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return { neg: new Set(mots.filter((m) => NEGATIONS.has(m))), pleins: new Set(mots.filter((m) => !NEGATIONS.has(m) && !VIDES.has(m)).map(racine)) };
}
const inclus = (a, b) => [...a].every((x) => b.has(x));
const memes = (a, b) => a.size === b.size && inclus(a, b);
/** La clé d'un point : sa source, sa section (`ou`) et sa citation normalisées. Deux points de même clé peuvent encore être deux exigences. */
const cleDe = (p) => `${p.source}\0${normaliser(p.ou)}\0${normaliser(p.citation)}`;
/** La part commune de deux textes (0 à 1) quand l'un dit tout ce que dit l'autre, mêmes négations comprises ; -1 sinon : deux exigences, jamais
 * fondues (« afficher la carte » et « afficher la légende » d'une même phrase restent deux points ; « ne pas afficher » ne se fond pas dans « afficher »). */
function recouvrement(p, q) {
  const a = motsDe(p.texte), b = motsDe(q.texte);
  if (!memes(a.neg, b.neg) || !(inclus(a.pleins, b.pleins) || inclus(b.pleins, a.pleins))) return -1;
  const union = new Set([...a.pleins, ...b.pleins]).size;
  return union ? Math.min(a.pleins.size, b.pleins.size) / union : 1;
}

/** Les points des deux lectures, appariés par source, section et citation normalisées, et par leur texte : deux points ne s'apparient que si l'un dit
 * tout ce que dit l'autre (recouvrement), le plus proche d'abord, chacun une fois (multiensemble). Le point apparié garde le texte le plus complet des
 * deux. Une phrase citée par deux exigences n'en perd aucune (revue L1254) : un point d'une seule lecture est gardé (rien de perdu) et dit au lead. */
export function apparier(a, b) {
  const paires = [];
  a.forEach((p, i) => b.forEach((q, j) => { const r = cleDe(p) === cleDe(q) ? recouvrement(p, q) : -1; if (r >= 0) paires.push({ i, j, r }); }));
  paires.sort((x, y) => y.r - x.r || x.i - y.i || x.j - y.j);
  const deA = new Map(), prisB = new Set();
  for (const { i, j } of paires) if (!deA.has(i) && !prisB.has(j)) { deA.set(i, j); prisB.add(j); }
  const complet = (p, q) => (motsDe(q.texte).pleins.size > motsDe(p.texte).pleins.size ? q : p);
  const points = a.map((p, i) => (deA.has(i) ? { ...complet(p, b[deA.get(i)]), lectures: ['A', 'B'] } : { ...p, lectures: ['A'] }));
  return [...points, ...b.filter((_, j) => !prisB.has(j)).map((p) => ({ ...p, lectures: ['B'] }))];
}

/** Le texte de chaque source : la demande, le plan, chaque pièce lisible en texte (null : binaire ou illisible, citation non vérifiable). */
export function textesSources(repo, demande, plan, pieces) {
  const t = new Map([['demande', demande], ['plan', plan ?? '']]);
  for (const p of pieces) {
    let x = null;
    try { const b = readFileSync(p); x = b.includes(0) ? null : b.toString('utf8'); } catch { x = null; }
    t.set(sourceDite(p, repo, pieces), x);
  }
  return t;
}

/** `citation_verifiee` : la citation est dans sa source (vrai), n'y est pas (faux : dite au lead), ou ne peut pas être vérifiée (null : pièce binaire). */
export function verifierCitations(points, sources) {
  return points.map((p) => {
    const t = sources.has(p.source) ? sources.get(p.source) : undefined, c = normaliser(p.citation);
    return { ...p, citation_verifiee: t === null ? null : t !== undefined && c !== '' && normaliser(t).includes(c) };
  });
}

/** Les documents cités par la demande ou le plan (citation vérifiée) et absents des pièces et du dépôt : le lancement est refusé (relevé du pro). */
export function piecesManquantes(absentes, a) {
  const cite = (c) => normaliser(c) !== '' && [a.demande, a.plan ?? ''].some((t) => normaliser(t).includes(normaliser(c)));
  // donné : un fichier du dépôt, ou une pièce dont le chemin finit par le document à un « / » près (la maquette des lots ne vaut pas celle des clients)
  const donnee = (d) => existsSync(resolve(a.repo, d.trim())) || a.pieces.some((p) => finitPar(p, d.trim()));
  const vus = new Set();
  return absentes.filter((x) => x.document.trim() && cite(x.citation) && !donnee(x.document))
    .filter((x) => { const k = normaliser(x.document); return !vus.has(k) && vus.add(k); });
}

/** Les phrases de la demande qu'aucun point ne cite : dites au lead (les deux lectures les ont laissées), pas des points. */
export function nonCitees(demande, points) {
  const cites = points.filter((p) => p.source === 'demande').map((p) => normaliser(p.citation)).filter(Boolean);
  return demande.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter((s) => normaliser(s).length >= 12)
    .filter((s) => { const n = normaliser(s); return !cites.some((c) => n.includes(c) || c.includes(n)); });
}

/** Un contrat déjà au commit (relance du lot, correction après revue) garde ses points, leurs numéros et leurs rendus ; un point lu de nouveau n'est
 * pas doublé : même source, section et citation, et un point ancien qui dit déjà tout ce qu'il dit (chaque ancien ne couvre qu'un point lu). Une
 * exigence neuve d'une phrase déjà citée, ou d'une autre section, prend le numéro suivant (revue L1254). Rien n'est retiré. */
export function fusionner(ancien, points) {
  const garde = (ancien ?? []).map((p) => ({ ...p })), pris = new Set();
  let n = garde.reduce((m, p) => Math.max(m, Number(p.n) || 0), 0);
  const neufs = [];
  for (const p of points) {
    let k = -1, mieux = -1;
    garde.forEach((o, i) => {
      if (pris.has(i) || cleDe(o) !== cleDe(p) || !inclus(motsDe(p.texte).pleins, motsDe(o.texte).pleins)) return;
      const r = recouvrement(o, p); if (r > mieux) { mieux = r; k = i; }
    });
    if (k >= 0) { pris.add(k); continue; }
    neufs.push({ n: ++n, ...p, rendu: null });
  }
  return { points: [...garde, ...neufs], neufs: neufs.length };
}

/** Le contrat commité (`rev`) d'un dossier git : { contrat }, { absent: true }, ou { erreur } (JSON illisible, points absents). */
export function contratAuCommit(cwd, lot, rev = 'HEAD') {
  const r = git(cwd, 'show', `${rev}:${fichierContrat(lot)}`);
  if (r.status !== 0) return { absent: true };
  try {
    const c = JSON.parse(r.stdout);
    return Array.isArray(c?.points) ? { contrat: c } : { erreur: '« points » absent ou pas une liste' };
  } catch (x) { return { erreur: `JSON illisible (${x.message})` }; }
}

/** Une lecture isolée : ni CLAUDE.md, ni hooks, ni MCP, dans un dossier vide, Read seul et seulement avec des pièces (relecture-brief.mjs). */
function uneLecture(nom, prompt, a, o) {
  const vide = mkdtempSync(join(tmpdir(), 'cadence-contrat-'));
  const env = Object.fromEntries(Object.entries(a.env ?? process.env).filter(([k]) => !o.lienHote.test(k)));
  try {
    const r = o.lire(o.lecteur(argsRelecture(prompt, a.modele, a.pieces.length > 0), { cwd: vide, env }));
    const refus = (pourquoi) => new Error(`cadence run : lecture ${nom} du contrat du lot ${a.lot} : ${pourquoi} ; rien n'est créé (ni worktree, ni contrat, ni commit) : `
      + 'relance la même commande (L1254)');
    if (r.echec || !r.resultat.trim()) throw refus(`échec (${r.echec ?? 'réponse vide'})`);
    try { return { ...lectureDe(r.resultat), cout: r.cout }; } catch (x) { throw refus(`réponse illisible (${x.message})`); }
  } finally { rmSync(vide, { recursive: true, force: true }); }
}

/** L'exécuteur des lectures : celui donné ; sans lui, aucun quand la session a un exécuteur injecté (les tests du run), sinon claude. */
const lecteurDe = (o) => (o.lecteur !== undefined ? o.lecteur : o.exec ? null : o.creer('claude', 600_000));

/**
 * Avant le worktree : deux lectures indépendantes, appariées et vérifiées. Rend null sans lot ou sans lecteur ; lève (rien n'est créé) quand une
 * lecture échoue, quand aucun point n'est lu, quand un document cité manque aux pièces, ou quand le contrat au commit est illisible.
 * `a` : { repo, lot, demande, pieces (absolues), modele, env, lecteur, exec } ; `o` : { creer, lire, lienHote }.
 */
export function lireContrat(a, o) {
  const lecteur = a.lot ? lecteurDe({ ...o, lecteur: a.lecteur, exec: a.exec }) : null;
  if (!lecteur) return null;
  const deja = contratAuCommit(a.repo, a.lot);
  if (deja.erreur) throw new Error(`cadence run : ${fichierContrat(a.lot)} au commit de départ : ${deja.erreur} ; corrige-le avant de relancer, rien n'est créé (L1254)`);
  const plan = lotPourRelecture(a.repo, a.lot), prompt = promptContrat(a.demande, { lot: a.lot, plan, pieces: a.pieces }), oo = { ...o, lecteur };
  const [la, lb] = [uneLecture('A', prompt, a, oo), uneLecture('B', prompt, a, oo)];
  const dite = (l) => l.points.map((p) => ({ ...p, source: sourceDite(p.source, a.repo, a.pieces) }));
  const points = verifierCitations(apparier(dite(la), dite(lb)), textesSources(a.repo, a.demande, plan, a.pieces));
  if (!points.length) throw new Error(`cadence run : les deux lectures du contrat du lot ${a.lot} n'ont lu aucun point ; rien n'est créé (L1254)`);
  const manquent = piecesManquantes([...la.pieces_absentes, ...lb.pieces_absentes], { ...a, plan });
  if (manquent.length) {
    throw new Error(`cadence run : le lot ${a.lot} cite ${manquent.length > 1 ? 'des documents absents' : 'un document absent'} des pièces (L1254) : `
      + `${manquent.map((x) => `« ${x.document} » (cité : « ${x.citation} »)`).join(' ; ')} — donne-le avec --piece <chemin>, ou retire sa mention de la demande `
      + 'ou du plan ; rien n\'est créé (ni worktree, ni contrat, ni commit)');
  }
  return { lot: a.lot, points, non_citees: nonCitees(a.demande, points), cout: la.cout + lb.cout };
}

const court = (t, max = 100) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const ligneDuPoint = (p) => `${p.n}. [${p.source}${p.ou ? `, ${p.ou}` : ''}] « ${court(p.citation, 160)} » — ${court(p.texte, 200)}`;
const alertes = (p) => [p.lectures?.length === 1 ? `une seule lecture (${p.lectures[0]})` : '', p.citation_verifiee === false ? 'citation introuvable dans sa source' : '']
  .filter(Boolean);

/** La consigne du rendu, dans le brief, à chaque passe de correction et à la reprise d'un contrat incomplet. */
export const consigneRendu = (lot) => `Avant de finir, écris pour CHAQUE point son champ "rendu" dans ${fichierContrat(lot)}, puis commite ce fichier :\n`
  + '- fait : {"fait": true, "preuve": "chemin/du/fichier:ligne"} — un fichier commité qui le prouve (un test de préférence), la ligne est facultative ;\n'
  + '- non fait : {"fait": false, "raison": "pourquoi"}.\n'
  + 'Ne change ni "n", ni "texte", ni "source", ni "ou", ni "citation", ne retire aucun point. Un point sans rendu valable rend le run « contrat incomplet » : '
  + 'ni intégré, ni fini.';

/** Le contrat tel que la session le lit (l'arbre du worktree : ses rendus en cours compris), et la consigne du rendu. */
export function texteContrat(worktree, lot) {
  let c;
  try { c = JSON.parse(readFileSync(join(worktree, fichierContrat(lot)), 'utf8')); } catch (x) { return `Contrat du lot ${lot} (${fichierContrat(lot)}) illisible : ${x.message}.`; }
  const pts = Array.isArray(c?.points) ? c.points : [];
  const rendu = (p) => (p.rendu?.fait === true ? ` (rendu : fait, ${court(p.rendu.preuve, 80)})` : p.rendu?.fait === false ? ' (rendu : non fait)' : '');
  return `Contrat du lot ${lot} (${fichierContrat(lot)}, L1254) : ${pts.length} point(s), chacun cité mot pour mot de sa source. Le lot n'est fini que `
    + `quand chaque point est fait ou dit non fait, avec sa raison :\n${pts.map((p) => `${ligneDuPoint(p)}${rendu(p)}`).join('\n')}\n\n${consigneRendu(lot)}`;
}

/**
 * Dans le worktree tout juste créé (au commit de départ : jamais un contrat lu ailleurs, qui aurait vieilli) : fusionne avec le contrat existant,
 * écrit et commite, dit les points au lead. Rend null sans contrat lu ; sinon l'instantané des points (le contrôle de fin les compare), le coût des
 * lectures et le texte ajouté au brief. Un commit refusé lève en disant ce qui reste (le worktree et sa branche).
 */
export function ecrireContrat(worktree, lu, out) {
  if (!lu) return null;
  const f = fichierContrat(lu.lot), deja = contratAuCommit(worktree, lu.lot);
  if (deja.erreur) throw new Error(`cadence run : ${f} illisible au départ du worktree ${worktree} (${deja.erreur}) ; le worktree et sa branche restent (L1254)`);
  const { points, neufs } = fusionner(deja.contrat?.points, lu.points);
  const contrat = { lot: lu.lot, consigne: consigneRendu(lu.lot), points, non_citees: lu.non_citees };
  const texte = `${JSON.stringify(contrat, null, 2)}\n`, chemin = join(worktree, f);
  let sha = 'inchangé';
  if (!existsSync(chemin) || readFileSync(chemin, 'utf8') !== texte) {
    mkdirSync(dirname(chemin), { recursive: true }); writeFileSync(chemin, texte);
    const r = git(worktree, 'add', '--', f).status === 0 ? git(worktree, 'commit', '-q', '-m', `chore(${lu.lot}): contrat du lot (L1254)`, '--', f) : { status: 1, stderr: 'git add refusé' };
    if (r.status !== 0) {
      const br = git(worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
      throw new Error(`cadence run : contrat du lot écrit dans ${chemin} mais son commit est refusé (${`${r.stderr ?? ''}${r.stdout ?? ''}`.trim().split('\n').at(-1) || `code ${r.status}`}) ; `
        + `aucune session lancée ; le worktree ${worktree} et la branche ${br} restent : git worktree remove --force ${worktree} && git branch -D ${br} avant de relancer`);
    }
    sha = git(worktree, 'rev-parse', '--short', 'HEAD').stdout.trim();
  }
  out(`contrat du lot ${lu.lot} (${f}, commit ${sha}) : ${points.length} point(s)${deja.contrat ? `, dont ${neufs} neuf(s) (contrat existant gardé)` : ''} ; `
    + `lectures : 2, ${lu.cout.toFixed(2)} $`);
  for (const p of points) { const a = alertes(p); out(`  ${ligneDuPoint(p)}${a.length ? `  ⚠ ${a.join(', ')}` : ''}`); }
  for (const s of lu.non_citees) out(`  ⚠ phrase de la demande citée par aucun point : « ${court(s, 160)} »`);
  return { instantane: points.map((p) => Object.fromEntries(['n', ...FIGES].map((k) => [k, p[k]]))), cout: lu.cout, texte: `\n\n${texteContrat(worktree, lu.lot)}\n` };
}

/** Les champs que l'état du run reçoit d'un contrat écrit : l'instantané et le coût des lectures (aucun sans contrat). */
export const champsContrat = (c) => (c ? { contrat: c.instantane, cout_usd: c.cout } : {});
/** Le texte que le brief reçoit d'un contrat écrit ('' sans contrat). */
export const texteDuBrief = (c) => c?.texte ?? '';

/** Ce qui manque à une preuve : un fichier commité (blob au commit du run) et, s'il y en a une, une ligne qui existe. null : valable. */
function manqueDeLaPreuve(worktree, preuve) {
  if (typeof preuve !== 'string' || !preuve.trim()) return 'fait sans preuve';
  const [, chemin, ligne] = /^\s*(\S+?)(?::(\d+)(?:-\d+)?)?(?:\s|$)/.exec(preuve) ?? [];
  if (!chemin || git(worktree, 'cat-file', '-t', `HEAD:${chemin}`).stdout.trim() !== 'blob') return `preuve introuvable au commit du run (${court(chemin ?? preuve, 80)})`;
  if (!ligne) return null;
  const n = git(worktree, 'show', `HEAD:${chemin}`).stdout.replace(/\n$/, '').split('\n').length;
  return Number(ligne) >= 1 && Number(ligne) <= n ? null : `preuve hors du fichier (${chemin} n'a pas de ligne ${ligne})`;
}
function manqueDuRendu(worktree, r) {
  if (!r || typeof r !== 'object') return 'sans rendu';
  if (r.fait === true) return manqueDeLaPreuve(worktree, r.preuve);
  if (r.fait === false) return typeof r.raison === 'string' && r.raison.trim() ? null : 'non fait sans raison';
  return 'rendu mal formé (fait : true ou false)';
}

/** Les points du contrat commité sans rendu valable, retirés, changés ou numérotés en double. */
function manquesDuContrat(worktree, points, instantane) {
  const manques = [], parN = new Map(), dit = (p, pourquoi) => manques.push({ n: p?.n, texte: p?.texte, pourquoi });
  for (const p of points) parN.set(p?.n, [...(parN.get(p?.n) ?? []), p]);
  for (const p of instantane) {
    const l = parN.get(p.n) ?? [];
    if (!l.length) dit(p, 'retiré du contrat');
    else if (l.some((x) => FIGES.some((k) => x?.[k] !== p[k]))) dit(p, 'texte, source, ou ou citation changés depuis le lancement');
  }
  for (const l of parN.values()) if (l.length > 1) dit(l[0], `numéro en double (${l.length} points)`);
  for (const p of points) { const m = manqueDuRendu(worktree, p?.rendu); if (m) dit(p, m); }
  return manques;
}

/**
 * Le contrôle du contrat au commit du run (HEAD du worktree : un rendu non commité ne compte pas) contre l'instantané du lancement : chaque point du
 * lancement présent et inchangé, aucun numéro en double, chaque point avec un rendu valable. Rend { ok, manques, detail }.
 */
export function controleContrat(worktree, lot, instantane) {
  const f = fichierContrat(lot), lu = contratAuCommit(worktree, lot);
  const manques = lu.contrat ? manquesDuContrat(worktree, lu.contrat.points, instantane)
    : instantane.map((p) => ({ n: p.n, texte: p.texte, pourquoi: `contrat ${lu.erreur ?? 'absent du commit du run'}` }));
  const total = Math.max(lu.contrat?.points.length ?? 0, instantane.length), touches = new Set(manques.map((m) => m.n)).size;
  return { ok: manques.length === 0, manques,
    detail: `contrat incomplet (L1254) : ${touches} point(s) sur ${total} sans rendu valable dans ${f} :\n${manques.map((m) => `- point ${m.n} (« ${court(m.texte, 80)} ») : ${m.pourquoi}`).join('\n')}` };
}

const rendre = (e, c, p) => { e.etat = 'contrat-incomplet'; e.detail = c.detail; return p.fin(); };

/**
 * Après la session, avant la porte : rien de commité (sans-commit), ou un contrat incomplet. Incomplet, la session est reprise UNE fois avec la liste
 * des points sans rendu valable ; toujours incomplet, le run est rendu « contrat-incomplet ». `p` : prets(…, SUJET_CONTRAT) de run.ts.
 */
export function arretSansRendu(e, p, sansCommit, fini) {
  if (sansCommit) { e.etat = 'sans-commit'; e.detail = 'la session n\'a rien commité'; return p.fin(); }
  if (!e.contrat || !e.lot) return null;
  const c = controleContrat(e.worktree, e.lot, e.contrat);
  if (c.ok) return null;
  p.out(`${c.detail}\nreprise de la session pour rendre chaque point`);
  if (!p.session(`${c.detail}\n\n${consigneRendu(e.lot)}\n\nRends ces points, commite le contrat, ${fini}.`)) return p.fin();
  const q = p.question();
  if (q) return q;
  const c2 = controleContrat(e.worktree, e.lot, e.contrat);
  return c2.ok ? null : rendre(e, c2, p);
}

/** Avant l'intégration (et avant la fin d'un run --sans-integration) : la revue, ses corrections ou un conflit résolu ont pu défaire un rendu ; le
 * contrat est relu au commit qui serait intégré, et un contrat incomplet rend le run sans reprise (la porte a jugé ce commit). `b` : la boucle. */
export function contratAvantIntegration(e, p, b) {
  if (b !== 'suite' || !e.contrat || !e.lot) return b;
  const c = controleContrat(e.worktree, e.lot, e.contrat);
  return c.ok ? b : rendre(e, c, p);
}

/** Le prompt d'une passe de revue ou de QA de la boucle (leurs corrections) ou de la reprise d'un contrat incomplet, avec le contrat entier (critère 11). */
export const avecContrat = (e, prompt, sujet) => ([SUJET_REVUE, SUJET_QA, SUJET_CONTRAT].includes(sujet) ? `${prompt}${contratDeCorrection(e)}` : prompt);
/** Le contrat entier ajouté à une consigne de correction après porte rouge (critère 11), '' sans contrat. */
export const contratDeCorrection = (e) => (e.contrat && e.lot ? `\n\n${texteContrat(e.worktree, e.lot)}` : '');
