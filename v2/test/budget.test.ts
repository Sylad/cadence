import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fusionnerBudgets, type Budget } from '../../scripts/fusion-budget.mjs';
import { BASE_L951 } from './budget-base.js';

// R29 : deux budgets distincts. Le noyau (le produit) reste petit ; la mesure (banc, séquence) a le sien.
// Les fichiers à la racine de src/ (cli.ts) comptent dans le noyau. R32 : v2/hooks (*.mjs, hors src) est le module `hooks` du noyau.
// L951 : seuls les modules présents ont un budget (« racine » : les fichiers à la racine de src/), chaque total est la somme de ses modules, et une hausse
// d'un module cite le lot dont une note du lead dit « budget <module> <n> » (hausses ; plafonds de base : BASE_L951, budget-base.ts).
// L1268 : ou elle est d'office, écrite par le lot seul avec sa raison et la version publiée : +150 au plus par lot et par module, 300 en tout
// depuis la dernière version publiée ; au-delà, la note du lead (controlerHausses, docs/v2/2026-11-07-cadence-2-design.md).
type Groupe = { total: number; modules: Record<string, number> };
type Hausse = { lot: string; module: string; budget: number; raison?: string; version?: string };
const PLAFOND_LOT = 150;
const PLAFOND_VERSION = 300;
const racine = join(import.meta.dirname, '..');
const depot = join(racine, '..');
const VERSION = (JSON.parse(readFileSync(join(depot, 'package.json'), 'utf8')) as { version: string }).version; // la dernière version publiée
const { hausses, ...budget } = JSON.parse(readFileSync(join(racine, 'budget.json'), 'utf8')) as Record<'noyau' | 'mesure', Groupe> & { hausses: Hausse[] };
const src = join(racine, 'src');
// L1268 : budget-geste-nominal-l1268.test.ts rejoue ce fichier devant un budget et une version où une hausse d'office a été écrite. Les mesures de
// lignes n'y sont pas rejouées : un vrai dépassement y répéterait son message avec les chiffres du rejeu, pas ceux du dépôt.
const rejeu = (globalThis as { rejeuBudgetL1268?: boolean }).rejeuBudgetL1268 === true;

function lignes(chemin: string): number {
  if (chemin === join(src, 'racine')) return fichiersRacine.reduce((n, f) => n + lignes(join(src, f)), 0); // module « racine » (L951)
  if (statSync(chemin).isDirectory()) return readdirSync(chemin).reduce((n, e) => n + lignes(join(chemin, e)), 0);
  return /\.(ts|mjs)$/.test(chemin) && !chemin.endsWith('.d.ts') ? readFileSync(chemin, 'utf8').split('\n').length : 0;
}
const entrees = readdirSync(src);
const dossiers = entrees.filter((e) => statSync(join(src, e)).isDirectory());
const chemin = (d: string) => (d === 'hooks' ? join(racine, 'hooks') : join(src, d)); // hooks : seul module hors de src
const modules = [...dossiers, 'hooks', 'racine'];
const fichiersRacine = entrees.filter((e) => !dossiers.includes(e));

