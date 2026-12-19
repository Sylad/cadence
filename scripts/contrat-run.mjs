// L1254 (D-108, réduit par D-112) : le contrat du lot. Au lancement de `cadence run --lot`, UNE lecture isolée découpe la demande, l'entrée du lot au plan
// et chaque pièce en points qui citent leur source ; le contrat (.cadence/contrats/<lot>.json) garde aussi la demande mot pour mot, et il est commité dans
// le worktree avant toute session. Rien de la lecture ne refuse le run : en échec, le contrat est réduit à la demande et aux pièces ; une pièce citée et
// pas donnée donne une ligne ⚠. Une relance garde le contrat commité. À la fin, chaque point porte son rendu (fait + preuve commitée, ou non fait +
// raison), sinon le run est « contrat-incomplet », jamais intégré. JavaScript hors de v2/src (budget R29) : run.ts n'en garde que les appels.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { SUJET_QA, SUJET_REVUE } from './etapes-du-run.mjs';
import { gitSpawnSync } from './git-tampon.mjs';
import { argsRelecture, lotPourRelecture } from './relecture-brief.mjs';

/** Le sujet de la session reprise pour rendre les points manquants (etapes-du-run.mjs : une session sans étape propre). */
export const SUJET_CONTRAT = 'contrat incomplet';
export const fichierContrat = (lot) => `.cadence/contrats/${lot}.json`;
/** Les champs d'un point que la session ne change pas : le contrôle les compare à ceux du lancement. */
const FIGES = ['texte', 'source', 'ou', 'citation'];

const git = (cwd, ...a) => gitSpawnSync(a, { cwd, encoding: 'utf8' });
/** Le chemin `p` relatif au dépôt ; null quand il en sort. */
const dansDepot = (repo, p) => { const r = relative(repo, p); return r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r) ? null : r; };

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

/** La source d'un point dite comme dans le contrat : demande, plan, ou le chemin de la pièce relatif au dépôt (absolu hors du dépôt). Une fin de chemin
 * (« b/fiche.yaml ») désigne la pièce qui finit ainsi si elle est seule ; un nom ambigu reste tel quel, et sa citation est dite introuvable. */
export function sourceDite(source, repo, pieces) {
  const s = source.trim(), dite = (p) => dansDepot(repo, p) ?? p;
  if (/^demande$/i.test(s) || /^plan$/i.test(s)) return s.toLowerCase();
  const exacte = pieces.find((p) => p === s || dite(p) === s);
  if (exacte) return dite(exacte);
  const finissent = pieces.filter((p) => finitPar(p, s));
  return finissent.length === 1 ? dite(finissent[0]) : s;
}
/** Le chemin `p` finit par `fin` à une limite de dossier (« /x/clients/m.png » finit par « clients/m.png », pas « /x/panneau-clients/m.png »). */
const finitPar = (p, fin) => { const f = fin.replace(/\\/g, '/').replace(/^(\.\/)+/, ''); return f !== '' && (p === f || p.endsWith(`/${f}`)); };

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

/** Les documents que la demande ou le plan citent (citation retrouvée dans leur texte) et qui ne sont ni une pièce donnée ni un fichier commité du dépôt :
 * une ligne ⚠ pour chacun, jamais un refus (D-112). Un fichier hors du dépôt, ou pas commité (absent du worktree du run), n'est pas donné. */
export function piecesManquantes(absentes, a) {
  const cite = (c) => normaliser(c) !== '' && [a.demande, a.plan ?? ''].some((t) => normaliser(t).includes(normaliser(c)));
  const commite = (r) => !!r && git(a.repo, 'cat-file', '-e', `HEAD:${r.split(sep).join('/')}`).status === 0;
  const donnee = (d) => a.pieces.some((p) => finitPar(p, d)) || commite(dansDepot(a.repo, resolve(a.repo, d)));
  return absentes.filter((x) => x.document.trim() && cite(x.citation) && !donnee(x.document.trim()));
}

/** Les phrases de la demande qu'aucun point ne cite : dites au lead (la lecture les a laissées), pas des points. */
export function nonCitees(demande, points) {
  const cites = points.filter((p) => p.source === 'demande').map((p) => normaliser(p.citation)).filter(Boolean);
  return demande.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter((s) => normaliser(s).length >= 12)
    .filter((s) => { const n = normaliser(s); return !cites.some((c) => n.includes(c) || c.includes(n)); });
}

