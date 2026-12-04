// L764, L906, L1057 : l'environnement d'un cadence run (v2/src/run/run.ts), lu par scripts/environnement-porte.mjs comme `cadence verify --gate`.
// L1057 (retour du compte pro du 03-12) : ~25 $ de session perdus sur un run rendu environnement-perime à la porte (npm ci en échec, ou Node du PATH hors
// de .nvmrc / engines.node), alors que rien de cela ne dépendait du travail. La même lecture et la même remise à niveau que la porte sont donc jouées au
// lancement, dans le worktree juste créé, avant la session : node_modules en retard sur package-lock.json est remis à niveau par npm ci (la porte n'aura
// plus à le faire) ; ce qui reste périmé refuse le run sans session, 0 $, ni worktree ni branche, avec le geste. JavaScript sans dépendance ; sa
// déclaration est environnement-run.d.mts.
import { ignorerPerime, JOUER_QUAND_MEME, lignesPerime, remettreANiveau } from './environnement-porte.mjs';

/**
 * Avant la porte du run (L764, L906 : npm ci joué ici, seul son échec est rendu) : la sortie à rendre quand l'environnement du worktree reste périmé,
 * null sinon (ou CADENCE_PORTE_ENV=jouer, dit dans le journal). `e` : l'état du run (id, worktree).
 */
export function perimeDuRun(e, out, env = process.env) {
  const p = remettreANiveau({ qui: 'porte du run', racine: e.worktree, env, out }).problemes;
  if (!p.length) return null;
  const lignes = lignesPerime('porte du run', p);
  if (ignorerPerime(env)) {
    out(['porte du run : environnement périmé, porte jouée quand même (CADENCE_PORTE_ENV=jouer) — un rouge peut venir de lui :', ...lignes.slice(1, -1)].join('\n'));
    return null;
  }
  noterPerime(e, p);
  return [...lignes, `  après la remise à niveau : cadence run --reponse ${e.id} "environnement remis à niveau" (la session reprend, puis la porte est rejouée)`].join('\n');
}

/**
 * L1057 : au lancement, avant la session. Lit (et remet à niveau par npm ci) l'environnement du worktree de `e`, dont les dépendances viennent de l'arbre
 * principal `e.repo` (que nomment les remises à niveau : le prochain run en reprend les node_modules). Rend le détail du refus quand il reste périmé, null
 * sinon (à jour, remis à niveau, ou CADENCE_PORTE_ENV=jouer, dit par `out`).
 */