describe('budget de lignes de v2/src (cause C4 de l\'échec du 07-11, R29)', () => {
  // L689 (décision de Sylvain du 13-11) : on ne tasse pas le code pour tenir le budget ; bench relevé de 800 à 984, ses lignes lisibles (bancs sans juge, en parallèle) ;
  // issue #57 : bench 998, run 455 : bras.ts rendu lisible (lire : le tour du travail décide, le dernier result donne le coût, l'erreur est nommée),
  // run.ts garde les messages de la session à toute fin (échec, délai, signal, quota), pas seulement au succès.
  // L722 : run 466 (+11 lignes), le départ du run nomme les fichiers non commités de l'arbre principal (même règle : pas de ligne tassée pour tenir le budget).
  // L723 : run 520, run.ts se rebase seul quand la cible avance pendant la porte (rebase, conflit rendu à la session, porte rejouée, arbre principal sale nommé).
  // L723 (revue, M1) : run 539, le conflit résolu va à l'état et au journal, le rapport du travail n'est plus remplacé par le « fini » de la résolution.
  // L722 (revue r1) : run 532 (-7), la lecture des fichiers non commités vient de scripts/arbre-non-commite.mjs, partagée avec src (la copie de run.ts est retirée).
  // L724 : run 557, la correction après porte rouge va à l'état et au journal, le rapport du travail n'est plus remplacé par le « fini » de la correction.
  // L724 (revue) : run 561 (+4), la reprise après quota pendant un conflit garde le rapport ; le dernier mot d'une session à sujet n'a plus qu'un mécanisme.
  // L728 (issue #58) : run 562 (+1, import de origineRapport dans cli.ts), --liste dit de quel tour vient le rapport.
  // L728 (revue) : run 569 (+7), la ligne --liste et la ligne de fin détassées (cinq et deux lignes), le type Etat étend EtatRapport (rapport.ts).
  // L726 : run 670 (+101), aiguillage de modèle (escalade.ts : Fable d'office à la 3e passe de correction du lot ou après deux revues non conformes ; chaque passe, son modèle et pourquoi).
  // L726 (revue) : run 695 (+25, 691 mesurées) : la correction après revue exige une revue non conforme neuve (revueApresIntegre), lignes à deux instructions détassées.
  // L730 (D-22) : bench 1080 (+82), mesure 1780 : garde proportionnée (banc mécanique avant publication, alerte du banc complet) et bench complet.ts, sans ligne tassée.
  // L730 (revue) : bench 1090 (+10), mesure 1790 : l'alerte du banc complet ne tombe que sur un banc complet vert qui rejoue chaque rouge en attente (même séquence).
  // L730 (revue 2) : bench 1100 (+10), mesure 1800 : la garde en quatre règles (une fonction, le banc rouge rejoué sur l'empreinte à publier, refus nommant les bancs à rejouer).
  // L730 (revue 3) : règle 2 bornée (un rejeu vert après le rouge, sur la version corrigée ou une suivante, lève l'alerte pour de bon), budget inchangé (1100 atteint).
  // L730 (décision de Sylvain du 15-11) : bench 1104 (+4), mesure 1804 : règle 1 bornée par GARDE_DEPUIS, les rouges d'avant la mise en service sont déjà arbitrés.
  // L733 : bench 1134 (+30), mesure 1834 : un bras qui ne livre que du plan ou de la doc rend le banc mécanique non mesurable (sansLivrable, verdict, garde), sans ligne tassée.
  // L734 : bench 1164 (+30), mesure 1864 : une suite rouge sous la charge des autres bancs est rejouée seule après eux (rejouerSuites), sans ligne tassée.
  // L733 (revue 2) : bench 1167 (+3), mesure 1867 : les cinq règles du banc non livré écrites en tête de verdictSansJuge, seule fonction qui les porte.
  // L736 : bench 1171 (+4), mesure 1871 : le banc court donne ses pièces au bras (piecesBanc) et le bras aiguillé garde le modèle de bras.yaml.
  // L737 : bench 1240 (+69), mesure 1940 : le temps tient compte du bruit de chaque banc (bruitParBanc, criteresTemps, lirePassages, empreinte du bras) et l'ordre des bras alterne d'un passage à l'autre.
  // L738 : bench 1320 (+80), mesure 2020 : le bruit d'un banc expire 14 jours après sa dernière paire A contre A (datePassage, pairesIdentiques, bancsARemesurer) et le samedi le remesure (bench bruit, A contre son jumeau), sans ligne tassée.
  // L738 (revue 1) : bench 1340 (+20), mesure 2040 : seules les paires A contre A du banc complet comptent pour le bruit (bruitDuSamedi, ecartPaire), seuil à la médiane des 3 dernières, sans ligne tassée.
  // L739 : bench 1343 (+3), mesure 2043 : les bancs du court (1, 3 et 7, le banc 7 remplace le banc 6) dans une seule constante, BANCS_COURT, que lisent la garde, les sous-commandes et les messages.
  // L742 (D-23 B) : bench 1493 (+150), sequence 702 (+2), mesure 2195 : chaque rapport note la version de Claude Code, le modèle exact de chaque bras, le contexte max et les
  // réglages suivis, et les compare au rapport précédent (environnement.ts, bench comparer), sans ligne tassée.
  // L745 (issue #62) : run 777 (+82), clore.ts (--liste « integre a la main », --clore) ; L745 (revue) : run 800 (+23), conflit résolu à la main reconnu par le contenu,
  // --clore --force, --reponse refuse un run clos, fichierRun et retirerRun partagés (une copie de moins dans cli.ts et clore.ts), sans ligne tassée.
  // L745 (revue r2) : run 802 (+2), noms lus avec -z et comparés en JS (un nom accentué, « : » initial ou « \ » ne passe plus pour intégré), git diff en échec = non intégré.
  // L745 (4e passe) : run 846 (+44), clore.ts réécrit en contrat, une fonction par ligne du tableau de la doc (têtes du run, worktree, commits hors cible, patch-id
  // sans git cherry), la reconnaissance par contenu retirée, sans ligne tassée.
  // L745 (5e passe, changement de conception) : run 845 (-1), --clore archive avant de retirer (refs/cadence/archive/), --liste ne fait qu'afficher, cadence run
  // --archives ; patch-id, tableau de reconnaissance et --force retirés, sans ligne tassée.
  // L748 : run 881 (+36), escalade.ts lit aussi les revues du lot mises en attente (.cadence/plan-en-attente.yaml, parse des argv de raf review) et
  // reconnaît une revue à son commit seul quand il est connu, sans ligne tassée.
  // L752 : bench 1500 (+7), mesure 2202 : horlogeAPas exportée (tests en ligne et enfants) et Enfants.pas_horloge_ms passée aux bras des enfants, sans ligne tassée.
  // L756 (issue #61) : bench 1517 (+17), mesure 2219, run 885 (+4) : l'id exact du modèle (sortie des sessions, jamais l'alias) dans la ligne d'historique de chaque
  // passage, pour les juges (modelUsage) et pour chaque passe de cadence run, sans ligne tassée.
  // L756 (revue) : bench 1526 (+9), sequence 715 (+13), mesure 2241 : juges lus en stream-json (le juge à part des modèles auxiliaires facturés), une répétition
  // de séquence interrompue emporte ses étapes jouées et écrit modeles_exacts, sans ligne tassée.
  // L760 : run 888 (+3) : la clé references: lue par scripts/references.mjs comme cadence ref (forme { dir, run }, ancienne liste avec migration dite au lancement,
  // forme mal formée refusée avant le worktree), sans ligne tassée.
  // L762 : bench 1588 (+62), mesure 2303 : le banc mécanique refuse de partir sous la charge du lead (runs vivants, lead hold ; --malgre-charge noté au
  // rapport) et chaque rapport note la charge (load average) au départ et à la fin (charge.ts), sans ligne tassée.
  // L763 (issue #63) : run 895 (+7), hooks 215 (+15) : le hook premier-plan.mjs refuse run_in_background dans les sessions du run (une session claude -p
  // n'est jamais réveillée par sa fin), --liste signale une session vivante sans commande ni écriture depuis N minutes (--inactif), sans ligne tassée.
  // L764 : run 917 (+22) : la porte du run est lue dans le cadence.yaml du run (commandesDuRun, la différence avec l'arbre principal dite) et ne joue pas sur un
  // environnement périmé (perime, état environnement-perime ; la lecture est dans scripts/environnement-porte.mjs, partagée avec src), sans ligne tassée.
  // L764 (revue r1) : run 923 (+6) : la porte changée par le run reprise au détail et sous la ligne de fin de l'état integre (porte_changee, comme un
  // conflit résolu, L723), dite une fois par changement et non à chaque essai, sans ligne tassée.
  // L767 : run 1027 (+104) : cadence run --purger [--dry-run] (purger.ts : les fichiers des runs intégrés ou clos depuis run.purgeAfterDays jours, jamais un
  // run qui se reprend ni un worktree gardé) et --liste / --clore d'un run qui se reprend dont la tête est déjà sur la cible, sans ligne tassée.
  // L773 (issue #64) : run 1032 (+5) : un journal par run --fond, nommé d'après l'id du run (nouvelIdRun, ID_RUN, id passé par le lanceur), sans ligne tassée.
  // L781 : run 1137 (+105) : regenerer.ts, les commandes du projet qui appellent cadence (npm run news, plan.onWrite) jouées par le run avant la porte et
  // commitées en un commit du lot, retirées puis rejouées avant un rebase, sans ligne tassée.
  // L781 (revue r1) : run 1152 (+15) : run.regenerate déclaré dans cadence.yaml (lu par scripts/regeneration.mjs) au lieu de scripts.news, tous les
  // commits de régénération retirés avant un rebase ou une reprise de session, échec de régénération à correction propre, sans ligne tassée.
  // L784 : run 1156 (+4) : la porte du run note son verdict pour le hook pre-push (scripts/verdicts-porte.mjs, le fichier de verify --gate, L786), sans ligne tassée.
  // L784 (revue r1) : run 1174 (+18) : la porte du run joue les étapes de verify --gate (scripts/etapes-porte.mjs : build puis test, parties comprises) et ne note un verdict
  // que pour un arbre égal au commit avant et après la porte, au même HEAD (M1, M2), sans ligne tassée.
  // L792 : run 1178 (+4) : le brief nomme les commandes de vérification du projet quand il a des fiches (scripts/commandes-du-brief.mjs), cadence spec check permise.
  // L792 (revue r1) : run 1184 (+6), hooks 231 (+16) : le hook seul-spec-check.mjs refuse tout cadence ou raf hors spec check|qa (cadence spec <lot> on|off
  // écrivait le plan) ; type Etat et état initial détassés (m3 : une seule ligne de run.ts au-delà de 250 colonnes, deux avant le lot).
  // L794 : run 1202 (+18) : la consigne Nouveautés d'un lot visible et la ligne « Nouveautés manquante » de fin de run et de --liste (le reste dans
  // scripts/nouveautes-du-run.mjs), sans ligne tassée.
  // L801 : run 1205 (+3) : l'étape analyse (clé analyse:, scripts/analyse.mjs) jouée entre le build et les tests de la porte, contre la cible du run,
  // sans ligne tassée (le cliquet et les lecteurs vivent dans scripts/analyse.mjs).
  // L801 (revue r3, M2) : run 1209 (+4) : la porte verte reprend au journal et au détail de l'état integre ce que l'analyse dit à relire (ligne de base
  // neuve, config changée par déclaration : lignesARelire de scripts/analyse.mjs), sans ligne tassée.
  // L807 : run 1212 (+3) : l'état d'un run s'écrit de façon atomique (sauver : temporaire puis rename, partagé avec clore.ts) ; un lecteur concurrent lisait un
  // JSON vide (test L773 de deux runs --fond rouge à la porte), sans ligne tassée.
  // L796 : run 1256 (+44) : le run ne tient que ses fichiers (worktree dans le fichier tenu), s'intègre par rebase quand la cible a avancé sur des fichiers
  // disjoints (porte rejouée depuis la revue r1, ci-dessous ; rebaserDisjoint, cible_avancee), et commite au lancement le raf start de son lot laissé non commité (commiterStart), sans ligne tassée.
  // L796 (revue r1, M1) : run 1269 (+13) : après un rebase disjoint la porte est rejouée sur le sha rebasé (un test, un module importé ou un manifeste arrivés
  // changent ce qu'elle juge), sauf si les commits arrivés ne touchent que le plan ou le registre des demandes (dePlan), sans ligne tassée.
  // L838 : run 1370 (+39 sur 1331, après L842) : porte rapide (run.fastGate) — l'étape des tests ne joue que les tests touchés, la sélection et son
  // repli sûr sont dans scripts/porte-rapide.mjs (hors budget, partagé avec la validation de cadence.yaml) ; la porte jouée sort de run.ts dans porte-run.ts
  // (cliquet de qualité : taille de run.ts, complexité de jouerPorte), sans ligne tassée.
  // L840 : run et hooks inchangés : cadence analyse bornée permise dans toute session de run, docs/analyse.md jointe quand la demande ou le lot la cite
  // (commandesNommees, interditsDuRun de scripts/commandes-du-brief.mjs) ; seul-spec-check.mjs devient cadence-permise.mjs, même taille, sans ligne tassée.
  // L842 : run 1329 (+60, dont src/run/rejeu.ts) : la porte du run rejoue seul chaque test rouge avant toute correction (rejeuSeul ; la déduction, le rejeu et la preuve vivent dans
  // scripts/rejeu-rouges.mjs, la lecture des rouges dans scripts/rouges-porte.mjs, partagée avec src) et chaque correction note ses commits (avecMesure, dans scripts/passes-porte-rouge.mjs avec la mesure qui les lit) ; somme du noyau 2998, sous les 3000 du design, sans ligne tassée.
  // Revue L842 (B1) : run 1331 (+2, dans src/run/rejeu.ts) : la porte du run ne note aucun verdict quand des rouges ont été excusés (verify --gate en décide) ; somme du noyau 3000.
  // L838 (rebase sur L842) : run 1370 (+39) ; accueil 161 (-39, module pas encore écrit, 0 ligne mesurée) pour garder la somme du noyau à 3000.
  // L837 (revue, mineur 5) : run 1370 mesurées après L838, budget inchangé : l'appel d'arrêt de fin() rendu à sa propre ligne (+1), une ligne vide en double retirée de
  // run.ts (-1) ; le champ processus de l'état passe à src/processus.ts (AvecGroupe, avec la lecture par /proc ou ps et les démons partagés épargnés), sans ligne tassée.
  // L775 : bench 1609 (+21), sequence 717 (+2), mesure 2326 : le détecteur de fuites ignore les appels refusés par le hook du bras (refusParHook, partagé
  // avec lectureReferences), sans ligne tassée.
  // L777 : bench 1672 (+63), mesure 2389 : « tests d'origine verts » compte les tests d'origine réussis par bras (testsReussis, cachesReussis, lus dans les
  // bilans jest, vitest et pytest) avec une marge de bruit (MARGE_CACHES, retirée en revue r1 : elle ne venait pas de bras identiques), sans ligne tassée.
  // L777 (revue r1) : bench 1693 (+21), mesure 2410 : marge retirée, candidat ≥ A test par test ; un lanceur ne compte que s'il a un bilan dans les deux
  // journaux et aucun rouge dans la suite seule (cachesReussis), sinon le banc est non mesurable, sans ligne tassée.
  // L798 : bench 1765 (+72), mesure 2482 : un test d'origine dont le résultat suit le chemin d'écriture du bras sort du compte des deux bras, nommé
  // (TESTS_HORS_COMPTE, testReussiJest, exclureTests), et une fuite de la référence sans effet possible sur le candidat est signalée sans rougir
  // (fuiteSansEffet, trierFuitesReference, critère non bloquant), sans ligne tassée.
  // L798 (revue r1) : bench 1769 (+4), mesure 2486 : la fuite de la référence n'est signalée que jouée après le candidat (refApres), un fichier absent du
  // journal jest est « inconnu », pas réussi (etatTestJest), sans ligne tassée.
  // L804 : bench 1855 (+86), mesure 2572 : bench complet construit un v2/dist périmé puis se relance sur le dist neuf, et tout banc complet qui ne mesure pas
  // laisse sa cause (refus-complet.ts : distPerime, construireV2, relancerV2, complet-refus.txt) que bench statut montre en ⚠, sans ligne tassée.
  // L804 (revue r1) : bench 1868 (+13), mesure 2585 : les fichiers non commités refusent le banc avant toute construction (nonCommite, partagé avec
  // pretAPasser), et une relance qui ne démarre pas ou qu'un signal arrête note sa cause, sans ligne tassée.
  // L905 : bench 1858 (+6), mesure 2591 : marge des tests d'origine proportionnée aux ratés de la référence sur chaque banc (caches_rates,
  // RATES_PAR_TEST_DE_MARGE), écart pardonné signalé à part (ECART_DANS_LE_BRUIT), sans ligne tassée.
  // L911 (D-40) : bench 1973 (+115), mesure 2706 : le banc mécanique ne part ni pendant une vague d'orchestrate ni sur une machine chargée (cœurs ÷ 2),
  // --attendre [min] attend au lieu de refuser (charge-banc.ts : avantLeBanc, attendreLeCalme), le pic de charge du passage est relevé (suivreCharge) et un
  // temps hors seuil sous la charge est non mesurable au lieu de rouge (criteresTemps, tempsSousCharge, section du rapport), sans ligne tassée.
  // revue L911 (D-40) : bench 2239 (+63), mesure 2972 : la charge jugée est la charge EXTERNE au banc (fils actifs R/D hors de l'arbre de processus du banc,
  // lus dans /proc toutes les 5 s et lissés sur 1 min : tachesProc, actifsHorsArbre, suivreCharge), --attendre refuse 0 ou un texte, seuil lu dans io.env seul, sans ligne tassée.
  // L912 (D-40) : bench 2176 (+203), mesure 2909 : chaque rapport classe ses rouges (régression réelle ou bruit : charge, réseau, rejoué vert, banc corrigé) et
  // bench bilan compte sur 4 semaines bancs joués, heures, régressions réelles et faux rouges (bilan.ts : empreinte → commit de main, classements.json), sans ligne tassée.
  // revue L912 (D-40) : bench 2257 (+18), mesure 2990 : une régression close par un vert lointain (> 24 h) ou après plus de 3 commits du noyau n'est que
  // présumée, comptée à part ; critères à retirer séparés de ceux aux rouges non tranchés ; un vert sur un commit antérieur au rouge ne tranche rien, sans ligne tassée.
  // L808 : hooks 321 (+90) : cheminsCites et classer passent de bench/fuites.ts (-53) à hooks/lecture.mjs, partagés par le détecteur de fuites et le hook
  // lecture-obligatoire.mjs, qui refuse au banc toute lecture hors du clone (lectureHorsClone), sans ligne tassée.
  // L808 (revue r1) : hooks 376 (+55) : seul ce qui est LU est jugé (commandeLue retire d'une commande Bash les textes écrits : heredoc, message de commit,
  // echo, motif de grep ; cheminsCites ne lit que les champs de chemin) et le hook applique les zones de l'étape d'une séquence (zonesDe), sans ligne tassée.
  // L808 (revue r2) : hooks 383 (+7) : rg --files et --type-list n'ont pas de motif (le dossier lu reste jugé), et les arguments d'echo et de printf
  // restent jugés quand leur tube passe par xargs, sans ligne tassée.
  // L817 : hooks 419 (+36) : un echo n'est effacé que si sa sortie va à un fichier ou à un filtre qui ne lit pas (FILTRE), jamais dans $(…) ni un sous-shell ;
  // Grep et les commandes récursives (find ~) lisent tout sous leur dossier, un glob qui peut viser une zone (ls ~/proj*) est certain, cd seul va dans ~ et un
  // nom nu est relatif depuis un dossier qui contient une zone (peutViser, recursive) ; l'argument d'une option de grep ou rg n'est pas le motif, sans ligne tassée.
  // L872 (revue M1) : hooks 448 (+29), deliver 421 (-29, module absent de src/, total du noyau inchangé) : un « /* » ou « /** » n'est retiré que s'il ouvre
  // un commentaire cité comme texte (cites, COMMENTAIRE, sansCommentaires) ; globstar, zsh et recursive=True gardent tout, sans ligne tassée.
  // L872 (revue r2) : hooks 464 (+16), deliver 405 (-16, module absent de src/ : marge mesurée 405, total du noyau inchangé) : le retrait ne vaut que pour
  // un texte lu par sed ou un interprète non shell (texteSeul) ; un script shell cité (bash -c, eval, heredoc à sh) et os.system gardent tout, sans ligne tassée.
  // L876 (revue M1) : sequence 733 (+16), bench 1852 (-16, marge mesurée : 1822 lignes ; même groupe, total de la mesure inchangé) : la pente jugée à la
  // précision affichée (Precision, arrondi, signe, une déclaration par ligne) détassée de verdict.ts, sans ligne tassée.
  // L877 (revue r2, M1) : run 1375 (+5), deliver 400 (-5, module absent de src/ : marge mesurée 400, total du noyau inchangé) : briefEnvoye (le brief
  // envoyé par cadence run, appelé par le test L877) détassé, son commentaire en JSDoc et une instruction par ligne, sans ligne tassée.
  // L899 : hooks 475 (+11), deliver 389 (-11, module absent de src/ : marge mesurée 389, total du noyau inchangé) : faux chemins des bancs du 26-11
  // (« / » de prose, commentaire suivi d'un chiffre, délimiteur de sed, import TS, nom de commande, « 2>/dev/null ») retirés, sans ligne tassée.
  // L923 : run 1478 (+103), deliver 286 (-103, module absent de src/, total du noyau inchangé) : run/derives.ts, un fichier dérivé du plan (plan.onWrite.files)
  // modifié dans l'arbre principal et par le run est régénéré après l'avance rapide au lieu de faire refuser l'intégration ; commiterStart y passe, découpé sous le seuil de complexité, sans ligne tassée.
  // L943 : sequence 776 (+43), bench 2269 (+12), mesure 3045 (+55) ; hooks 485 (+10), deliver 276 (-10, module absent de src/,
  // total du noyau inchangé) : chemins d'une séquence portables ({{SEQUENCE}}, {{RACINE}}, {{SOURCE}}, ~/), refus d'un chemin d'un autre utilisateur ou
  // introuvable avant tout bras (bench complet compris), et chemin sous runs/ qui ne désigne aucun passage ignoré du détecteur, sans ligne tassée.
  // L943 (revue) : bench 2276 (+7), mesure 3052 : {{BANC}}, {{RACINE}} et {{SOURCE}} résolus dans demande.md et reponses.md des bancs du court
  // et des étapes (lireDemande, lireReponses), sans ligne tassée.
  // L865 (issue #76) : run 1540 (+62), deliver 214 (-62, module absent de src/, total du noyau inchangé) : run/integration.ts, l'intégration sérialisée
  // par dépôt (verrou dans le dossier git commun, attente bornée) et un verrou git d'un autre processus réessayé, sans ligne tassée.
  // L864 (issue #75) : run 1546 (+6), deliver 208 (-6, module absent de src/, total du noyau inchangé) : la limite de 5 h reconnue comme quota (nomLimite)
  // et l'attente de la remise à zéro écrite au journal, sans ligne tassée.
  // Revue L864 (M1) : run 1557 (+11), deliver 197 (-11, module absent de src/, total du noyau inchangé) : une remise à zéro de 5 h bornée à 5 h
  // (passée de peu : maintenant ; au-delà : rejetée, avec sa raison), sans ligne tassée.
  // L975 (D-52) : bench 2412 (+136), mesure 3188 : banc ciblé (cible.ts, séquences que touche le diff de v2/), garde au seul banc complet de
  // l'empreinte avec toutes les séquences de la racine, construction partagée du banc complet et du ciblé ; sans ligne tassée.
  // L927 : run 1617 (+60), deliver 137 (-60, module absent de src/, total du noyau inchangé) : run/creneau.ts, un run intégré écrit le créneau qu'il
  // libère et le prochain lot que cadence suivant y propose (lead.chain du dossier parent), branché dans cli.ts (finRun), sans ligne tassée.
  // L970 (D-51) : run 1665 (+48), deliver 89 (-48, module absent de src/, total du noyau inchangé) : run/union.ts, la carte, les notes de version et
  // run.union fusionnés par union au rebase du run (core.attributesFile du seul git du run, attributs de l'utilisateur recopiés), sans ligne tassée.
  // Revue L970 (M1, m1) : run 1705 (+40), deliver 49 (-40, total du noyau inchangé) : RELEASE_NOTES.md laissé à run.union, une ligne modifiée des deux
  // côtés que l'union garde deux fois dite « à relire » au journal (unionsARelire), sans ligne tassée.
  // L971 : run 1715 (+10), deliver 39 (-10, module absent de src/, total du noyau inchangé) : le plafond de coût du lot avant l'escalade vers Fable
  // branché dans escalade.ts, run.ts et clore.ts ; le calcul et les lignes vivent dans scripts/plafond-escalade.mjs, sans ligne tassée.
  // L967 : hooks 513 (+28), deliver 11 (-28, module absent de src/, total du noyau inchangé) ; bench 2417 (+5), mesure 3193 : la référence A et cadence run
  // en mode léger reçoivent au banc la garde minimale (reglagesAuBanc, settings-banc.json), le mode --recherche de lecture-obligatoire.mjs qui refuse une
  // recherche partant de / ou de ~ (rechercheHorsClone, partagée avec le hook du candidat), sans ligne tassée.
  // L966 : run 1716 (+1), deliver 10 (-1, module absent de src/, total du noyau inchangé) : un index.lock orphelin retiré à l'avance rapide (gitAvecReessai),
  // un verrou laissé nommé avec son rm et la reprise, chemin L923 compris ; la détection et la boucle de réessai vivent dans scripts/verrou-git-orphelin.mjs.
  // L986 : bench 2421 (+4), mesure 3197 : brasLance (bras.ts), le bras tel qu'il est lancé (aiguillage puis garde L967), partagé par lancerBras et le sceau
  // d'une étape de séquence (faux contournement aux étapes légères du bras cadence-run, banc complet du 01-12), sans ligne tassée.
  // L985 : bench 2440 (+19), sequence 795 (+19), mesure 3235 : le banc complet s'arrête au premier rouge définitif (sequencesJusquAuRouge, complet.ts) et la
  // séquence avec --arret-au-rouge ne joue plus les répétitions qui suivent un rouge (arretAuRouge, sautees, repetition), lignes « SAUTÉ — », sans ligne tassée.
  // L987 (D-53) : bench 2689 (+249), sequence 799 (+4), mesure 3488 : pré-vol du banc complet (prevol.ts : rouges systémiques, banc 1 et deux étapes de
  // chaque séquence), ordre par fréquence de rouge (ordre.ts), reprise de la seule partie que la garde n'a pas verte (resteAJouer, verdict.ts) et délai
  // du premier rouge (premier-rouge.jsonl, complet.ts), sans ligne tassée.
  // Revue L987 : bench 2702 (+13), mesure 3501 : courtReel testable (DepsCourt, prevol.ts), « rien à rejouer » rend le code de la garde de publication
  // (rienARejouer, complet.ts), un court refusé noté dans premier-rouge.jsonl, sans ligne tassée.
  // L988 (revue) : hooks 514 (+1), deliver 9 (-1, module absent de src/, total du noyau inchangé) : un « [ » sans « ] » d'un composant de glob vaut toute
  // suite (globale), plus « tout nom » (regex JS d'un heredoc python du pré-vol du 01-12, lue « / » certain), sans ligne tassée.
  // L992 : sequence 894 (+95), mesure 3596 : le temps total d'une séquence ne compte que les étapes à briefs différents (criteresTempsSequence,
  // empreinte_bras ; bruit des étapes à brief identique, indicatif au-delà de BRUIT_MAX) et `bench sequence --rejuger` (rejuger.ts), sans ligne tassée.
  // L995 : sequence 903 (+9), mesure 3605 : le bruit des étapes à brief identique n'écarte que ces étapes (temps total toujours bloquant) et
  // `--rejuger` lit ses arguments strictement (option inconnue ou sans valeur : usage, code 2), boucle détassée, sans ligne tassée.
  // L983 (rebase sur la 3.0.0) : hooks 515 (+1), deliver 8 (-1, module absent de src/, total du noyau inchangé) ; sequence 904 (+1), mesure 3606 : un
  // `cat <pièce>` seul qui la rend entière compte comme lue, pour le hook et la mesure (une ligne d'import chacun) ; la règle vit dans scripts/lecture-cat.mjs, sans ligne tassée.
  // L1014 (D-55) : bench 2770 (+68), mesure 3674 (3606 de L983 + 68) : le bras témoin « Claude Code vanilla » (vanilla.ts : isolation de claude -p, CLAUDE.md court, clés de coût
  // des réglages utilisateur, isolation lue dans le system/init de chaque session ; defVanilla, fichiersBras), sans ligne tassée.
  // revue L1014 : bench 2774 (+4), mesure 3678 : SANS_MODS (les mods de CLAUDE_CODE_PLUGIN_DIRS coupés par --settings) et --include-hook-events, sans ligne tassée.
  // L1038 (sous-lot g du nettoyage L1029) : session 83, noyau 3086 (+86), bench 2710 (-64), mesure 3614 (-64) : le lancement d'une session claude -p
  // (creerExecuteur, argsClaude, lire, ajouterSession…) sort de bench/ vers session/, et le type Io de cli.ts vers io.ts (3 lignes) : cadence run ne tire plus
  // le banc. +22 lignes au total : en-tête de chaque fichier neuf, imports dédoublés (banc et séquence importent bench/ et session/), sans ligne tassée.
  // L1067 : hooks 518 (+3), noyau 3091 (+5) : une pièce dossier restée dans CADENCE_PIECES (run repris d'avant L1042) est jugée fichier par fichier par le hook,
  // et un document dossier de references.run développé au lancement (aiguillage.ts, +2), la règle dans scripts/pieces-run.mjs, sans ligne tassée.
  // L1070/t1 : noyau 3098 (+7), budget du module run inchangé (1716) : la base de formatage gelée au premier passage est commitée par le run avant sa porte
  // (porte-run.ts +6 : l'appel du geste, ce qu'il lit de l'état, le ré-export pour run.ts ; regenerer.ts +1 : le trailer du commit de gel, retiré avant un
  // rebase) ; le geste lui-même vit dans scripts/gel-du-run.mjs, sans ligne tassée.
  // L1077 : bench 2721 (+11), mesure 3625 : le détecteur de fuites classe à vérifier un voisin absent de son propre clone (`../c1.captures-pom.bak`
  // cité par une copie de repli qui n'a pas tourné), sans ligne tassée.
  // Revue L1077 r1 : bench 2773 (+52), mesure 3677 : seul un voisin ÉCRIT par l'appel est déclassé (destinations : cp, mv, install, >, >>, tee) ; un voisin lu,
  // listé ou créé par ln (`ln -s c2 ../c1.lien && cat ../c1.lien/x`) reste certain, sans ligne tassée.
  // L1074 : bench 2830 (+57), mesure 3734 : chaque session du banc porte CADENCE_BANC=1 (un hook de notification de l'utilisateur se tait) et un passage
  // nomme les hooks de notification qui ne la testent pas (notifications.ts, +47) ; environnementNeutre sur plusieurs lignes, sans ligne tassée.
  // Revue L1077 r2 : bench 2841 (+11), mesure 3745 : avec -t DIR (ou --target-directory), cp, mv et install n'écrivent que DIR ; le dernier nom est une source
  // lue, il reste certain (dossierCible, fuites.ts), sans ligne tassée.
  // L1080 : bench 2850 (+9), mesure 3754 : un homonyme absent d'un voisin de son clone, à un autre niveau du banc, cible d'un cd ou d'un test
  // d'existence, est à vérifier (voisinAbsent, ciblesSansLecture, fuites.ts), sans ligne tassée.
  // L1075 : bench 2895 (+45), mesure 3799 : bench statut compare chaque unité installée du minuteur à celle de v2/systeme/ (unites.ts), sans ligne tassée.
  // Revue L1080 : bench 2898 (+3), mesure 3802 : la cible d'un cd suivie d'une commande qui s'exécute dans ce dossier reste certaine (ciblesSansLecture, testes), sans ligne tassée.
  // L1082 : sequence 927 (+23), mesure 3825 : le temps total d'une séquence n'est rouge qu'au-delà du bruit mesuré de la même séquence (« dans le bruit »,
  // indicatif) et une sortie attendue incertaine des deux côtés est non mesurable, non comptée (critereSorties, verdict.ts), sans ligne tassée.
  // Revue L1082 r1 : sequence 946 (+19), bench 2902 (+4), mesure 3848 : le bruit d'une séquence est la médiane de ses étapes à brief identique, une étape à moins
  // de 60 s d'écart compte 1, un bruit ≥ 2 n'élargit pas le seuil (ecartBruit, bruitSequence) ; mediane du banc exportée et détassée, sans ligne tassée.
  // L1098 : bench 2921 (+19), sequence 949 (+3), mesure 3870 : un juge dont la session finit en erreur est lu sur son JSON, un banc ou une séquence
  // non jugés gardent leur raison (echecDuJuge, non-juge.txt, « Bancs non jugés »), sans ligne tassée.
  // Revue L1098 r1 : bench 2924 (+3), mesure 3873 : une exception levée pendant les juges écrit sa raison (jouerBanc, jugement_echec), sans ligne tassée.
  // L875 : run 1758 (+42), noyau 3146 (+48) : la maquette d'un écran neuf validée par l'humain avant le code — run/lot-visible.ts (consigne au brief, garde
  // après chaque session dans question(), réponse notée ; noterNouveautes y quitte run.ts, qui perd une ligne) et --sans-maquette dans cli.ts (+3) ; les
  // règles vivent dans scripts/maquette-du-run.mjs, sans ligne tassée.
  // L882 : bench 2971 (+47), sequence 987 (+38), mesure 3958 (après revue L1098 : 2924, 3873) : chaque verdict de sortie est relu sur sa seule preuve, même verdict à preuve égale
  // (relirePreuves, juge-preuves.md, verdict_ecran), au jugement et par `bench sequence --rejuger --preuves [--juge m]`, sans ligne tassée.
  // L820 : session 88 (+5), run 1760 (+2, escalade.ts), noyau 3153 (+7) : chaque passe d'un run garde les jetons de sa session
  // (lire les rend, noterPasse les note avec l'id du modèle) ; la règle (modelUsage, part des agents de revue) vit dans scripts/jetons-session.mjs, sans ligne tassée.
  // L874 : run 1784 (+24 : +18 au lot, +6 à sa revue), noyau 3177 : l'escalade vers Fable compte aussi les revues UX (raf ux) et la passe de correction
  // qu'elles ouvrent ; une revue UX se reconnaît à son verdict et au dernier run intégré avant le run qui la voit (escalade.ts), sans ligne tassée.
  // L816/t1 : noyau 3181 (+4) : socle.ts pose le hook PreToolUse qui refuse une capture écrite dans le dépôt (CAPTURES, son commentaire, une ligne
  // de premierPlan) ; la règle vit dans scripts/captures-hors-depot.mjs, sans ligne tassée.
  // L900 : bench 3037 (+66), sequence 988 (+1), mesure 4025 : chaque étape d'un bras porte la marque des runs (L837) et arrête à sa fin ce que ses sessions
  // ont laissé (lancerBras, marqueBras), --jusquau-bout au banc complet (Ctx, jouerJusquAuRouge) et le constat de fin sous runs/ (restes.ts), sans ligne tassée.
  // L897 : run 1785 (+1), noyau 3185 (+4) : socle.ts pose le hook qui refuse pkill, killall, kill par motif ou vers un groupe et les commandes qui changent
  // l'hôte (HOTE, +3) ; --liste nomme une session tuée par sa propre commande (cli.ts, +1) ; la règle vit dans scripts/commandes-hote.mjs, sans ligne tassée.
  // L919 (D-41) : bench 3040 (+3), mesure 4028, run 1786 (+1), noyau 3195 (+10 : run.ts +1, rapport.ts +9) : le bilan du banc rend une ligne par cause C1–C5
  // de la V1 (import et appel dans bilan.ts) ; l'état du run note chaque --reponse du lead (noterReponse, EtatRapport.reponses) ; le calcul vit dans
  // scripts/causes-v1.mjs, sans ligne tassée.
  // Revue L919 : noyau 3211 (+16, rapport.ts ; run.ts inchangé) : le run note chaque tronçon de travail (reprendreTravail par tenu, noterTravail par fin,
  // EtatRapport.travail) ; le bilan les somme au lieu de mesurer jusqu'à la dernière écriture de l'état (un --reponse ou --clore tardif), sans ligne tassée.
  // L902 (D-39, refait sur L900 après revue) : bench 3240 (+200), sequence 1197 (+209), mesure 4437 : le court et les répétitions d'une séquence en parallèle
  // quand le banc de bruit l'admet (parallele.ts : decisionParallele, seuilParallele resserré à la moitié de la marge ; ports.ts : une plage de ports par voie ;
  // bruit.ts, le passage A contre A sorti de cli.ts ; sequence/parallele.ts, un processus par répétition, arrêté au rouge et sur SIGINT/SIGTERM du parent ;
  // complet.ts décide avant les parties, Ctx de L900 gardé), sans ligne tassée.
  // L930 : run 1853 (+67), noyau 3278 (+67) : la garde de l'ordre priority: au lancement d'un run neuf (ordre.ts : cadence suivant lu, refus ⚠ levé sauf
  // --hors-ordre, rien sans priority: ni sous le moteur de lots) ; cli.ts la branche avant --fond et l'aide la dit, sans ligne tassée.
  // L1101 : hooks 520 (+2), noyau 3213 (+2) : au banc (CADENCE_LECTURE_BORNEE), la garde minimale --recherche de la référence A et de cadence run en
  // mode léger refuse tout appel que le détecteur compte fuite certaine (deciderRecherche → lectureHorsClone), sans ligne tassée.
  // L932 : run 1886 (+33 : rejeu.ts +22, porte-run.ts +11, run.ts inchangé), noyau 3313 : une commande de porte tuée par un signal est rejouée
  // une fois (lancer, rejeu.ts) ; tuée encore, le run est rendu porte-rouge sans passe de correction (sansCorrectionSurSignal, porte-run.ts) ; le rejeu
  // d'un outil d'analyse et la lecture du signal vivent dans scripts/signal-porte.mjs, sans ligne tassée.
  // L937 (D-45, piste 2) : bench 3345 (+105), mesure 4542 : le banc de semaine (bench cible) ne joue que les séquences touchées qui tiennent sous un plafond
  // de coût, 2 % du quota hebdo, estimé sur leurs derniers rapports (semaine.ts : plafondSemaine, coutsMesures, sousPlafond), et ni lui ni le mécanique ne
  // partent après 20 h en semaine (refusSoir, --malgre-heure), sans ligne tassée.
  // L938 : run 1957 (+71 : correction.ts +50, relais.ts +21, run.ts inchangé), noyau 3394 (+81, socle.ts +10) : la correction d'un run léger dans une
  // session neuve avec un résumé du travail (correction.ts), la ligne de fin qui relaie un détail long par fichier (relais.ts), les bornes de contexte
  // posées dans la clé env du socle (socle.ts) ; la mesure du contexte vit dans scripts/contexte-session.mjs et scripts/contexte-runs.mjs, sans ligne tassée.
  // L946 (D-46) : bench 3430 (+85), sequence 1199 (+2), mesure 4629 ; session 90 (+2), noyau 3315 : le bras témoin (temoin.ts : isolé comme le vanilla, CLAUDE.md
  // d'exigences suivi de celui du clone, hook des pièces seul permis, agents code-reviewer et ux-reviewer par --agents), son sceau R31 pris sur les réglages
  // reçus (passage.ts) et le bloc env fusionné par ecrireReglages (claude.ts, revue L946), sans ligne tassée.
  // L947 (D-47) : run 2119 (+162 : boucle.ts +144, deps.ts +15, run.ts +1), noyau 3560 (+164, socle.ts +2) : cadence run enchaîne la boucle quand run.loop est déclarée
  // (revue de code et UX en sous-agents de la même session, correction au plus 2 passes, verdicts raf review|ux, push, deliver et QA) ; ses règles vivent
  // dans scripts/boucle-du-run.mjs, sans ligne tassée. Revue L947 (refait depuis main) : run 2132 (+13 : boucle.ts +13, run.ts inchangé), noyau 3573 : reprise en revue
  // sans porte en plus (M1), tête non remise dite (m1), livraison et QA dites après la ligne de fin (m2).
  // L953 : hooks 527 (+7, hausse du lead du 08-12 dans « hausses »), noyau 3580 : cadence-permise.mjs refuse tout gh hors lecture (Bash(gh:*) levé pour lire
  // l'issue citée par la demande) ; la règle (ghHorsLecture : sous-commandes de lecture, gh api en GET) vit dans scripts/commandes-du-brief.mjs, sans ligne tassée.
  // L993 : bench 3555 (+125), sequence 1204 (+5), mesure 4759 (hausses du lead du 09-12, option A) : recette d'écran des bras d'une étape visible (ecran.ts)
  // et temps « app + Playwright » par étape (tempsEcran, colonne du rapport) ; la recette vit dans v2/scripts/ecran.mjs, sans ligne tassée.
  // L1089 : bench 3606 (+51), sequence 1220 (+16), mesure 4826 (hausse du lead du 11-12) : témoins de calibrage des sorties attendues (base « non »,
  // solution de référence « oui ») posés et relus au juge mécanique, `reference` au chargement, critère des sorties ; le calcul pur vit dans scripts/temoins-calibrage.mjs, sans ligne tassée.
  // L1093 : sequence 1271 (+51 sur 1220, après L1089), mesure 4877 (hausse du lead du 12-12) : sorties attendues jugées au cumul des répétitions, garde-fou de la perte
  // systématique, --rejuger de plusieurs rapports au cumul (verdict.ts, rejuger.ts, cli.ts), sans ligne tassée.
  // L1214 : run 2133 (+1, rejeu.ts : import de noterDelaiCommandes), noyau 3581 (hausse du lead du 17-12) : le délai des commandes de la porte noté à l'entrée
  // « porte » de l'état et sauvé avant elles, lu par la salle ; la règle vit dans scripts/etapes-du-run.mjs, sans ligne tassée.
  // L1127 : run 2138 (+5, rejeu.ts ; run.ts inchangé en nombre), noyau 3586 (hausse d'office) : la porte de cadence run suit l'horloge de la machine (alerte avant chaque
  // commande, ligne sous un rouge, veille arrêtée à la fin) ; la mesure et les messages vivent dans scripts/horloge-machine.mjs, sans ligne tassée.
  it('les groupes sont ceux de R29 (noyau, mesure) et chaque total est la somme de ses modules (L951 : plus de budget fictif où puiser)', () => {
    expect(Object.keys(budget).sort()).toEqual(['mesure', 'noyau']);
    for (const g of Object.values(budget)) expect(g.total).toBe(Object.values(g.modules).reduce((a, b) => a + b, 0));
  });
  it('seuls les modules présents ont un budget (L951 : deliver, plan, accueil, porte retirés)', () =>
    expect(Object.values(budget).flatMap((g) => Object.keys(g.modules)).filter((m) => !modules.includes(m))).toEqual([]));
  for (const [nom, g] of Object.entries(budget)) {
    it.skipIf(rejeu)(`groupe ${nom} : ses lignes tiennent dans ${g.total}`, () => {
      const n = modules.filter((d) => d in g.modules).reduce((a, d) => a + lignes(chemin(d)), 0);
      expect(n).toBeLessThanOrEqual(g.total);
    });
  }
  it('chaque hausse est d\'office dans ses bornes (raison, +150 par lot et module, 300 depuis la version publiée) ou citée par une note du lead (L951, L1268)', () =>
    expect(refusHausses(hausses, plans(), VERSION)).toEqual([]));
  it('chaque hausse d\'office ajoutée depuis la dernière version publiée porte cette version (L1268 : le cumul ne s\'esquive pas)', (ctx) => {
    const publiees = haussesALaPublication(VERSION);
    if (publiees === undefined) return ctx.skip(`commit de publication de ${VERSION} introuvable dans l'historique (clone superficiel ?) : inconnu`);
    expect(horsVersion(hausses, publiees, plans(), VERSION)).toEqual([]);
  });
  for (const e of modules) {
    it.skipIf(rejeu)(`le module ${e} appartient à un seul groupe et tient son budget`, () => {
      const groupes = Object.values(budget).filter((g) => e in g.modules);
      expect(groupes.length, `module ${e} sans budget (ou dans deux groupes) : un module neuf demande un rapport de banc où il gagne, et une note du lead (L951)`).toBe(1);
      expect(lignes(chemin(e)), depassement(e, lignes(chemin(e)), groupes[0].modules[e], groupes[0].total)).toBeLessThanOrEqual(groupes[0].modules[e]);
    });
  }
});