/** Le contrat commité (`rev`) d'un dossier git : { contrat }, { absent: true }, ou { erreur } (JSON illisible, aucun point : rien à tenir). */
export function contratAuCommit(cwd, lot, rev = 'HEAD') {
  const r = git(cwd, 'show', `${rev}:${fichierContrat(lot)}`);
  if (r.status !== 0) return { absent: true };
  try {
    const c = JSON.parse(r.stdout);
    return Array.isArray(c?.points) && c.points.length ? { contrat: c } : { erreur: '« points » absent ou vide' };
  } catch (x) { return { erreur: `JSON illisible (${x.message})` }; }
}

/** La lecture, isolée : ni CLAUDE.md, ni hooks, ni MCP, dans un dossier vide, Read seul et seulement avec des pièces (relecture-brief.mjs). Elle ne lève
 * jamais : limite, surcharge, délai, réponse vide ou illisible, aucun point → `echec` dit pourquoi, sans point ; son coût reste compté. */
function uneLecture(prompt, a, o) {
  let vide, cout = 0;
  try {
    vide = mkdtempSync(join(tmpdir(), 'cadence-contrat-'));
    const env = Object.fromEntries(Object.entries(a.env ?? process.env).filter(([k]) => !o.lienHote.test(k)));
    const r = o.lire(o.lecteur(argsRelecture(prompt, a.modele, a.pieces.length > 0), { cwd: vide, env }));
    cout = Number(r.cout) || 0;
    if (r.echec || !r.resultat.trim()) throw new Error(r.echec ?? 'réponse vide');
    const l = lectureDe(r.resultat);
    if (!l.points.length) throw new Error('aucun point lu');
    return { ...l, cout };
  } catch (x) { return { points: [], pieces_absentes: [], cout, echec: `lecture en échec (${x.message})` };
  } finally { if (vide) rmSync(vide, { recursive: true, force: true }); }
}

/**
 * Avant le worktree : une lecture, ses citations vérifiées. Rend null sans lot ou sans lecteur (celui donné ; sinon aucun quand la session a un exécuteur
 * injecté, claude autrement) ; ne refuse jamais le run. Un contrat déjà commité n'est pas relu. Sans point lu, le contrat est réduit : un point pour la
 * demande entière, un pour l'entrée au plan, un par pièce, et une ligne ⚠. `a` : { repo, lot, demande, pieces (absolues), modele, env, lecteur, exec }.
 */
export function lireContrat(a, o) {
  const lecteur = !a.lot ? null : a.lecteur !== undefined ? a.lecteur : a.exec ? null : o.creer('claude', 600_000);
  if (!lecteur) return null;
  const plan = lotPourRelecture(a.repo, a.lot), f = fichierContrat(a.lot);
  const l = contratAuCommit(a.repo, a.lot).contrat ? { points: [], pieces_absentes: [], cout: 0, echec: `${f} déjà commité dans le dépôt, pas de lecture` }
    : uneLecture(promptContrat(a.demande, { lot: a.lot, plan, pieces: a.pieces }), a, { ...o, lecteur });
  const entier = (source, citation) => ({ texte: `Tenir tout ce que demande ${source === 'demande' ? 'la demande' : source === 'plan' ? "l'entrée du lot au plan" : 'cette pièce, lue en entier'}`, source, ou: '', citation });
  const points = l.echec ? [entier('demande', a.demande), ...(plan ? [entier('plan', plan)] : []), ...a.pieces.map((p) => entier(sourceDite(p, a.repo, a.pieces), ''))]
    : verifierCitations(l.points.map((p) => ({ ...p, source: sourceDite(p.source, a.repo, a.pieces) })), textesSources(a.repo, a.demande, plan, a.pieces));
  const alertes = [
    ...(l.echec ? [`contrat réduit à la demande et aux pièces, mot pour mot : ${l.echec}`] : []),
    ...piecesManquantes(l.pieces_absentes, { ...a, plan }).map((x) => `document cité et pas donné : « ${x.document} » (cité : « ${x.citation} ») — donne-le avec --piece <chemin>`),
    ...(l.echec ? [] : nonCitees(a.demande, points)).map((s) => `phrase de la demande citée par aucun point : « ${s} »`)];
  return { lot: a.lot, demande: a.demande, points, alertes, cout: l.cout };
}