export function perimeAuLancement(e, out, env = process.env) {
  const qui = `cadence run ${e.id} (lancement)`;
  // Revue L1057 r1 (m5) : un Node refusé l'est avant tout npm ci (nodeDAbord)
  const p = remettreANiveau({ qui, racine: e.worktree, arbre: e.repo, env, out, par: 'le lancement du run', nodeDAbord: true }).problemes;
  if (!p.length) return null;
  const problemes = lignesPerime(qui, p).slice(1, -1);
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

/**
 * Revue L1057 r1 (M2) : --reponse sur un run rendu environnement-perime à la porte. Avant d'appeler Claude, l'environnement du worktree est relu et remis à
 * niveau comme à la porte (npm ci, Node d'abord) ; s'il reste périmé, rend le détail du refus (aucune session, 0 $, le geste puis la même reprise), null sinon
 * (à jour, ou CADENCE_PORTE_ENV=jouer, dit par `out`). Un run dans un autre état n'est pas relu ici. `texte` : la réponse, redonnée dans la commande à rejouer.
 */
export function perimeALaReprise(e, out, texte, env = process.env) {
  if (e.etat !== 'environnement-perime' || e.perime_au_lancement) return null;
  const qui = `cadence run ${e.id} (reprise)`;
  const p = remettreANiveau({ qui, racine: e.worktree, env, out, par: 'la reprise du run', nodeDAbord: true }).problemes;
  if (!p.length) { delete e.perime; return null; }
  const problemes = lignesPerime(qui, p).slice(1, -1);
  if (ignorerPerime(env)) {
    out([`${qui} : environnement périmé, session reprise quand même (${JOUER_QUAND_MEME}=jouer) — la porte le dira aussi :`, ...problemes].join('\n'));
    return null;
  }
  noterPerime(e, p);
  return [
    `${qui} : environnement toujours périmé : aucune session lancée (0 $), le run reste environnement-perime :`,
    ...problemes,
    `  après la remise à niveau, puis : cadence run --reponse ${e.id} ${JSON.stringify(texte)}`,
    `  (faux positif : ${JOUER_QUAND_MEME}=jouer reprend la session quand même)`,
  ].join('\n');
}

/** Revue L1057 r1 (m4) : la cause (première ligne, sans la fin de sortie de npm) et la commande de chaque problème, gardées dans l'état pour --liste. */
function noterPerime(e, p) {
  e.perime = p.map((x) => ({ probleme: x.probleme.split('\n')[0].replace(/ :$/, ''), remede: x.remede }));
}

/** --liste (revue L1057 r1, m4) : sous un run environnement-perime, la cause et la commande de chaque problème noté ; [] sinon. */
export const lignesListePerime = (e) => (e.etat === 'environnement-perime' ? (e.perime ?? []).flatMap((x) => [`    cause : ${x.probleme}`, `    remise à niveau : ${x.remede}`]) : []);

/**
 * L1057 : le run `e` refusé au lancement (`detail`, rendu par perimeAuLancement) : `retirer` enlève worktree, branche et réglages, l'état est sauvé
 * en environnement-perime (`perime_au_lancement`, 0 $) et sa ligne de fin dite, comme un run rendu au plafond dès son lancement (L971).
 */
export function refuserAuLancement(e, detail, o) {
  const r = { ...e, etat: 'environnement-perime', detail, cout_usd: 0, perime_au_lancement: true };
  o.retirer(r);
  o.out(`cadence run ${r.id} : ${r.etat} · 0 s · 0.00 $\n${detail}`);
  return o.sauver(r);
}

/**
 * L1057 : au lancement, l'état du run `e` écrit et verrouillé (revue r1, m5 : visible pendant npm ci, un Ctrl-C ne laisse pas un worktree sans état), puis
 * son environnement lu ; rend l'état refusé (verrou rendu) quand il reste périmé, null pour lancer la session (le verrou reste à l'appelant).
 */
export function demarrerOuRefuser(e, o) {
  o.sauver(e);
  o.verrouiller(e);
  let vieux;
  try {
    vieux = perimeAuLancement(e, o.out);
    return vieux ? refuserAuLancement(e, vieux, o) : null;
  } finally {
    if (vieux !== null) o.rendre();
  }
}

/**
 * --reponse : un run refusé au lancement n'a rien à reprendre (lève). Revue L1057 r1 (M2) : un run rendu environnement-perime à la porte est relu par
 * perimeALaReprise avant d'appeler Claude ; toujours périmé, son détail devient le refus, sauvé par `o.sauver`, et la reprise lève sans session.
 */
export function refusReponse(e, o) {
  if (!e.perime_au_lancement) {
    const vieux = o ? perimeALaReprise(e, o.out, o.texte) : null;
    if (!vieux) return;
    e.detail = vieux;
    o.sauver(e);
    throw new Error(vieux);
  }
  throw new Error(`cadence run : ${e.id} n'a lancé aucune session (environnement périmé au lancement, L1057) : rien à reprendre ; `
    + 'remets l\'environnement à niveau (geste dans son détail : cadence run --liste), puis relance la même commande cadence run');
}

/** --liste : un run refusé au lancement n'a ni branche ni worktree, son état le dit au lieu d'un « commits absents : inconnu ». */
export const listePerimeAuLancement = (e) => (e.perime_au_lancement
  ? `${e.etat} (L1057 : refusé au lancement, aucune session, 0 $, ni worktree ni branche ; relancer après la remise à niveau)`
  : null);
