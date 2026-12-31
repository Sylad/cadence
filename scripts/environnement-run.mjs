// L'environnement d'un cadence run (v2/src/run/run.ts), lu par scripts/environnement-porte.mjs comme `cadence verify --gate`.
// Un run rendu environnement-perime à la porte (npm ci en échec, ou Node du PATH hors de .nvmrc / engines.node) perd toute sa session, alors que
// rien de cela ne dépend du travail. La même lecture et la même remise à niveau que la porte sont donc jouées au
// lancement, dans le worktree juste créé, avant la session : node_modules en retard sur package-lock.json est remis à niveau par npm ci (la porte n'aura
// plus à le faire) ; ce qui reste périmé refuse le run sans session, 0 $, ni worktree ni branche, avec le geste. JavaScript sans dépendance ; sa
// déclaration est environnement-run.d.mts.
import { ignorerPerime, JOUER_QUAND_MEME, lignesPerime, remettreANiveau } from './environnement-porte.mjs';
import { connexionPerdue, refuserPourConnexion, refusReponseConnexion } from './connexion-run.mjs';
import { outilsAbsents } from './outils-porte.mjs';
import { commandesRelues } from './porte-du-run.mjs'; // L1240
import { rougeARepondre } from './plafond-escalade.mjs';
import { cite, refusDisparu } from './reponse-revue.mjs'; // L1307

/**
 * Avant la porte du run (npm ci joué ici, seul son échec est rendu) : la sortie à rendre quand l'environnement du worktree reste périmé,
 * null sinon (ou CADENCE_PORTE_ENV=jouer, dit dans le journal). `e` : l'état du run (id, worktree, cible). L963 : un package-lock.json changé par le
 * lot contre la cible fait jouer npm ci (la porte joue sur les node_modules de ce verrou, comme la CI) ; npm ci qui refuse ce verrou rend
 * `{ rouge }` : une porte rouge du lot, que la session corrige, pas un environnement à remettre à niveau par le lead.
 */
export function perimeDuRun(e, out, env = process.env, commandes = []) {
  // L1135 : un outil de la porte absent du PATH (mvn) rendait une porte rouge, puis des sessions de correction qui n'y pouvaient rien
  const outils = outilsDuRun(e, { commandes, env, qui: 'porte du run', out, suite: 'porte jouée' });
  // L1239 : la session a pu rejouer npm ci, la cible vivante d'un lien file: se relit dans l'arbre principal (`principal`, pas `arbre` : le geste reste au worktree)
  const p = outils.length ? outils : remettreANiveau({ qui: 'porte du run', racine: e.worktree, principal: e.repo, env, out, reference: e.cible }).problemes;
  if (!p.length) return null;
  const refuse = p.find((x) => x.verrouRefuse);
  if (refuse) return { rouge: rougeDuVerrou(refuse) };
  const lignes = lignesPerime('porte du run', p);
  if (ignorerPerime(env)) {
    out(['porte du run : environnement périmé, porte jouée quand même (CADENCE_PORTE_ENV=jouer) — un rouge peut venir de lui :', ...lignes.slice(1, -1)].join('\n'));
    return null;
  }
  noterPerime(e, p);
  return [...lignes, `  après la remise à niveau : cadence run --reponse ${e.id} "environnement remis à niveau" (la session reprend, puis la porte est rejouée)`].join('\n');
}

/**
 * Avant la porte du run, après le registre : `r`, le refus du registre (une porte rouge, perimeDuRun n'est alors pas joué). Rend `vieux`, l'environnement
 * périmé à rendre au lead (état environnement-perime), et `rouge`, la sortie d'une porte rouge du lot (le refus du registre, ou L963 le verrou du lot
 * que npm ci refuse) ; null chacun sinon.
 */
export function environnementDuRun(e, out, r, env = process.env, commandes = []) {
  if (r) return { vieux: null, rouge: r };
  const v = perimeDuRun(e, out, env, commandes);
  return typeof v === 'string' ? { vieux: v, rouge: null } : { vieux: null, rouge: v?.rouge ?? null };
}

/** La sortie de porte rouge d'un verrou du lot que npm ci refuse : sa cause et le geste attendu de la session. */
export const rougeDuVerrou = (x) => [`porte du run : le package-lock.json du lot est refusé par npm ci, comme il le sera en CI (L963) :`, `  - ${x.probleme}`,
  '  à corriger dans le lot : npm install dans ce dossier (package.json et package-lock.json accordés), puis commiter les deux ensemble'].join('\n');