// L951 : un dépassement n'est pas un transfert. L1268 : le message dit ce que le run fait seul (hausse d'office dans ses bornes) et ce qui revient
// au lead (au-delà : ligne DÉCISION-LEAD dans le commit), avec les chiffres mesurés.
function depassement(m: string, n: number, budgetModule: number, totalGroupe: number, hs: Hausse[] = hausses, plan = plans(), version = VERSION): string {
  const ecart = n - budgetModule;
  const { cumul, parLot } = controlerHausses(hs, plan, version);
  const reste = PLAFOND_VERSION - cumul;
  const tient = ecart <= PLAFOND_LOT && ecart <= reste;
  // les lots dont les hausses d'office de ce module, avec cet écart, passeraient +150 : pour eux le contrôle refuserait l'entrée conseillée
  const pleins = Object.entries(parLot).map(([k, v]) => ({ lot: k.split('|')[0], module: k.split('|')[1], v }))
    .filter((x) => x.module === m && x.v + ecart > PLAFOND_LOT).map((x) => `${x.lot} (déjà +${x.v} d'office sur ${m})`);
  const auLead = `c'est au lead (lot de découpe, ou note « budget ${m} <n> » sur ton lot au plan). N'écris pas de hausse ; `
    + `rends le dépassement dans ton rapport et finis le message du dernier commit par « DÉCISION-LEAD : budget ${m} ${n} (+${ecart}) — `
    + '<découpe ou hausse, ta recommandation> ».';
  const entree = `{ "lot": "<ton lot>", "module": "${m}", "budget": ${n}, "raison": "<ce que ces lignes font>", "version": "${version}" }`;
  return `${m} : ${n} lignes pour un budget de ${budgetModule} (+${ecart}). Ne prends pas sur un autre module et ne tasse pas de ligne. `
    + `Seul, un lot relève un module de +${PLAFOND_LOT} au plus (ses hausses d'office de ce module additionnées), dans les ${PLAFOND_VERSION} lignes `
    + `d'office depuis la ${version}, dernière version publiée (${Math.max(reste, 0)} restantes, L1268). `
    + (tient
      ? `${pleins.length ? `Si ton lot est ${pleins.join(' ou ')}, il n'y tient pas : ${auLead} Sinon, ce` : 'Ce'} dépassement y tient : ajoute ${entree} à « hausses » de v2/budget.json, mets ${m} à ${n} et le total de son groupe à ${totalGroupe + ecart}, puis rejoue `
        + '(cd v2 && npx vitest run test/budget.test.ts) : il dit aussi si ton lot avait déjà relevé ce module.'
      : `Ce dépassement n'y tient pas : ${auLead}`);
}
/** Les plans du dépôt (en cours et archive), où vivent les notes du lead. */
function plans(): string {
  const cadence = join(racine, '..', '.cadence');
  const archive = join(cadence, 'archive');
  const archives = existsSync(archive) ? readdirSync(archive).filter((f) => f.endsWith('.yaml')).map((f) => join(archive, f)) : [];
  return [join(cadence, 'raf.yaml'), ...archives].filter(existsSync).map((f) => readFileSync(f, 'utf8')).join('\n');
}
const lotAuPlan = (lot: string, plan: string) => new RegExp(`^  - id: ${lot}\\s*$`, 'm').test(plan);
/** Le bloc du lot au plan a-t-il une note (ligne « - { date: …, text: … } ») qui dit « budget <module> <n> » ? (L951) */
function noteDuLead(h: Hausse, plan: string): boolean {
  const debut = plan.search(new RegExp(`^  - id: ${h.lot}\\s*$`, 'm'));
  if (debut < 0) return false;
  const suite = plan.slice(debut + 1).search(/^  - id: /m);
  const bloc = plan.slice(debut, suite < 0 ? undefined : debut + 1 + suite);
  return bloc.split('\n').some((l) => /^\s+- \{ date: /.test(l) && new RegExp(`\\bbudget ${h.module} ${h.budget}\\b`).test(l));
}
const cle = (h: Hausse) => `${h.lot}|${h.module}|${h.budget}`;
const BASE: Record<string, number> = Object.assign({}, ...Object.values(BASE_L951).map((g) => g.modules));
/** -1, 0 ou 1 : deux versions « x.y.z » comparées nombre par nombre. */
function comparerVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
/**
 * L1268 : les hausses lues dans l'ordre de « hausses ». Une hausse citée par une note du lead passe (L951). Une hausse d'office porte sa raison et la
 * version publiée au moment où elle s'écrit (champ version de package.json) ; son écart se mesure depuis le plafond d'avant elle (BASE_L951 ou la
 * dernière hausse du module). Un lot (présent au plan) relève un module de +150 au plus, ses hausses d'office de ce module additionnées ; les écarts d'office qui portent la version courante font 300 au plus.
 * Rend un refus par hausse hors de ces bornes ; `cumul`, le total d'office compté sous la version courante ; `parLot`, le total d'office de chaque
 * « lot|module » (depassement() y lit quel lot a déjà pris ses +150 sur un module).
 */
function controlerHausses(hs: Hausse[], plan: string, version: string): { refus: string[]; cumul: number; parLot: Record<string, number> } {
  const plafond: Record<string, number> = { ...BASE };
  const parLot: Record<string, number> = {};
  const refus: string[] = [];
  let cumul = 0;
  for (const h of hs) {
    const avant = plafond[h.module];
    plafond[h.module] = Math.max(avant ?? h.budget, h.budget);
    if (noteDuLead(h, plan)) continue;
    const dit = `${h.lot} : ${h.module} ${h.budget}`;
    const note = `une note du lead « budget ${h.module} ${h.budget} » au plan (sans elle : ni hausse ni transfert, rends le dépassement et finis le dernier `
      + `commit par « DÉCISION-LEAD : budget ${h.module} ${h.budget} — <découpe ou hausse, ta recommandation> »)`;
    if (typeof h.raison !== 'string' || !h.raison.trim()) refus.push(`${dit} sans raison ni ${note} (L1268)`);
    if (!lotAuPlan(h.lot, plan)) refus.push(`${dit} : lot absent du plan, une hausse d'office cite son vrai lot (L1268)`);
    if (avant === undefined) { refus.push(`${dit} : module sans budget, son premier budget demande ${note} (L951)`); continue; }
    if (typeof h.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(h.version)) { refus.push(`${dit} : version inconnue (« version » x.y.z attendue, L1268)`); continue; }
    if (comparerVersions(h.version, version) > 0) refus.push(`${dit} : version ${h.version} pas encore publiée (package.json : ${version})`);
    const ecart = Math.max(h.budget - avant, 0);
    const k = `${h.lot}|${h.module}`;
    parLot[k] = (parLot[k] ?? 0) + ecart;
    if (parLot[k] > PLAFOND_LOT) refus.push(`${dit} : +${parLot[k]} pour ce lot sur ${h.module}, au-delà de +${PLAFOND_LOT} d'office : ${note} (L1268)`);
    if (h.version !== version) continue;
    cumul += ecart;
    if (cumul > PLAFOND_VERSION) refus.push(`${dit} : ${cumul} lignes d'office depuis la ${version}, au-delà de ${PLAFOND_VERSION} : ${note} (L1268, garde C4)`);
  }
  return { refus, cumul, parLot };
}
function refusHausses(hs: Hausse[], plan: string, version: string): string[] {
  return controlerHausses(hs, plan, version).refus;
}
/** Les hausses d'office ajoutées depuis la publication (absentes de `publiees`) qui ne portent pas la version courante : elles esquiveraient le cumul. */
function horsVersion(hs: Hausse[], publiees: Hausse[], plan: string, version: string): string[] {
  const deja = new Set(publiees.map(cle));
  return hs.filter((h) => !deja.has(cle(h)) && !noteDuLead(h, plan) && h.version !== version).map(cle);
}
/**
 * Les hausses de v2/budget.json au commit qui a publié `version` : le plus ancien des commits récents de package.json dont le champ version vaut
 * `version`, suivi (plus ancien) d'un commit où il diffère. undefined : historique trop court ou illisible (inconnu, jamais deviné).
 */
function haussesALaPublication(version: string): Hausse[] | undefined {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: depot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const shas = git('log', '--format=%H', '--', 'package.json').split('\n').filter(Boolean);
    let publication: string | undefined;
    for (const sha of shas) {
      const v = (JSON.parse(git('show', `${sha}:package.json`)) as { version?: string }).version;
      if (v !== version) break;
      publication = sha;
    }
    if (!publication || publication === shas.at(-1)) return undefined;
    try {
      return (JSON.parse(git('show', `${publication}:v2/budget.json`)) as { hausses?: Hausse[] }).hausses ?? [];
    } catch {
      return [];
    }
  } catch {
    return undefined;
  }
}

