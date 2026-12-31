// L875 : écran neuf, maquette validée par l'humain avant tout code (idée de Sylvain, 25-11 : la revue UX se fait sur la maquette, avant le dev).
// Pour un lot du plan qui ajoute un écran (`screen: page`), cadence run demande d'abord une maquette statique 1440 et 390 px, rangée hors du dépôt, puis
// une question : le run s'arrête en attente. La réponse de l'humain (validation ou corrections) reprend la même session, qui code à partir de la maquette
// validée et de la demande brute, sans fiche figée ni tests d'acceptation scellés (cause 1 de l'échec de cadence V1).
// Garde mécanique : tant que la maquette n'a pas été soumise (page et deux captures présentes au moment d'une question), le run ne joue ni porte ni
// intégration, même si la session a commité. `cadence run --sans-maquette` retire l'étape : c'est le bras témoin de la mesure au banc ; l'étape est
// retirée si elle ne gagne pas (docs/v2/2026-11-09-cadence-run.md, « Écran neuf : maquette d'abord »). JavaScript, comme nouveautes-du-run.mjs : v2 l'importe.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { lotDuPlan } from './nouveautes-du-run.mjs';

/** Les largeurs de la maquette, en px : grand écran et téléphone. */
export const LARGEURS = [1440, 390];
/** Les fichiers qu'une maquette soumise doit avoir dans son dossier. */
export const PIECES_MAQUETTE = ['index.html', ...LARGEURS.map((l) => `maquette-${l}.png`)];
/** Le dossier de la maquette d'un run : à côté du worktree, hors du dépôt (comme les captures), jamais commité. */
export const dossierMaquette = (worktree) => `${worktree}.maquette`;

/** Le lot du plan ajoute un écran : `screen: page` (sous-tâche et format de plan mappé compris, lus par lotDuPlan). Sans plan ou sans lot : non. */
export function lotEcranNeuf(repo, lot) {
  const s = lotDuPlan(repo, lot)?.screen;
  return typeof s === 'string' && s.trim() === 'page';
}

/** L'étape maquette est active pour ce run : le lot ajoute un écran et le run n'est pas le bras témoin (`--sans-maquette`). Lue par la consigne
 * (v2/src/run/lot-visible.ts) et par le paragraphe des vérifications du brief, qui ne demande alors ni fiche, ni `cadence spec check`, ni tests
 * scellés (scripts/commandes-du-brief.mjs, L875/t1). */
export const etapeMaquette = (repo, lot, sansMaquette = false) => !sansMaquette && lotEcranNeuf(repo, lot);

/** L'état de départ de l'étape, posé au lancement d'un run de lot d'écran neuf (`maquette` de l'état du run). */
export const maquetteDemandee = (worktree, maintenant = new Date()) => ({ etat: 'demandee', dossier: dossierMaquette(worktree), demandee: maintenant.toISOString() });