/**
 * Au lancement, avant la session. Lit (et remet à niveau par npm ci) l'environnement du worktree de `e`, dont les dépendances viennent de l'arbre
 * principal `e.repo` (que nomment les remises à niveau : le prochain run en reprend les node_modules). Rend le détail du refus quand il reste périmé, null
 * sinon (à jour, remis à niveau, ou CADENCE_PORTE_ENV=jouer, dit par `out`).
 */
export function perimeAuLancement(e, out, env = process.env, commandes = []) {
  const qui = `cadence run ${e.id} (lancement)`;
  // L1135 : un outil de la porte absent refuse en quelques secondes, sans npm ci ; un Node refusé l'est avant tout npm ci (nodeDAbord)
  const outils = outilsDuRun(e, { commandes, env, qui, out, suite: 'session lancée' });
  const p = outils.length ? outils : remettreANiveau({ qui, racine: e.worktree, arbre: e.repo, env, out, par: 'le lancement du run', nodeDAbord: true }).problemes;
  if (!p.length) return null;
  const problemes = lignesPerime(qui, p).slice(1, -1);
  if (p.some((x) => x.interrompu)) return interrompuAuLancement(e, qui, p); // L1061 : Ctrl-C n'est pas un faux positif, CADENCE_PORTE_ENV n'y change rien
  if (ignorerPerime(env)) {
    out([`${qui} : environnement périmé, session lancée quand même (${JOUER_QUAND_MEME}=jouer) — la porte le dira aussi :`, ...problemes].join('\n'));
    return null;
  }
  noterPerime(e, p);
  return [
    `${qui} : environnement périmé, la porte du run le refuserait après le travail : aucune session lancée (0 $), worktree et branche retirés :`,
    ...problemes,
    '  après la remise à niveau : relance la même commande cadence run (rien à reprendre par --reponse)',
    `  (faux positif : ${JOUER_QUAND_MEME}=jouer lance la session quand même)`,
  ].join('\n');
}

/** Le relancement d'un run arrêté avant sa session : rien à reprendre par --reponse (la session n'existe pas). */
const RELANCER_RUN = 'relance la même commande cadence run (rien à reprendre par --reponse : aucune session n\'a été lancée)';

/** L1061 : npm ci du lancement interrompu (Ctrl-C, kill) : le run est refusé comme un environnement périmé, son geste est de relancer. */
function interrompuAuLancement(e, qui, p) {
  noterPerime(e, p);
  e.interrompu_au_lancement = true;
  return [`${qui} : npm ci interrompu pendant la vérification de l'environnement : aucune session lancée (0 $), worktree et branche retirés :`,
    ...lignesPerime(qui, p.filter((x) => x.interrompu)).slice(1, -1), `  ensuite : ${RELANCER_RUN}`].join('\n');
}

/** La commande qui rejoue une reprise : réponse citée pour le shell, ses --piece (L1307) et --fond gardés quand la reprise les avait (L1061). */
export const commandeReprise = (id, texte, fond, pieces = []) => `cadence run --reponse ${id} ${cite(texte)}${pieces.map((p) => ` --piece ${cite(p)}`).join('')}${fond ? ' --fond' : ''}`;

/**
 * --reponse sur un run rendu environnement-perime à la porte. Avant d'appeler Claude, l'environnement du worktree est relu et remis à
 * niveau comme à la porte (npm ci, Node d'abord) ; s'il reste périmé, rend le détail du refus (aucune session, 0 $, le geste puis la même reprise), null sinon
 * (à jour, ou CADENCE_PORTE_ENV=jouer, dit par `out`). Un run dans un autre état n'est pas relu ici. `texte` : la réponse, redonnée dans la commande à rejouer.
 */
