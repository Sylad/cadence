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
  return [...lignes, `  après la remise à niveau : cadence run --reponse ${e.id} "environnement remis à niveau" (la session reprend, puis la porte est rejouée)`].join('\n');
}

/**
 * L1057 : au lancement, avant la session. Lit (et remet à niveau par npm ci) l'environnement du worktree de `e`, dont les dépendances viennent de l'arbre
 * principal `e.repo` (que nomment les remises à niveau : le prochain run en reprend les node_modules). Rend le détail du refus quand il reste périmé, null
 * sinon (à jour, remis à niveau, ou CADENCE_PORTE_ENV=jouer, dit par `out`).
 */
export function perimeAuLancement(e, out, env = process.env) {
  const qui = `cadence run ${e.id} (lancement)`;
  const p = remettreANiveau({ qui, racine: e.worktree, arbre: e.repo, env, out, par: 'le lancement du run' }).problemes;
  if (!p.length) return null;
  const problemes = lignesPerime(qui, p).slice(1, -1);
  if (ignorerPerime(env)) {
    out([`${qui} : environnement périmé, session lancée quand même (${JOUER_QUAND_MEME}=jouer) — la porte le dira aussi :`, ...problemes].join('\n'));
    return null;
  }
  return [
    `${qui} : environnement périmé, la porte du run le refuserait après le travail : aucune session lancée (0 $), worktree et branche retirés :`,
    ...problemes,
    '  après la remise à niveau : relance la même commande cadence run (rien à reprendre par --reponse)',
    `  (faux positif : ${JOUER_QUAND_MEME}=jouer lance la session quand même)`,
  ].join('\n');
}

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

/** --reponse sur un run refusé au lancement : rien à reprendre (lève). */
export function refusReponse(e) {
  if (!e.perime_au_lancement) return;
  throw new Error(`cadence run : ${e.id} n'a lancé aucune session (environnement périmé au lancement, L1057) : rien à reprendre ; `
    + 'remets l\'environnement à niveau (geste dans son détail : cadence run --liste), puis relance la même commande cadence run');
}

/** --liste : un run refusé au lancement n'a ni branche ni worktree, son état le dit au lieu d'un « commits absents : inconnu ». */
export const listePerimeAuLancement = (e) => (e.perime_au_lancement
  ? `${e.etat} (L1057 : refusé au lancement, aucune session, 0 $, ni worktree ni branche ; relancer après la remise à niveau)`
  : null);