/** L1327 : l'écran a sa spec relue ; l'humain valide la maquette du dépôt, déjà passée par les relecteurs, pas une maquette refaite par la session. */
function consigneMaquetteRelue(lot, dossier, maquettes) {
  return [
    `Maquette d'abord (obligatoire) : le lot ${lot} ajoute un écran (\`screen: page\` au plan). Sa maquette existe et les relecteurs l'ont déjà relue : `
    + `${maquettes.map((m) => `\`${m}\``).join(', ')}. L'humain la valide avant tout code de l'écran, et sans rien commiter :`,
    `- Copie-la, avec les fichiers qu'elle charge : \`${dossier}/index.html\`, hors du dépôt. N'en dessine pas une autre ; ne la change que là où la demande ci-dessus la contredit.`,
    `- Capture-la à ${LARGEURS.map((l) => `${l} px`).join(' et à ')} de large : ${LARGEURS.map((l) => `\`${dossier}/maquette-${l}.png\``).join(', ')}.`,
    '- Pose ensuite ta question : dans le fichier de question, le chemin de la maquette et de ses deux captures, et ce que l\'écran montre et permet. '
    + 'Puis arrête-toi : le run ne va pas plus loin tant que l\'humain n\'a pas répondu.',
    '- À la réponse : si elle corrige la maquette, corrige ta copie, refais les deux captures et repose la question ; si elle la valide, code l\'écran à partir '
    + 'de la maquette validée, de sa fiche et de la demande ci-dessus. Reporte alors dans la fiche et la maquette du dépôt les corrections de l\'humain, commitées avec '
    + 'le code. N\'écris pour ce lot ni autre fiche ni tests d\'acceptation scellés ; tes tests unitaires restent les tiens.',
  ].join('\n') + '\n\n';
}

/** Le paragraphe du brief : la maquette d'abord, la question, puis le code à partir de la maquette validée et de la demande brute. `relues` : les maquettes
 * du dépôt que la spec du lot a déjà fait relire (L1327). */
export function consigneMaquette(lot, dossier, relues = []) {
  if (relues.length) return consigneMaquetteRelue(lot, dossier, relues);
  return [
    `Maquette d'abord (obligatoire) : le lot ${lot} ajoute un écran (\`screen: page\` au plan). Avant tout code de l'écran, et sans rien commiter :`,
    `- Écris une maquette statique de l'écran, dans le style du projet (ses couleurs, polices et composants existants), avec des données plausibles : `
    + `\`${dossier}/index.html\`, hors du dépôt. Elle montre l'écran rempli, et aussi vide, en chargement et en erreur quand ces états existent.`,
    `- Capture-la à ${LARGEURS.map((l) => `${l} px`).join(' et à ')} de large : ${LARGEURS.map((l) => `\`${dossier}/maquette-${l}.png\``).join(', ')}.`,
    '- Pose ensuite ta question : dans le fichier de question, le chemin de la maquette et de ses deux captures, ce que l\'écran montre et permet, '
    + 'et les choix que tu as faits faute de les trouver dans la demande. Puis arrête-toi : le run ne va pas plus loin tant que l\'humain n\'a pas répondu.',
    '- À la réponse : si elle corrige la maquette, corrige-la, refais les deux captures et repose la question ; si elle la valide, code l\'écran à partir '
    + 'de la maquette validée et de la demande ci-dessus. N\'écris pour ce lot ni fiche d\'écran (`fiche.yaml`) ni tests d\'acceptation scellés : '
    + 'la maquette validée et la demande sont la référence ; tes tests unitaires restent les tiens. La maquette n\'entre pas dans le dépôt.',
  ].join('\n') + '\n\n';
}

/** Les pièces de `PIECES_MAQUETTE` absentes du dossier. */
export const piecesManquantes = (dossier) => PIECES_MAQUETTE.filter((f) => !existsSync(join(dossier, f)));

/**
 * Après une session (`question` : elle a posé une question ; `id` : celui du run, pour la commande de reprise). Rend le nouvel état de l'étape, une ligne pour le journal et, s'il faut arrêter le run
 * faute de maquette soumise, le détail de l'arrêt (le run passe en attente, rien n'est jugé ni intégré).
 * - demandee + question, pièces complètes : soumise (ce que l'humain valide) ;
 * - demandee + question, pièces incomplètes : reste demandee, la question part quand même (elle peut porter sur autre chose), la ligne dit ce qui manque ;
 * - demandee sans question : arrêt « maquette non soumise », commits ou pas ;
 * - repondue + question : soumise de nouveau (maquette corrigée, ou autre question : l'humain répond, l'étape reste franchie) ;
 * - validée à un run précédent du lot (`validee_par`, L1128) + question : une question ordinaire, l'étape reste franchie.
 */
export function apresSession(m, question, { id = '<id>', maintenant = new Date() } = {}) {
  if (!m || m.validee_par) return { maquette: m };
  const quand = maintenant.toISOString();
  if (question) {
    const manque = m.etat === 'demandee' ? piecesManquantes(m.dossier) : [];
    if (manque.length) return { maquette: m, ligne: `maquette pas encore soumise : ${manque.join(', ')} absent${manque.length > 1 ? 's' : ''} de ${m.dossier}` };
    return { maquette: { ...m, etat: 'soumise', soumissions: [...(m.soumissions ?? []), quand] }, ligne: `maquette à valider : ${m.dossier} (${PIECES_MAQUETTE.join(', ')})` };
  }
  if (m.etat !== 'demandee') return { maquette: m };
  const manque = piecesManquantes(m.dossier);
  return { maquette: m, arret: `maquette non soumise (L875) : le lot ajoute un écran, la session a fini sans poser la maquette en question`
    + `${manque.length ? ` (absent : ${manque.join(', ')} dans ${m.dossier})` : ` (${m.dossier} est complet : la question manque)`} ; `
    + `rien n'est jugé ni intégré avant la validation de la maquette — la reprendre : cadence run --reponse ${id} "pose la maquette en question", `
    + 'ou clore le run et relancer avec --sans-maquette' };
}

/** Une réponse de l'humain à une maquette soumise : l'étape est franchie (validation ou corrections, que la session lit) ; sinon rien ne change. */
export function apresReponse(m, maintenant = new Date()) {
  if (m?.etat !== 'soumise') return m;
  return { ...m, etat: 'repondue', reponses: [...(m.reponses ?? []), maintenant.toISOString()] };
}