export function perimeALaReprise(e, out, texte, env = process.env, { fond = false, pieces = [] } = {}) {
  if (e.etat !== 'environnement-perime' || e.perime_au_lancement) return null;
  const qui = `cadence run ${e.id} (reprise)`;
  // L1240 : les outils de la porte telle que le worktree la dit maintenant (elle a pu changer depuis l'arrêt, le PATH aussi) ; les noms notés à l'arrêt
  // (L1135) ne servent que si elle ne se lit pas
  const commandes = commandesRelues(e.worktree, e.cible), porte = commandes ? { commandes } : { noms: e.outils_absents ?? [] };
  const outils = outilsDuRun(e, { ...porte, env, qui, out, suite: 'session reprise' });
  const p = outils.length ? outils : remettreANiveau({ qui, racine: e.worktree, principal: e.repo, env, out, par: 'la reprise du run', nodeDAbord: true }).problemes; // L1239, comme la porte
  if (!p.length) { delete e.perime; delete e.outils_absents; return null; }
  const problemes = lignesPerime(qui, p).slice(1, -1);
  if (p.some((x) => x.interrompu)) return interrompuALaReprise(e, qui, p, commandeReprise(e.id, texte, fond, pieces)); // revue du 10-12 : Ctrl-C n'est pas un faux positif
  if (ignorerPerime(env)) {
    out([`${qui} : environnement périmé, session reprise quand même (${JOUER_QUAND_MEME}=jouer) — la porte le dira aussi :`, ...problemes].join('\n'));
    return null;
  }
  noterPerime(e, p);
  return [
    `${qui} : environnement toujours périmé : aucune session lancée (0 $), le run reste environnement-perime :`,
    ...problemes,
    `  après la remise à niveau, puis : ${commandeReprise(e.id, texte, fond, pieces)}`,
    `  (faux positif : ${JOUER_QUAND_MEME}=jouer reprend la session quand même)`,
  ].join('\n');
}

/**
 * Revue du 10-12 : npm ci de la reprise interrompu (Ctrl-C) ; avant, le refus disait « environnement toujours périmé » et CADENCE_PORTE_ENV=jouer
 * reprenait la session malgré l'arrêt demandé. L'environnement n'a pas été jugé : le geste est de rejouer la même reprise.
 */
function interrompuALaReprise(e, qui, p, reprise) {
  noterPerime(e, p);
  return [`${qui} : npm ci interrompu pendant la vérification de l'environnement : aucune session lancée (0 $), le run reste environnement-perime :`,
    ...lignesPerime(qui, p.filter((x) => x.interrompu)).slice(1, -1), `  ensuite, la même reprise : ${reprise}`].join('\n');
}

/**
 * Revue du 10-12 : le verrou d'un run tenu sans session, par son lancement (rôle `lancement` : vérification de l'environnement, npm ci) ou par une
 * reprise --fond qui le relit avant de se détacher (rôle `reprise`, scripts/reponse-fond.mjs) ; le refus le dit au lieu d'« une session tourne déjà ».
 * `p` : le porteur vivant (pid, rôle) ; pour un autre rôle, `sinon` (null par défaut). Sans le préfixe « cadence run : ».
 */
export function refusTenuSansSession(id, p, sinon = null) {
  if (p?.role === 'lancement') return `${id} vérifie son environnement au lancement (processus ${p.pid}, npm ci possible), aucune session encore : attends la fin du lancement`;
  if (p?.role === 'reprise') return `une reprise --fond de ${id} relit son environnement avant de partir (processus ${p.pid}, npm ci possible) : attends sa fin`;
  // Revue du 11-12 : --clore prend le verrou (avant, il le lisait seulement : une reprise partie juste après voyait son worktree retiré sous elle)
  if (p?.role === 'cloture') return `un cadence run --clore de ${id} est en cours (processus ${p.pid}) : attends sa fin`;
  return sinon;
}

/**
 * Revue du 11-12 : l'état d'un run lu juste avant sa ligne de --liste, avec l'état vu. Avant, tous les états étaient chargés d'abord et les verrous lus
 * au fil de l'affichage : un run chargé « en-cours » (ou en lancement) qui finissait entre-temps, verrou rendu, était dit interrompu, ou « arrêté
 * pendant son lancement, à relancer ». Un run écrit son état final avant de rendre son verrou : « en-cours » sans porteur est donc relu une fois, et
 * n'est interrompu que s'il l'est encore. `lire` : l'état du fichier ; `occupant` : le porteur vivant de son verrou, ou null.
 */
export function etatFrais(fichier, lire, occupant) {
  const e = lire(fichier);
  if (e.etat !== 'en-cours' || occupant(fichier)) return { e, vu: e.etat };
  const relu = lire(fichier);
  return { e: relu, vu: relu.etat === 'en-cours' ? 'interrompu' : relu.etat };
}

/**
 * Un run qui vit ou se reprend (--reponse) : --clore le refuse tant que sa tête n'est pas sur sa cible (v2/src/run/clore.ts). L1297 : la salle lit
 * la même liste, elle ne conseille pas --clore pour lui.
 */
export const REPRENABLES = ['en-cours', 'interrompu', 'attente', 'quota'];

/**
 * Revue du 11-12 (salle des machines) : le geste d'un run arrêté sans session, que --reponse refuse (refusReponse) ; null quand le run se reprend.
 * `mort` : aucun processus vivant ne tient le run.
 */