/** Un point en une ligne, texte et citation entiers : rien n'est coupé, ni pour le lead ni pour une passe de correction (D-112). */
const ligneDuPoint = (p) => `${p.n}. [${p.source}${p.ou ? `, ${p.ou}` : ''}] « ${p.citation} » — ${p.texte}`;

/** La consigne du rendu, dans le brief, à chaque passe de correction et à la reprise d'un contrat incomplet. */
export const consigneRendu = (lot) => `Avant de finir, écris pour CHAQUE point son champ "rendu" dans ${fichierContrat(lot)}, puis commite ce fichier :\n`
  + '- fait : {"fait": true, "preuve": "chemin/du/fichier:ligne"} — un fichier commité qui le prouve (un test de préférence), la ligne est facultative ;\n'
  + '- non fait : {"fait": false, "raison": "pourquoi"}.\n'
  + 'Ne change ni "demande", ni "n", ni "texte", ni "source", ni "ou", ni "citation", ne retire aucun point. Un point sans rendu valable rend le run '
  + '« contrat incomplet » : ni intégré, ni fini.';

/** Le contrat tel que la session le lit (l'arbre du worktree : ses rendus en cours compris) : la demande du contrat mot pour mot, chaque point entier,
 * ses lignes ⚠, et la consigne du rendu. */
export function texteContrat(worktree, lot) {
  let c;
  try { c = JSON.parse(readFileSync(join(worktree, fichierContrat(lot)), 'utf8')); } catch (x) { return `Contrat du lot ${lot} (${fichierContrat(lot)}) illisible : ${x.message}.`; }
  const pts = Array.isArray(c?.points) ? c.points : [], alertes = Array.isArray(c?.alertes) ? c.alertes : [];
  const rendu = (p) => (p.rendu?.fait === true ? ` (rendu : fait, ${p.rendu.preuve})` : p.rendu?.fait === false ? ' (rendu : non fait)' : '');
  return `Contrat du lot ${lot} (${fichierContrat(lot)}, L1254) : ${pts.length} point(s), chacun cité mot pour mot de sa source. Le lot n'est fini que `
    + `quand chaque point est fait ou dit non fait, avec sa raison :\n${[...pts.map((p) => `${ligneDuPoint(p)}${rendu(p)}`), ...alertes.map((x) => `⚠ ${x}`)].join('\n')}\n\n`
    + `La demande du contrat, mot pour mot (une exigence qu'aucun point ne porte compte aussi) :\n<demande>\n${c?.demande ?? ''}\n</demande>\n\n${consigneRendu(lot)}`;
}

/** Dans le worktree tout juste créé : un contrat déjà à son commit de départ est gardé tel quel (relance, ou contrat arrivé pendant la lecture : rien
 * n'est écrit) ; sinon le contrat lu est écrit et commité. Dit les points et les ⚠ au lead. Rend null sans contrat lu ; sinon l'instantané (demande et
 * points, que le contrôle de fin compare), le coût de la lecture et le texte du brief. Un commit refusé lève en disant ce qui reste. */