describe('hausses du budget (L951, L1268)', () => {
  // Plan au format du vrai .cadence/raf.yaml (blocs « - id: », notes « - { date: …, text: … } ») ; chiffres réels : sequence à 1271 (hausse L1093 de
  // v2/budget.json), L1262 demandait « budget sequence 1380 » (+109) au lead le 19-12 et fut refusé et rejoué faute de note (D-113).
  const plan = ['lots:', '  - id: L1', '    notes:', '      - { date: 2026-12-08, text: "(lead) budget run 2150 : hausse motivée, découpe en L2" }',
    '  - id: L2', '    title: "budget run 2160 dans le titre, pas dans une note"', '  - id: L3', '    notes:', '      - { date: 2026-12-08, text: "budget run 21600" }'].join('\n');
  const reel: Hausse[] = [{ lot: 'L1093', module: 'sequence', budget: 1271 }];
  const lots = (...ids: string[]) => ids.map((id) => `  - id: ${id}\n    status: doing\n`).join('');
  const plan1093 = '  - id: L1093\n    notes:\n      - { date: 2026-12-12, text: "budget sequence 1271" }\n' + lots('L1262', 'L10', 'L11', 'L12');
  const doffice = (lot: string, module: string, budget: number, version = '3.3.0'): Hausse => ({ lot, module, budget, raison: 'rejouer seul un test rouge', version });
  const note = (m: string, b: number) => `une note du lead « budget ${m} ${b} » au plan (sans elle : ni hausse ni transfert, rends le dépassement et finis le dernier `
    + `commit par « DÉCISION-LEAD : budget ${m} ${b} — <découpe ou hausse, ta recommandation> »)`;
  it('une hausse citée par une note du lead passe, sans raison ni version (L951)', () => expect(refusHausses([{ lot: 'L1', module: 'run', budget: 2150 }], plan, '3.3.0')).toEqual([]));
  it('sans note ni raison, avec un autre chiffre, hors des notes, ou sur un lot absent : refusée', () => {
    const hs = [{ lot: 'L1', module: 'run', budget: 2151 }, { lot: 'L1', module: 'hooks', budget: 2150 }, { lot: 'L2', module: 'run', budget: 2160 },
      { lot: 'L3', module: 'run', budget: 2160 }, { lot: 'L9', module: 'run', budget: 2150 }];
    expect(refusHausses(hs, plan, '3.3.0').filter((r) => r.includes('sans raison'))).toHaveLength(5);
  });
  it('+150 d\'office, avec sa raison, est accepté seul (L1262 : sequence 1271 → 1421)', () =>
    expect(refusHausses([...reel, doffice('L1262', 'sequence', 1421)], plan1093, '3.3.0')).toEqual([]));
  it('+151 d\'office est refusé : il demande la note du lead, ou la ligne DÉCISION-LEAD', () =>
    expect(refusHausses([...reel, doffice('L1262', 'sequence', 1422)], plan1093, '3.3.0'))
      .toEqual([`L1262 : sequence 1422 : +151 pour ce lot sur sequence, au-delà de +150 d'office : ${note('sequence', 1422)} (L1268)`]));
  it('+150 en deux hausses du même lot (revue) passe, +151 non : la borne est par lot et par module, ses hausses additionnées', () => {
    expect(refusHausses([...reel, doffice('L1262', 'sequence', 1371), doffice('L1262', 'sequence', 1421)], plan1093, '3.3.0')).toEqual([]);
    expect(refusHausses([...reel, doffice('L1262', 'sequence', 1371), doffice('L1262', 'sequence', 1422)], plan1093, '3.3.0')).toHaveLength(1);
    // un autre lot entre les deux : seules les hausses de L10 comptent pour L10 (+100 puis +50), celle de L11 (+50) est à L11
    expect(refusHausses([...reel, doffice('L10', 'sequence', 1371), doffice('L11', 'sequence', 1421), doffice('L10', 'sequence', 1471)], plan1093, '3.3.0')).toEqual([]);
  });
  it('une hausse d\'office cite un lot du plan : un lot inventé (« L1262-revue ») ne rouvre pas la borne de +150', () =>
    expect(refusHausses([...reel, doffice('L1262', 'sequence', 1421), doffice('L1262-revue', 'sequence', 1571)], plan1093, '3.3.0'))
      .toEqual(['L1262-revue : sequence 1571 : lot absent du plan, une hausse d\'office cite son vrai lot (L1268)']));
  it('le cumul d\'office au-delà de 300 depuis la version publiée est refusé, même à +150 par lot ; une version plus ancienne ne compte pas', () => {
    const trois = [doffice('L10', 'sequence', 1421), doffice('L11', 'bench', 4055), doffice('L12', 'run', 2134)]; // 150 + 150 + 1 (run 2133 → 2134 : L1214 l'a porté à 2133 avec la note du lead)
    const base = [...reel, { lot: 'L1184', module: 'bench', budget: 3905 }, { lot: 'L1214', module: 'run', budget: 2133 }];
    const notes = plan1093 + '  - id: L1184\n    notes:\n      - { date: 2026-12-16, text: "budget bench 3905" }\n  - id: L1214\n    notes:\n      - { date: 2026-12-17, text: "budget run 2133" }\n';
    expect(refusHausses([...base, ...trois.slice(0, 2)], notes, '3.3.0')).toEqual([]);
    expect(refusHausses([...base, ...trois], notes, '3.3.0'))
      .toEqual([`L12 : run 2134 : 301 lignes d'office depuis la 3.3.0, au-delà de 300 : ${note('run', 2134)} (L1268, garde C4)`]);
    expect(refusHausses([...base, ...trois.slice(0, 2).map((h) => ({ ...h, version: '3.2.1' })), trois[2]], notes, '3.3.0')).toEqual([]);
  });
  it('deux branches chacune sous 300, fusionnées par scripts/fusion-budget.mjs au-delà : la fusion passe, le budget fusionné est refusé avec sa consigne', () => {
    // v2/budget.json tel que publié avec la 3.3.0 (commit ad537dbcb), figé ici, et un plan au format du vrai : ce cas ne lit ni le budget ni le plan
    // en place, qu'un lot relève (hausse d'office) ou qu'une publication fait changer de version (revue du 19-12 ; budget-geste-nominal-l1268.test.ts).
    const publie: Budget = {
      noyau: { total: 3581, modules: { racine: 831, run: 2133, hooks: 527, session: 90 } },
      mesure: { total: 5176, modules: { bench: 3905, sequence: 1271 } },
      hausses: [{ lot: 'L953', module: 'hooks', budget: 527 }, { lot: 'L993', module: 'bench', budget: 3555 }, { lot: 'L993', module: 'sequence', budget: 1204 },
        { lot: 'L1089', module: 'bench', budget: 3606 }, { lot: 'L1089', module: 'sequence', budget: 1220 }, { lot: 'L1093', module: 'sequence', budget: 1271 },
        { lot: 'L1184', module: 'bench', budget: 3905 }, { lot: 'L1214', module: 'run', budget: 2133 }],
    };
    const planFige = [...new Set(publie.hausses.map((h) => h.lot))].map((lot) => `  - id: ${lot}\n    notes:\n`
      + publie.hausses.filter((h) => h.lot === lot).map((h) => `      - { date: 2026-12-08, text: "budget ${h.module} ${h.budget}" }\n`).join('')).join('') + lots('L1265', 'L1266', 'L1267');
    const releve = (b: Budget, g: 'noyau' | 'mesure', ajouts: Hausse[]): Budget => {
      const modules = { ...(b[g] as Groupe).modules, ...Object.fromEntries(ajouts.map((h) => [h.module, h.budget])) };
      return { ...b, [g]: { total: Object.values(modules).reduce((a, x) => a + x, 0), modules }, hausses: [...b.hausses, ...ajouts] };
    };
    const ours = releve(releve(publie, 'mesure', [doffice('L1265', 'bench', 4055)]), 'noyau', [doffice('L1266', 'run', 2283)]);
    const theirs = releve(publie, 'mesure', [doffice('L1267', 'sequence', 1371)]);
    for (const b of [ours, theirs]) expect(refusHausses(b.hausses, planFige, '3.3.0')).toEqual([]);
    const fusion = fusionnerBudgets(publie, ours, theirs);
    expect(refusHausses(fusion.hausses, planFige, '3.3.0'))
      .toEqual([`L1267 : sequence 1371 : 400 lignes d'office depuis la 3.3.0, au-delà de 300 : ${note('sequence', 1371)} (L1268, garde C4)`]);
  });
  it('une hausse sans raison (absente, vide ou blanche) est refusée, même à +1', () => {
    for (const raison of [undefined, '', '   ']) {
      expect(refusHausses([...reel, { ...doffice('L1262', 'sequence', 1272), raison }], plan1093, '3.3.0'))
        .toEqual([`L1262 : sequence 1272 sans raison ni ${note('sequence', 1272)} (L1268)`]);
    }
  });
  it('version absente, mal formée ou pas encore publiée : refusée ; un module sans budget demande la note', () => {
    expect(refusHausses([{ ...doffice('L1262', 'sequence', 1272), version: undefined }], plan1093, '3.3.0')).toEqual(['L1262 : sequence 1272 : version inconnue (« version » x.y.z attendue, L1268)']);
    expect(refusHausses([doffice('L1262', 'sequence', 1272, 'v3.3')], plan1093, '3.3.0')[0]).toContain('version inconnue');
    expect(refusHausses([doffice('L1262', 'sequence', 1272, '3.4.0')], plan1093, '3.3.0')).toEqual(['L1262 : sequence 1272 : version 3.4.0 pas encore publiée (package.json : 3.3.0)']);
    expect(refusHausses([doffice('L1262', 'accueil', 100)], plan1093, '3.3.0')[0]).toContain('module sans budget');
  });
  it('horsVersion : une hausse d\'office ajoutée depuis la publication sous une version plus ancienne est nommée ; publiée, citée par le lead ou à la version, non', () => {
    const publiee = doffice('L10', 'bench', 3500, '3.2.1');
    const hs = [...reel, publiee, doffice('L11', 'bench', 3550, '3.2.1'), doffice('L12', 'sequence', 1300)];
    expect(horsVersion(hs, [...reel, publiee], plan1093, '3.3.0')).toEqual(['L11|bench|3550']);
  });
  it('depassement() : dans les bornes, le run écrit sa hausse et rejoue ; au-delà, il rend au lead par DÉCISION-LEAD', () => {
    // L1262 (note du 19-12) : sequence 1380, total mesure 5285, depuis sequence 1271 et mesure 5176 (v2/budget.json)
    const seul = depassement('sequence', 1380, 1271, 5176, reel, plan1093, '3.3.0');
    expect(seul).toContain('sequence : 1380 lignes pour un budget de 1271 (+109)');
    expect(seul).toContain('{ "lot": "<ton lot>", "module": "sequence", "budget": 1380, "raison": "<ce que ces lignes font>", "version": "3.3.0" }');
    expect(seul).toContain('mets sequence à 1380 et le total de son groupe à 5285, puis rejoue (cd v2 && npx vitest run test/budget.test.ts)');
    expect(seul).not.toContain('DÉCISION-LEAD');
    const lead = depassement('sequence', 1422, 1271, 5176, reel, plan1093, '3.3.0');
    expect(lead).toContain('n\'y tient pas');
    expect(lead).toContain('« DÉCISION-LEAD : budget sequence 1422 (+151) — <découpe ou hausse, ta recommandation> »');
    const cumul = depassement('run', 2183, 2133, 3581, [...reel, doffice('L10', 'bench', 3580), doffice('L11', 'sequence', 1371)], plan1093, '3.3.0');
    expect(cumul).toContain('(50 restantes'); // 150 (bench 3430 → 3580) + 100 (sequence 1271 → 1371) d'office
    expect(cumul).not.toContain('DÉCISION-LEAD');
    expect(depassement('run', 2184, 2133, 3581, [...reel, doffice('L10', 'bench', 3580), doffice('L11', 'sequence', 1371)], plan1093, '3.3.0')).toContain('DÉCISION-LEAD');
  });
  it('depassement() : un lot qui a déjà relevé ce module d\'office au point de passer +150 est nommé et rendu au lead ; le contrôle dit la même chose', () => {
    // Revue du 19-12 (second avis, défaut 2) : run à 2133 par L1214 (note du lead, vrai v2/budget.json), relevé de +150 d'office par L1268, puis une
    // ligne de plus en correction de revue. Le message conseillait une hausse que controlerHausses refuse.
    const planRun = '  - id: L1214\n    notes:\n      - { date: 2026-12-17, text: "budget run 2133" }\n' + lots('L1268', 'L1270');
    const b: Hausse[] = [{ lot: 'L1214', module: 'run', budget: 2133 }, doffice('L1268', 'run', 2283)];
    const msg = depassement('run', 2284, 2283, 3731, b, planRun, '3.3.0');
    expect(msg).toContain('Si ton lot est L1268 (déjà +150 d\'office sur run), il n\'y tient pas : c\'est au lead');
    expect(msg).toContain('« DÉCISION-LEAD : budget run 2284 (+1) — <découpe ou hausse, ta recommandation> »');
    expect(refusHausses([...b, doffice('L1268', 'run', 2284)], planRun, '3.3.0')).toEqual([`L1268 : run 2284 : +151 pour ce lot sur run, au-delà de +150 d'office : ${note('run', 2284)} (L1268)`]);
    // un autre lot, lui, écrit sa hausse : l'entrée reste donnée, et le contrôle l'accepte
    expect(msg).toContain('Sinon, ce dépassement y tient : ajoute { "lot": "<ton lot>", "module": "run", "budget": 2284,');
    expect(refusHausses([...b, doffice('L1270', 'run', 2284)], planRun, '3.3.0')).toEqual([]);
    // la limite : +149 déjà pris, +1 tient encore (pas d'exception dite), +2 non
    const b149: Hausse[] = [b[0], doffice('L1268', 'run', 2282)];
    expect(depassement('run', 2283, 2282, 3730, b149, planRun, '3.3.0')).not.toContain('Si ton lot est');
    expect(refusHausses([...b149, doffice('L1268', 'run', 2283)], planRun, '3.3.0')).toEqual([]);
    expect(depassement('run', 2284, 2282, 3730, b149, planRun, '3.3.0')).toContain('Si ton lot est L1268 (déjà +149 d\'office sur run)');
    // deux lots pleins sont nommés tous les deux ; le même lot plein sur un autre module (hooks) n'est pas nommé pour run
    expect(depassement('run', 2434, 2433, 3881, [b[0], doffice('L1268', 'run', 2283, '3.2.1'), doffice('L1270', 'run', 2433)], planRun, '3.3.0'))
      .toContain('Si ton lot est L1268 (déjà +150 d\'office sur run) ou L1270 (déjà +150 d\'office sur run), il n\'y tient pas');
    expect(depassement('run', 2134, 2133, 3731, [b[0], doffice('L1268', 'hooks', 677)], planRun, '3.3.0')).not.toContain('Si ton lot est');
  });

  // L1312 (revue du 30-12, .cadence/revues/cadence-L1312.md du dossier developpeur, défaut 1 et ses trois cas voisins). La hausse `L1312 | racine | 845`
  // portait « 3.3.0 » alors que main venait de publier la 3.4.0 : absente du budget publié, elle sortait du cumul. Le témoin ne lit pas le champ
  // version : il compte d'après git ce qui a été ajouté depuis la publication.
  // Revue du 31-12 : seul le cas voisin 1 lit le budget, la version et le plan en place, et n'en exige que ce qui reste vrai quand ils avancent (une
  // autre hausse du lot, une publication). Les cas voisins 2 et 3 portent des chiffres : ils se jouent sur des hausses figées (rejeu :
  // budget-geste-nominal-l1268.test.ts).
  describe('L1312 : les hausses ajoutées depuis la publication comptent dans le cumul, quel que soit leur champ version', () => {
    // Celles du noyau au budget publié avec la 3.4.0 (commit c9c2b930d), puis celles ajoutées depuis, et un plan au format du vrai.
    const publiees34 = [{ lot: 'L1214', module: 'run', budget: 2133 }, doffice('L1125', 'hooks', 539), doffice('L1127', 'run', 2138)];
    const figees = [...publiees34, doffice('L1250', 'run', 2167, '3.4.0'), doffice('L1307', 'run', 2177, '3.4.0'), doffice('L1312', 'racine', 846, '3.4.0'),
      doffice('L1312', 'run', 2180, '3.4.0')];
    const planFige = '  - id: L1214\n    notes:\n      - { date: 2026-12-17, text: "budget run 2133" }\n' + lots('L1125', 'L1127', 'L1250', 'L1307', 'L1312', 'L1271');
    it('les hausses de L1312 (racine, run) sont au budget avec leur raison, et aucune n\'esquive le cumul (défaut 1, cas voisin 1)', (ctx) => {
      const miennes = hausses.filter((h) => h.lot === 'L1312');
      expect(miennes.map((h) => h.module)).toEqual(expect.arrayContaining(['racine', 'run']));
      for (const h of miennes) if (!noteDuLead(h, plans())) expect(h.raison?.trim(), cle(h)).toBeTruthy(); // une note du lead dispense de la raison (L951)
      const publiees = haussesALaPublication(VERSION);
      if (publiees === undefined) return ctx.skip(`commit de publication de ${VERSION} introuvable dans l'historique (clone superficiel ?) : inconnu`);
      expect(horsVersion(hausses, publiees, plans(), VERSION).filter((k) => k.startsWith('L1312|'))).toEqual([]);
    });
    it('cumulDepuis : une hausse ajoutée depuis la publication compte même sous une version ancienne ; publiée ou citée par le lead, non', () => {
      const publiee = doffice('L10', 'bench', 3500, '3.2.1');
      const hs = [...reel, publiee, doffice('L11', 'bench', 3550, '3.2.1'), doffice('L12', 'sequence', 1300)];
      expect(cumulDepuis(hs, [...reel, publiee], plan1093)).toBe(50 + 29); // bench 3500 → 3550, sequence 1271 → 1300
      expect(cumulDepuis(hs, hs, plan1093)).toBe(0);
      expect(cumulDepuis([{ lot: 'L1', module: 'run', budget: 2150 }], [], plan)).toBe(0); // note du lead « budget run 2150 »
    });
    it('une ligne de plus dans session : le reste affiché est 300 moins tout ce qui a été relevé d\'office depuis la publication (cas voisin 2)', () => {
      expect(refusHausses(figees, planFige, '3.4.0')).toEqual([]);
      expect(PLAFOND_VERSION - cumulDepuis(figees, publiees34, planFige)).toBe(243); // 29 (L1250) + 10 (L1307) + 15 et 3 (L1312) depuis la 3.4.0
      expect(depassement('session', 91, 90, 3655, figees, planFige, '3.4.0')).toContain('(243 restantes, L1268)');
      // les hausses de L1312 sous la version d'avant (l'état refusé) : le message annonce un reste plus grand que le vrai
      const perimees = figees.map((h) => (h.lot === 'L1312' ? { ...h, version: '3.3.0' } : h));
      expect(depassement('session', 91, 90, 3655, perimees, planFige, '3.4.0')).toContain('(261 restantes, L1268)');
    });
    it('après +150 sur hooks, session tient jusqu\'au reste exact et pas une ligne de plus : au-delà, DÉCISION-LEAD (cas voisin 3)', () => {
      const hs = [...figees, doffice('L1271', 'hooks', 689, '3.4.0')]; // 539 + 150 : reste 243 − 150 = 93
      const trop = depassement('session', 184, 90, 3805, hs, planFige, '3.4.0');
      expect(trop).toContain('Ce dépassement n\'y tient pas : c\'est au lead');
      expect(trop).toContain('« DÉCISION-LEAD : budget session 184 (+94) — <découpe ou hausse, ta recommandation> »');
      expect(trop).not.toContain('dépassement y tient');
      const juste = depassement('session', 183, 90, 3805, hs, planFige, '3.4.0');
      expect(juste).toContain('Ce dépassement y tient : ajoute');
      expect(juste).not.toContain('DÉCISION-LEAD');
    });
  });
});
/** Les lignes relevées d'office depuis la publication, comptées d'après git (hausses absentes de `publiees`), sans lire leur champ version (L1312). */
function cumulDepuis(hs: Hausse[], publiees: Hausse[], plan: string): number {
  const deja = new Set(publiees.map(cle));
  const plafond: Record<string, number> = { ...BASE };
  let n = 0;
  for (const h of hs) {
    const avant = plafond[h.module];
    plafond[h.module] = Math.max(avant ?? h.budget, h.budget);
    if (avant !== undefined && !deja.has(cle(h)) && !noteDuLead(h, plan)) n += Math.max(h.budget - avant, 0);
  }
  return n;
}