export function gesteSansSession(e, mort) {
  if (e.lancement) return mort ? `cadence run --clore ${e.id}, puis relancer la même commande cadence run` : null;
  if (e.interrompu_au_lancement) return 'relancer la même commande cadence run';
  return e.perime_au_lancement ? 'remettre l\'environnement à niveau (cadence run --liste), puis relancer la même commande cadence run' : null;
}

/**
 * La cause (première ligne, sans la fin de sortie de npm) et la commande de chaque problème, gardées dans l'état pour --liste ; L1135 : les
 * outils de la porte introuvables, que la reprise cherche à nouveau si la porte du worktree ne se lit plus (L1240).
 */
function noterPerime(e, p) {
  e.perime = p.map((x) => ({ probleme: x.probleme.split('\n')[0].replace(/ :$/, ''), remede: x.remede }));
  const outils = p.flatMap((x) => (x.outil ? [x.outil] : []));
  if (outils.length) e.outils_absents = outils;
  else delete e.outils_absents;
}

/**
 * L1135 : les outils de la porte (`commandes`, ou les `noms` d'une reprise dont la porte ne se lit pas) introuvables sur le PATH du run, en problèmes ; CADENCE_PORTE_ENV=jouer
 * les dit par `out` (`suite` : ce qui est joué quand même) et n'en rend aucun.
 */
function outilsDuRun(e, { commandes, noms, env, qui, out, suite }) {
  const p = outilsAbsents({ commandes, noms, cwd: e.worktree, env, qui, out });
  if (!p.length || !ignorerPerime(env)) return p;
  out([`${qui} : outil de la porte introuvable, ${suite} quand même (${JOUER_QUAND_MEME}=jouer) — la porte le dira aussi :`, ...lignesPerime(qui, p).slice(1, -1)].join('\n'));
  return [];
}

/** --liste : sous un run environnement-perime, la cause et la commande de chaque problème noté ; [] sinon. */
export const lignesListePerime = (e) => (e.etat === 'environnement-perime' ? (e.perime ?? perimeDuDetail(e.detail)).flatMap((x) => [`    cause : ${x.probleme}`, `    remise à niveau : ${x.remede}`]) : []);

/**
 * L1061 : un état écrit avant L1057 r1 n'a pas `perime` ; ses problèmes sont relus dans son détail (lignesPerime : « - <cause> » sur la ligne
 * qui l'ouvre, puis « remise à niveau : <commande> »), la sortie de npm ci (lignes « | ») laissée.
 */
function perimeDuDetail(detail) {
  const lus = [];
  for (const l of String(detail ?? '').split('\n')) {
    const cause = /^ {2}- (.*)$/.exec(l), remede = /^ {4}remise à niveau : (.*)$/.exec(l);
    if (cause) lus.push({ probleme: cause[1].replace(/ :$/, ''), remede: '' });
    else if (remede && lus.length && !lus.at(-1).remede) lus.at(-1).remede = remede[1];
  }
  return lus.filter((x) => x.remede);
}

/**
 * Le run `e` refusé au lancement (`detail`, rendu par perimeAuLancement) : `retirer` enlève worktree, branche et réglages, l'état est sauvé
 * en environnement-perime (`perime_au_lancement`, 0 $) et sa ligne de fin dite, comme un run rendu au plafond dès son lancement.
 */
export function refuserAuLancement(e, detail, o) {
  const r = { ...e, etat: 'environnement-perime', detail, cout_usd: 0, perime_au_lancement: true };
  o.retirer(r);
  o.out(`cadence run ${r.id} : ${r.etat} · 0 s · 0.00 $\n${detail}`);
  return o.sauver(r);
}

/**
 * Au lancement, l'état du run `e` écrit et verrouillé (visible pendant npm ci, un Ctrl-C ne laisse pas un worktree sans état), puis
 * son environnement lu ; rend l'état refusé (verrou rendu) quand il reste périmé, null pour lancer la session (le verrou reste à l'appelant).
 */
export function demarrerOuRefuser(e, o) {
  // Revue du 10-12 : un --reponse ou --clore pendant ce temps dit le lancement, pas « une session tourne déjà ». Revue du 11-12 : le verrou est pris
  // avant que l'état paraisse (avant : état « en-cours » sans porteur un instant, que --liste disait arrêté pendant son lancement)
  o.verrouiller(e, 'lancement');
  let vieux;
  try {
    e.lancement = true; // L1061 : un processus tué pendant la vérification (kill -9, PC éteint) laisse un run sans session : --liste et --reponse le disent
    o.sauver(e);
    // L922/t11 : la connexion de Claude Code d'abord (`o.a`, les arguments du run) ; perdue, le run est rendu sans session
    const perdue = o.a ? connexionPerdue(e.repo, o.a) : null;
    vieux = perdue ?? perimeAuLancement(e, o.out, undefined, o.commandes); // L1135 : les commandes de la porte, dont les outils sont cherchés
    delete e.lancement;
    if (perdue) return refuserPourConnexion(e, perdue, o);
    if (vieux) return refuserAuLancement(e, vieux, o);
    o.sauver(e);
    return null;
  } finally {
    if (vieux !== null) o.rendre();
  }
}