export function ecrireContrat(worktree, lu, out) {
  if (!lu) return null;
  const f = fichierContrat(lu.lot), chemin = join(worktree, f), deja = contratAuCommit(worktree, lu.lot);
  let contrat = deja.contrat, etat = 'déjà commité, gardé tel quel';
  if (!contrat) {
    const alertes = [...(deja.erreur ? [`contrat illisible au commit de départ (${deja.erreur}) : réécrit`] : []), ...lu.alertes];
    const points = lu.points.map((p, i) => ({ n: i + 1, ...p, rendu: null }));
    contrat = { lot: lu.lot, consigne: consigneRendu(lu.lot), demande: lu.demande, points, alertes };
    mkdirSync(dirname(chemin), { recursive: true }); writeFileSync(chemin, `${JSON.stringify(contrat, null, 2)}\n`);
    const r = git(worktree, 'add', '--', f).status === 0 ? git(worktree, 'commit', '-q', '-m', `chore(${lu.lot}): contrat du lot (L1254)`, '--', f) : { status: 1, stderr: 'git add refusé' };
    if (r.status !== 0) {
      const br = git(worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
      throw new Error(`cadence run : contrat du lot écrit dans ${chemin} mais son commit est refusé (${`${r.stderr ?? ''}${r.stdout ?? ''}`.trim().split('\n').at(-1) || `code ${r.status}`}) ; `
        + `aucune session lancée ; le worktree ${worktree} et la branche ${br} restent : git worktree remove --force ${worktree} && git branch -D ${br} avant de relancer`);
    }
    etat = `commit ${git(worktree, 'rev-parse', '--short', 'HEAD').stdout.trim()}`;
  }
  out(`contrat du lot ${lu.lot} (${f}, ${etat}) : ${contrat.points.length} point(s) ; lecture : ${lu.cout.toFixed(2)} $`);
  for (const p of contrat.points) out(`  ${ligneDuPoint(p)}${p.citation_verifiee === false ? '  ⚠ citation introuvable dans sa source' : ''}`);
  for (const x of Array.isArray(contrat.alertes) ? contrat.alertes : []) out(`  ⚠ ${x}`);
  if (deja.contrat && contrat.demande !== lu.demande) out('  ⚠ la demande de ce run n\'est pas celle du contrat gardé : ce qu\'elle ajoute n\'est pas un point du contrat');
  const instantane = { demande: contrat.demande, points: contrat.points.map((p) => Object.fromEntries(['n', ...FIGES].map((k) => [k, p[k]]))) };
  return { instantane, cout: lu.cout, texte: `\n\n${texteContrat(worktree, lu.lot)}\n` };
}

/** Les champs que l'état du run reçoit d'un contrat écrit : l'instantané et le coût des lectures (aucun sans contrat). */
export const champsContrat = (c) => (c ? { contrat: c.instantane, cout_usd: c.cout } : {});
/** Le texte que le brief reçoit d'un contrat écrit ('' sans contrat). */
export const texteDuBrief = (c) => c?.texte ?? '';

/** Ce qui manque à une preuve : un fichier commité (blob au commit du run) et, s'il y en a une, une ligne qui existe. null : valable. */
function manqueDeLaPreuve(worktree, preuve) {
  if (typeof preuve !== 'string' || !preuve.trim()) return 'fait sans preuve';
  const [, chemin, ligne] = /^\s*(\S+?)(?::(\d+)(?:-\d+)?)?(?:\s|$)/.exec(preuve) ?? [];
  if (!chemin || git(worktree, 'cat-file', '-t', `HEAD:${chemin}`).stdout.trim() !== 'blob') return `preuve introuvable au commit du run (${chemin ?? preuve})`;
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

/** Les points du contrat commité sans rendu valable, retirés, changés ou numérotés en double ; la demande du contrat changée. */
function manquesDuContrat(worktree, { points, demande }, instantane) {
  const manques = [], parN = new Map(), dit = (p, pourquoi) => manques.push({ n: p?.n, texte: p?.texte, pourquoi });
  for (const p of points) parN.set(p?.n, [...(parN.get(p?.n) ?? []), p]);
  if (demande !== instantane.demande) dit({ n: 0, texte: 'la demande' }, '« demande » changée ou retirée depuis le lancement');
  for (const p of instantane.points) {
    const l = parN.get(p.n) ?? [];
    if (!l.length) dit(p, 'retiré du contrat');
    else if (l.some((x) => FIGES.some((k) => x?.[k] !== p[k]))) dit(p, 'texte, source, ou ou citation changés depuis le lancement');
  }
  for (const l of parN.values()) if (l.length > 1) dit(l[0], `numéro en double (${l.length} points)`);
  for (const p of points) { const m = manqueDuRendu(worktree, p?.rendu); if (m) dit(p, m); }
  return manques;
}

/**
 * Le contrôle du contrat au commit du run (HEAD du worktree : un rendu non commité ne compte pas) contre l'instantané du lancement : la demande et chaque point du
 * lancement présents et inchangés, aucun numéro en double, chaque point avec un rendu valable. Rend { ok, manques, detail }.
 */
export function controleContrat(worktree, lot, instantane) {
  const f = fichierContrat(lot), lu = contratAuCommit(worktree, lot);
  const manques = lu.contrat ? manquesDuContrat(worktree, lu.contrat, instantane)
    : instantane.points.map((p) => ({ n: p.n, texte: p.texte, pourquoi: `contrat ${lu.erreur ?? 'absent du commit du run'}` }));
  const total = Math.max(lu.contrat?.points.length ?? 0, instantane.points.length), touches = new Set(manques.map((m) => m.n)).size;
  return { ok: manques.length === 0, manques,
    detail: `contrat incomplet (L1254) : ${touches} point(s) sur ${total} sans rendu valable dans ${f} :\n${manques.map((m) => `- point ${m.n} (« ${m.texte} ») : ${m.pourquoi}`).join('\n')}` };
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
