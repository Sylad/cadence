// L1073 : ce que la porte de `cadence run` fait du cadence.yaml du commit qu'elle intègre, jugé par la porte de livraison du lead (`refusAuCommit`, la
// fonction de `cadence verify --gate`). Vécu 04-12 (evatosorus L57) : porte.testReplay sur une porte composée, accepté par la porte du run, refusé par
// celle du lead (code 2) à la livraison, après un run vert. Chargé par la porte du run par scripts/config-du-lead.mjs, depuis le même paquet.
import { lireConfigDeLaPorte, raisonDuRefus } from '../porte/porte-du-lead.js';
import { lireCopie, texteAuSha } from './config-au-sha.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

type Juge = (racine: string, rev: string) => string | null;
type Lieu = { worktree: string; cible: string };

/**
 * L1073 : pourquoi la porte de livraison de cette cadence refuserait le cadence.yaml du commit `rev` de `racine`, ou null (accepté, ou absent : la porte
 * lit alors les défauts). La porte de `cadence run` l'appelle sur le commit qu'elle va intégrer, après la régénération : un run vert dont le lead
 * refuse la config ne doit pas exister. Un commit ou un blob illisible est un refus qui le dit, jamais « accepté ».
 */
export function refusAuCommit(racine: string, rev: string): string | null {
  const r = gitSpawnSync(['rev-parse', '--verify', '-q', `${rev}^{commit}`], { cwd: racine, encoding: 'utf8' });
  if (r.status !== 0) return `commit ${rev} introuvable dans ${racine}`;
  const sha = r.stdout.trim();
  const nom = `cadence.yaml de ${sha.slice(0, 7)}`;
  try {
    const texte = texteAuSha(racine, sha);
    if (texte !== null) lireCopie(texte, nom, lireConfigDeLaPorte);
    return null;
  } catch (e) {
    return raisonDuRefus(e, nom);
  }
}


/** Ce que la porte du lead refuse au commit du run : `refus`, sa raison ; `duRun` : la config de la cible est acceptée, c'est le run qui l'a fait refuser. */
export interface ConfigRefusee { refus: string; duRun: boolean }

/**
 * Le cadence.yaml de HEAD du worktree (le commit qui sera intégré) jugé par la porte du lead, ou null s'il est accepté. `duRun` : celui de `cible` est
 * accepté, le refus vient donc des commits du run (la session, ou run.regenerate) — c'est un rouge que la session corrige ; sinon la cible est refusée
 * elle aussi, ce n'est pas au run de la réparer. Deux jugements, pas une comparaison des textes : un run qui ne fait que reformater un fichier déjà
 * refusé ne se voit pas rendre la faute de la cible.
 */
export function configRefusee(e: Lieu, juger: Juge = refusAuCommit): ConfigRefusee | null {
  const refus = juger(e.worktree, 'HEAD');
  if (refus === null) return null;
  return { refus, duRun: juger(e.worktree, e.cible) === null };
}

/**
 * Le run s'arrête-t-il « sans porte » avant de jouer ? Oui quand aucune commande n'est à jouer, ou quand la porte du lead refuse aussi le cadence.yaml de
 * la cible (pas au run de le réparer : ni correction, ni --sans-porte proposé, le lead refuserait de livrer). Non quand le refus vient du run (porte.test: []
 * commité, second avis de la revue) : c'est un rouge, la porte « joue ». Avec --sans-porte, rien n'arrête le run : la décision du lead. Le détail :
 * `detailArret`.
 */
export function arretDuRun(commandes: number, e: Lieu, sansPorte?: boolean, juger: Juge = refusAuCommit): boolean {
  if (sansPorte) return false;
  const c = configRefusee(e, juger);
  return !c?.duRun && (commandes === 0 || c !== null);
}

/**
 * Le détail de l'état sans-porte (`arretDuRun`) : la porte du lead refuse aussi le cadence.yaml de la cible, quand il y a des commandes à jouer ; sinon le
 * refus des étapes (`etapes.refus`, orchestrate:…) ou l'absence de commande, comme avant L1073.
 */
export function detailArret(e: Lieu, etapes: { commandes: string[]; refus?: string }, juger: Juge = refusAuCommit): string {
  const c = etapes.commandes.length ? configRefusee(e, juger) : null;
  if (c && !c.duRun) return `cadence.yaml du run et de ${e.cible} refusé par la porte de livraison du lead (cadence verify --gate) : ${c.refus} — à corriger sur ${e.cible} : le lead refuserait de livrer`;
  return `${etapes.refus ? `cadence.yaml du run : ${etapes.refus}` : 'cadence.yaml du run ne déclare ni porte.test, ni porte.build, ni analyse'} : relance avec --sans-porte pour intégrer quand même`;
}

/** Le rouge rendu à la session quand ses commits font refuser cadence.yaml par la porte de livraison du lead. */
const rougeConfig = (refus: string): string => `cadence.yaml du run refusé par la porte de livraison du lead (cadence verify --gate, la même règle) : ${refus}`
  + ' — à corriger dans cadence.yaml : un run vert avec cette config serait refusé à la livraison';

/**
 * Le rouge de l'essai de porte : celui de npm ci (`rouge`, L963) et le refus de la config causé par le run, l'un à côté de l'autre (aucun ne remplace
 * l'autre : la session voit les deux) ; undefined s'il n'y en a aucun. La config est jugée APRÈS la régénération (`g`), qui peut commiter cadence.yaml ;
 * une régénération en échec a sa propre correction, la config n'est pas jugée sur ses restes.
 */
export function rougeAvecConfig(e: Lieu, rouge: string | null | undefined, g: { ok: boolean } | null, juger: Juge = refusAuCommit): string | undefined {
  const c = g?.ok === false ? null : configRefusee(e, juger);
  return [rouge, c?.duRun ? rougeConfig(c.refus) : undefined].filter((x): x is string => !!x).join('\n\n') || undefined;
}