/**
 * --reponse : un run refusé au lancement n'a rien à reprendre (lève). Un run rendu environnement-perime à la porte est relu par
 * perimeALaReprise avant d'appeler Claude ; toujours périmé, son détail devient le refus, sauvé par `o.sauver`, et la reprise lève sans session.
 * L1307 : avant ce npm ci et toute écriture, un run dont le worktree ou la session n'existe plus lève (refusDisparu, code de sortie 3).
 */
export function refusReponse(e, o) {
  refusReponseConnexion(e); // L922/t11 : rendu pour la connexion au lancement, rien à reprendre
  if (e.lancement) {
    throw new Error(`cadence run : ${e.id} s'est arrêté pendant son lancement (vérification de l'environnement), avant toute session (L1061) : rien à reprendre ; `
      + `retire son worktree et sa branche (cadence run --clore ${e.id}), puis ${RELANCER_RUN}`);
  }
  if (e.interrompu_au_lancement) throw new Error(`cadence run : ${e.id} n'a lancé aucune session (npm ci interrompu au lancement, L1061) : ${RELANCER_RUN}`);
  if (!e.perime_au_lancement) {
    rougeARepondre(e); // L971 : rendu au plafond dès son lancement, ni session ni worktree à chercher
    if (o) refusDisparu(e, o);
    const vieux = o ? perimeALaReprise(e, o.out, o.texte, undefined, o) : null;
    if (!vieux) return;
    e.detail = vieux;
    o.sauver(e);
    throw new Error(vieux);
  }
  throw new Error(`cadence run : ${e.id} n'a lancé aucune session (environnement périmé au lancement, L1057) : rien à reprendre ; `
    + 'remets l\'environnement à niveau (geste dans son détail : cadence run --liste), puis relance la même commande cadence run');
}

/** --liste : un run refusé au lancement n'a ni branche ni worktree, son état le dit au lieu d'un « commits absents : inconnu ». */
export const listePerimeAuLancement = (e) => {
  if (e.interrompu_au_lancement) return `${e.etat} (L1061 : npm ci interrompu au lancement, aucune session, 0 $, ni worktree ni branche ; relancer la même commande cadence run)`;
  return e.perime_au_lancement ? `${e.etat} (L1057 : refusé au lancement, aucune session, 0 $, ni worktree ni branche ; relancer après la remise à niveau)` : null;
};

/**
 * --liste : `interrompu`, un run dont la session se reprend par --reponse (en-cours, processus mort) ; `note`, le geste d'un run arrêté pendant son
 * lancement, avant toute session (L1061), au lieu d'un « reprendre : --reponse » vers une session qui n'existe pas. `vu` : l'état vu (etatVu).
 * Un run clos ne se reprend plus, quel que soit l'état où il a été clos (L1188).
 */
export function repriseListe(e, vu) {
  if (e.clos) return { interrompu: false, note: '' };
  const lancement = vu === 'interrompu' && e.lancement === true;
  return { interrompu: vu === 'interrompu' && !lancement, note: lancement ? noteLancementInterrompu(e) : '' };
}

/**
 * --clore, qui tient le verrou du run (revue du 11-12) : l'état vu. `p` : le porteur vivant qui tenait déjà le verrou (le run est alors vu par
 * `etatVu`), null quand il est à --clore : aucun processus ne joue ce run, « en-cours » est donc interrompu.
 */
export const vuSousVerrou = (e, p, etatVu) => (p ? etatVu(e) : e.etat === 'en-cours' ? 'interrompu' : e.etat);

/** --clore : un run arrêté pendant son lancement (L1061) n'a aucune session à reprendre, il se clôt ; sinon son état vu. */
export const vuReprise = (e, vu) => (e.lancement ? 'arrete-au-lancement' : vu);

const noteLancementInterrompu = (e) => `arrêté pendant son lancement, avant toute session (L1061) : rien à reprendre ; worktree et branche : cadence run --clore ${e.id}, `
  + 'puis relancer la même commande cadence run';
