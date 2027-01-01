import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { OPTIONS_RAF } from '../scripts/options-raf.mjs';
import { isDay, toDay, type Day } from './dates.js';
import { gitRoot } from './git.js';
import { RafError, setPlanNotice } from './plan/plan.js';
import { commandesDocumentees } from './plan/critere-ouvert-avis.js';
import { setConfigNotice } from './porte/porte-config.js';
import {
  cmdAdd, cmdArchive, cmdDocsOk, cmdEstimate, cmdIgnore, cmdMove, cmdNote, cmdApres, cmdMaquette, cmdPublic, cmdScreen, cmdSetStatus, cmdStatus, cmdTitle,
  cmdTodo, cmdUses, cmdVisible,
} from './cli/lot-commands.js';
import { cmdImport } from './cli/import-commands.js';
import { cmdPlan } from './cli/plan-commands.js';
import { cmdCheck, cmdCommits, cmdEvents, cmdExport, cmdGantt, cmdList, cmdNews, cmdNow, cmdRef, cmdShow } from './cli/read-commands.js';
import { cmdGate, cmdHook, releaseReviewGuard } from './cli/gates.js';
import { cmdInit, cmdMigrate, cmdSkills } from './cli/setup-commands.js';
import { cadenceInit } from './cli/init-cadence.js';
import { cmdSpec, cmdSpecChecks } from './cli/spec-commands.js';
import { cmdSession, cmdSessionAll } from './cli/session-commands.js';
import { cmdConstat, cmdDeliver, cmdMarquer, cmdLocal, cmdVerify } from './cli/deliver-commands.js';
import { corrections, cost, inspect, perf } from './cli/stats-commands.js';
import { cmdConfig, cmdLead, cmdProjets, cmdSuivant } from './cli/lead-commands.js';
import { cmdLotConfig } from './cli/config-lot-command.js';
import { cmdMoteur } from './cli/moteur-commands.js';
import { cmdInquisition } from './cli/inquisition-commands.js';
import { cmdAttente, heldPlanWrite } from './cli/attente-commands.js';
import { cmdDemande } from './cli/demande-commands.js';
import { cmdEval } from './cli/eval-commands.js';
import { cmdRelecture } from './cli/relecture-command.js';
import { claudeHook } from './hook/claude-hook.js';
import { claudeHookGarde } from './gardes/gardes-hook.js';
import { refCommand } from './ref/command.js';
import { cmdDocs } from './cli/docs-command.js';
import { releaseMarquee } from './release/release.js';
import { cadenceHome } from './registre/registry.js';
import { canalLine, distTags, releaseStable } from './release/release-stable.js';
import { buildCtx, parseCli, planFileIn, type Ctx, type EarlyCtx, type Io } from './cli/context.js';
import { withDerivedHint } from './cli/derived-hint.js';
import { RUN_SESSION_VAR } from './proc.js';
import { ghReel } from './gh.js';
import { estPreuveDeBanc } from './plan/banc-preuve.js';
import { refusArguments } from './plan/arguments-raf.js';
import { imprimerIdentite } from './empreinte-du-code.js';

export type { Io } from './cli/context.js';
export { ensureGitignore } from './cli/setup-commands.js';

const HELP = `cadence — une méthode de travail qui vit dans le dépôt ; raf — son plan « reste à faire » versionné, relié aux commits

Une seule aide : « raf --help », « cadence --help » et « cadence help » impriment ce texte. « cadence raf … » est « raf … ».

  raf init [--project nom] [--prefix L] [--no-hook]   le plan seul ; cadence init y ajoute les mécanismes génériques (L922)
  raf add "titre" [--estimate j] [--quickwin] [--visible [--screen page|component|journey]] [--spec] [--maquette] [--local] [--public "titre public"] [--every jours] [--after L2,L4] [--uses banc,passerelle] [--planned AAAA-MM-JJ..AAAA-MM-JJ] [--set champ=valeur]… [--note "texte"] [--parent L3] [--id AB-1.2 [--under AB-1]]
  raf estimate <id> <jours>   remplace l'estimation d'un lot existant (archivé compris) ; --id pose un identifiant libre conforme à plan.idPattern (cadence.yaml), --under en fait un sous-lot à plat (parent: AB-1, hors préfixe), --parent une sous-tâche ; --visible réclame --public quand un autre lot visible a un titre public
  raf public <id> "titre public" | --clear   titre du lot dans le langage du public (pages Nouveautés et Plan)
  raf apres <id> <lot|AAAA-MM-JJ> | <id> --clear   pose, remplace ou retire apres: (L1018) : le lot n'est tirable qu'une fois l'événement passé (lot clos, date atteinte), puis il passe en tête des tirables (raf now, lead tour, lead release, cadence suivant), comme un lot qu'une note dit « validé par » l'humain ; lead tour signale en ⚠ celui qui attend plus d'un jour
  raf screen <id> page|component|journey|none   pose, remplace ou retire screen: d'un lot visible existant (seule la valeur page adopte l'étape spec)
  raf visible <id> on|off   pose ou retire visible: d'un lot existant (changement visible : entrée Nouveautés attendue, revue UX par le lead) ; on est refusé à un lot sans titre public quand un autre lot visible en a un (raf public d'abord) ; off est refusé tant que le lot a un screen:
  raf spec <id> on|off   pose ou retire spec: d'un lot existant (le lot change un comportement : sa fiche back est écrite et revue avant le code)
  raf maquette <id> on|off   pose ou retire maquette: d'un lot existant (L1251 : lot de maquette déclaré, aussi par raf add --maquette — raf done le refuse tant qu'un élément de son inventaire n'a ni lot de construction ni exclusion écrite ; screen: page et spec: true seuls ne font pas une maquette)
  raf config <id> [--off]   déclare un lot de config (config: true, après title:) ou le retire, puis relit le plan comme la porte (scripts/lot-de-config.mjs) : sortie 2 si elle ne voit pas ce qui est demandé ; refusé sur un lot inconnu, une sous-tâche, un lot fermé ou un plan en lecture seule
  raf move <id> --before|--after <id>   réordonne un lot (ou une sous-tâche) dans le plan, parmi ceux du même parent ; refusé pendant une tâche locale du dépôt, sur un lot archivé et sur un plan en lecture seule
  raf uses <lot> [<ressource>…]   remplace les ressources partagées du lot (uses:, déclarées par resources: dans le cadence.yaml du dossier parent ; raf check refuse un nom non déclaré) ; sans nom, retire la clé
  raf plan <lot> AAAA-MM-JJ..AAAA-MM-JJ | <lot> --clear   pose, remplace ou retire la fenêtre prévue d'un lot (planned: from..to ; un seul jour vaut une fenêtre d'un jour) ; un sous-lot sans fenêtre propre hérite de celle de son parent ; lue par session start (retards, échéances), raf show et le Gantt
  raf plan --propose [--per-day n] [--from AAAA-MM-JJ] [--apply]   propose une fenêtre par lot à faire sans fenêtre (jours ouvrés à partir de --from, aujourd'hui par défaut ; n jours d'estimation par jour ouvré, 1 par défaut ; lots prêts d'abord) ; --apply les écrit d'un coup et dit la commande du commit ; plan.requirePlanned: true (cadence.yaml) fait refuser raf add sans --planned
  cadence session start [--since "24 hours ago"] [--idle 2] | session close [--since …]   faits de reprise (notes de la veille, en cours, fait depuis, écarts, README ou docs.sync absent, propositions) ou de clôture (code 1 tant que ce n'est pas fermé) ; --all [--depth 1] depuis un dossier non dépôt : une section par projet des sous-dossiers
  cadence session next "ligne" … | session next --clear   notes pour la prochaine session (remplacent les précédentes) ; sans ligne ni --clear, la commande refuse
  cadence session context [--session <id>]   contexte de la session (variable CLAUDE_CODE_SESSION_ID, sinon la seule du dossier) publié par la bande cadence-hud ; code 2 sans chiffre frais
  cadence deliver [--block nom] [--dry-run] [--sha rév] [--config cadence.yaml] [-- arguments du script du projet]   CI du sha poussé → déploiement → vérifications de l'effet, ou le script de livraison du projet (deliver.script), sous verrou et journal ; --block nom : ne livre que les lots dont un commit touche les chemins du bloc (deliver.blocks)
  cadence deliver --constat [sha] [--block nom] [--dry-run]   inscrit au journal un sha poussé déjà déployé hors de cadence deliver, sans rien déployer : sans sha, deliver.deployed le donne ; deliver.verify, déclaré, est rejoué ; ses lots sont marqués livrés
  cadence spec check <fiche.yaml>   les invariants d'une fiche d'écran, back ou mixte (gabarits templates/fiche.yaml, fiche-back.yaml) ; code 1 si un écart, 2 si illisible
  cadence spec pret <fiche.yaml> [--tranche "<décision de l'humain>"]   la spec d'écran est-elle prête à coder ? spec check, puis les relecteurs du projet (spec.relecteurs de cadence.yaml), puis une lecture à l'aveugle qui rend ses questions ; zéro question : prête, écrit dans fiche.pret.json à côté de la fiche ; code 1 si pas prête, 2 si usage ou configuration
  cadence spec qa <fiche.yaml>   la section de docs/qa/expectations.md dérivée de la fiche (shows, never, api), sur la sortie standard
  cadence spec reseal <lot> <test>… --reason "pourquoi" [--porteur <lot en cours>]   le chemin du lead quand un test d'acceptation scellé du lot en cours contredit la fiche : tests corrigés, empreinte des seuls tests nommés refaite (un commit, tout ou rien), raison dans acceptation.json et en note du lot ; hors session de run ; lot livré (vert: true) : --porteur nomme le lot en cours qui porte la correction
  cadence spec green <lot>   remet au vert un lot clos à la main (raf done) dont acceptation-<lot>.json est resté à vert: false : rejoue la commande d'acceptation (porte.accept) et, verte, pose vert: true, scelle les tests affinés depuis le commit rouge et commite le fichier seul ; rouge, code 1 et rien ne change ; refusé pendant une tâche locale du dépôt ou depuis une session
  cadence skills install [--dir .claude] [--force]   installe dans .claude tous les skills (dossiers de skills/) et tous les agents (agents/) du paquet ; sans --force, un conflit est refusé avant toute écriture
  cadence sondes <url> [--largeur 1440] [--seuil 1] [--barres] [--attendus docs/qa/expectations.md] [--route /chemin] [--storage-state etat.json] [--json fichier] [--captures dossier]   sondes d'interaction (L778) : clique chaque case, bascule et bouton de liste de la page, mesure le saut de l'élément cliqué (0 px attendu), la région changée, le défilement subi, le focus d'un dialogue et Échap, puis joue les lignes parcours: de la route ; bloque toute requête qui écrit ; --barres : barres de défilement classiques (L1066) ; --storage-state : session d'un test de connexion Playwright chargée avant la page (issue #85, L1212) ; code 1 avec constats, 3 passe partielle (clics non mesurés), 2 sans navigateur (docs/sondes-interaction.md)
  cadence salle [--port 4317] | cadence salle --etat | cadence salle --ouvertures   la salle des machines (L1126) : une page sur 127.0.0.1, sans réseau, qui montre en direct les runs de chaque machine sur sa route d'étapes, la chaîne d'un run, le fil de bord et l'échelle des projets, et en tête le compteur du jour du dossier (cadence lead jour) ; chaque mouvement est un événement des états de cadence run ou d'une source déclarée ; zéro config : la machine locale, les runs du dossier et des projets du dossier parent ; machines et sources sous salle: de cadence.yaml ; --etat : les runs de cette machine en JSON, pour une autre salle ; chaque chargement de la page est noté dans $XDG_STATE_HOME/cadence/salle/ouvertures.log, --ouvertures en imprime le compte par jour (docs/salle.md)
  cadence inquisition faits [dossier] [--since date] [--depth n] [--json] | juger [dossier] [--since date] [--depth n] | guet [dossier] [--depth n] | registre [dossier] [--json] | expier <I-n> [dossier]   juger une façon de travailler sur des faits mesurés (L1363) : faits, sans modèle ni écriture, le bilan des minutes de chaque lot (chaque minute dans une cause, le reste « non classé »), les refus et échecs répétés, les demandes sans lot ou sans effet vérifié, le code relu pas encore en service ; juger, une session claude neuve en lecture seule, hors de toute session en cours, qui inscrit ses sentences au registre versionné ; guet, à lancer par un minuteur, n'appelle le juge que pour une cause neuve au-dessus de son seuil ou un refus d'intégration, de livraison, de publication ou de mise en service ; expier joue le contrôle d'une sentence ; juger, guet, registre et expier demandent inquisition: dans cadence.yaml (docs/inquisition.md)
  cadence vitesse [--cdp http://hôte:9222] [--route /chemin] [--json] [--sans-garder]   mesure de vitesse en vrai Chrome (L1013) : joue les pages de la clé vitesse: de cadence.yaml (à défaut les routes du fichier d'attendus QA) dans le Chrome à écran joint par CDP (vitesse.cdp), CPU ralenti 4× et réseau 4G, relève LCP, CLS et INP (interaction déclarée par page), les compare au budget et à la mesure précédente (.cadence/vitesse/mesures.json) ; code 1 dépassement ou régression, 3 passe partielle, 2 refus, dont aucun Chrome CDP joignable ou un Chrome sans tête : jamais de repli headless (docs/vitesse.md)
  cadence ecriture [chemin…] [--nouveautes] [--dir docs/nouveautes] [--jour J | --depuis J] [--seuil 25] [--seuil-consigne 20] [--json | --resume] [--strict]   écriture courte contrôlée (L803) : signale sans réécrire les phrases de plus de 25 mots (20 pour une consigne), la voix passive et le point-virgule des Nouveautés (sans chemin) ou des fichiers donnés (rapports de revue .md, .txt, .json), puis donne la moyenne de mots par phrase ; seuils de la clé ecriture: de cadence.yaml ; code 1 avec --strict et un signal, 2 option ou fichier illisible (docs/ecriture.md)
  cadence analyse [--init | --ecrire | --migrer] [--contre <ref>] [--outil <nom>]   analyse statique par techno (L801) : joue chaque outil de la clé analyse: de cadence.yaml (ESLint, tsc, ruff, Checkstyle, PMD, CPD, SpotBugs, SARIF) et le formateur détecté du projet (L1070 : Prettier, ruff format, Spotless, google-java-format, gofmt, en vérification, base gelée au premier passage ; sinon il le dit), compte ses violations par fichier et règle contre sa ligne de base versionnée (.cadence/analyse/<nom>.json) ; seules les nouvelles font échouer (code 1), --ecrire fige une baisse, une hausse jamais ; la porte de cadence run la joue contre la cible ; code 2 si un outil ne rend aucun rapport lisible (docs/analyse.md)
  cadence claude-hook retour|attente|pipe|bornes|processus|arret|heure|compactage|modele-agent   hook du plugin (hooks/hooks.json) : lit le JSON de Claude Code sur l'entrée standard ; retour imprime le geste d'un refus connu, attente le rappel contre la boucle d'attente, pipe corrige le pipe vers tail, head ou grep qui masque le code de sortie (« set -o pipefail; » en tête, ou autour du seul pipe de la porte si un autre pipe sert de condition) et ne refuse que si la correction serait sans effet ou changerait la suite (un grep pris pour condition, ou un autre pipe pris pour condition quand celui de la porte ne s'isole pas), bornes (après Write|Edit) la ligne et la limite d'un fichier qui dépasse sa borne de cadence.yaml « bounds » ; les gardes de L922 (clé gardes:, docs/gardes.md) : processus refuse pkill, killall, pgrep -f, fuser -k et un kill par port ou de la session, arret refuse un lancement entre lead.arret et lead.reprise (sauf CADENCE_ACCORD_ARRET), heure donne l'heure et les échéances, compactage la consigne de PreCompact, modele-agent le modèle d'un agent de lecture lancé sans modèle ; sort en 0, ou en 2 (appel refusé) quand pipe, processus, arret ou modele-agent est en panne : entrée illisible, exception
  cadence init [--project nom] [--prefix L] [--no-hook] [--regles carte|ecran]… | init --verifier   socle des mécanismes génériques (L922, docs/gardes.md) : raf init s'il manque un plan, cadence.yaml (gardes:, lead.arret et reprise, session.memoire.tasser, borne de CLAUDE.md, docs.sync par défaut, réglages commentés), README minimal à remplir (rôle, briques, schéma Mermaid ; dans un dépôt sans README, L1124), bloc de règles génériques dans CLAUDE.md, tmp/ ignoré ; n'écrase rien ; --regles pose les règles d'une carte ou le skill d'écran ; --verifier dit si les gardes sont toujours branchées (greffon activé, cadence sur le PATH), code 1 sinon
  cadence run "<demande>" [--piece chemin]… [--modele opus|fable] | run --reponse <id> "<texte>" [--piece chemin]… | run --liste | run --clore <id> [--abandon "<raison>"] | run --archives   cadence 2 : une demande, une session (Opus par défaut ; brief gagnant du banc, hook de lecture ; registre des demandes : --demande-humaine ou --registre D-n, rien sans elles), porte complète une fois, intégration en avance rapide ; le plan et deliver restent ceux-ci
  cadence local start <lot> [--ttl minutes] | local done <lot> | local abort <lot>   tâche locale du lead (lot posé par raf add --local) : start verrouille le dépôt (deliver, raf move, spec reseal et green y sont refusés) et passe le lot à doing (mis en attente comme raf start sur une branche tenue, L948), refusé si un autre porteur du verrou ou un autre lot du dépôt est en cours ; le verrou est déclaré (60 min par défaut), tenu sans processus jusqu'à done ou abort, signalé en ⚠ par lead tour au-delà du délai ; done joue la porte du projet UNE fois, libère le dépôt si elle est verte (la capture, la revue du diff, cadence deliver et raf done restent au lead) et le garde verrouillé sinon ; abort libère sans porte
  raf start <id>        raf done <id> [--force]        raf drop <id> --reason "pourquoi"   (un seul lot, raison obligatoire ; partout, un argument en trop est refusé, L1385)
  raf status [<id> <état> ["message"] | <id> --back ["message"]]   états détaillés du projet (cadence.yaml : plan.states) : pose l'état d'un lot sous la garde de plan.transitions et note le message ; --back sort de l'état bloqué vers l'état d'avant ; sans argument, liste les états. start / done / drop / todo posent eux-mêmes l'état de leur statut
  raf todo <id> [--reason texte]   remet en attente un lot démarré sans commit de travail (doing → todo, started retiré, note datée) ; refusé s'il a des commits ; rouvre un lot done ou dropped (→ todo, finished retiré, note « rouvert ») — la seule façon de rouvrir, archivé compris (il revient dans le fichier du plan) ; lot que le moteur a lancé : la commande cadence moteur oublier à taper est dite (L1303)
  raf note <id> "texte"
  raf attente [appliquer]   le plan en attente (L695) : sur une branche tenue par un programme (cadence run, porte jouée dans l'arbre principal), toute écriture de raf (add, note, start, done, drop, todo, status, review, ux, demande…, L893) va dans .cadence/plan-en-attente.yaml (jamais suivi) au lieu du plan ou du registre, et le hook pre-commit refuse le commit ; sauf sous un cadence run dont le worktree ne touche pas ce qu'elle écrit (le plan ou le registre) : elle est écrite tout de suite (L893) ; le programme applique l'attente en rendant le dépôt ; appliquer le joue à la main, refusé tant qu'elle est retenue ; chaque écriture jouée devient son propre commit de plan, dans l'ordre (L894), un échec ou un commit refusé arrête là ; le pre-push compte les raf review en attente
  raf demande [new "texte" [--lot L12]… [--precision "texte"]… | <D-n> [precision "texte" | etat ouverte|livrée|vérifiée|abandonnée ["preuve ou raison"] | lot <id>]]   le registre des demandes (.cadence/demandes/D-<n>.json, L722) : sans argument les demandes ouvertes, avec D-n l'entrée ; new crée D-<n suivant> (L841 : texte mot pour mot, date du jour, ouverte, preuve null, precisions [], imprime « Noté D-n : … » ; sur une branche tenue le D-n est réservé tout de suite ; L910 : --lot écrit lots, --precision une précision datée, l'entrée jouée depuis l'attente est commitée) ; precision ajoute une précision datée (le texte d'origine n'est jamais réécrit), etat change l'état (preuve requise pour livrée et vérifiée, ajoutée à la preuve d'avant ; raison pour abandonnée, rangée dans raison avec la date et l'état d'avant), lot rattache un lot ; mis en attente sur une branche tenue, une écriture invalide refusée avant
  --verbose             avec done, ux, review, note, move ou public : imprime la ligne « id  état  titre entier » du lot touché ; avec hook post-commit : le titre entier (sinon 60 caractères au plus)
  raf title <id> "nouveau titre"   remplace le titre d'un lot, de tout statut (done compris), et note l'ancien dans une note datée
  raf ux enable         revue UX obligatoire avant « done » pour les lots --visible
  raf ux <id> "verdict" enregistre la revue d'ergonomie du lot (agent ux-reviewer)
  raf review enable     revue de code obligatoire avant « done » pour les lots qui ont des commits
  raf review <id> "verdict" enregistre la revue de code du lot (agent code-reviewer)
  raf show <id> [--notes]   le lot : statut, dates, after, titre public, visible et verdict ux (lot visible), notes datées, commits comptés ; --notes : les notes seules
  raf commits <id>      les commits du lot que compte la porte de revue de code, du plus ancien au plus récent ; --revue : le modèle conseillé pour relire ses commits non revus (L976), la ligne de lead tour et de la fin de cadence run
  cadence relecture <lot> --brief <fichier> [--rapport <fichier>] [--passe n]   second relecteur externe optionnel (L1059, clé review.second de cadence.yaml ; absente, aucun appel) : lancé par le lead en parallèle de la revue, sur le même brief (entrée standard), pour un lot visible (passes 1 et 2) ou la 1re passe d'un lot à logique d'états (review.second.statePaths) ; jamais au-delà de la 2e passe ni sur un lot de doc ou de plan seul ; au plus review.second.cap relectures (8) par fenêtre glissante de windowHours (5 h), au-delà la revue seule suffit et la sortie le dit ; sa sortie va au rapport (--rapport, sinon <brief>.second-relecteur.md) ; code 0 même relecteur indisponible
  raf now               ce qui est en cours, la suite, les derniers terminés
  raf list [--status todo|doing|done|dropped] [--json]   les lots, une ligne chacun ; --json : un tableau JSON des lots (clés du fichier du plan, champs d'extension sous extras)
  raf export [--json]   le plan entier en un document JSON stable (schema, project, prefix, lots avec champs d'extension, archivés compris), sans date de génération
  raf events [--since AAAA-MM-JJ] [--json]   les événements du plan : cree, demarre, termine, abandonne, livre, note (dates et notes des lots), etat (changements de state: dans l'historique git du plan) et commit (un par lot cité) ; --json : { schema, project, events }
  raf check [--since date] [--idle 7]   (défaut : date « since » du plan) code 1 s'il y a des écarts
  raf ignore <sha> | "<sujet exact>" [--reason texte]   acquitte un commit sans lot, citant un id inconnu ou des lots sans y travailler, sans réécrire l'historique ; raf check --ignored les liste
  raf docs-ok <lot> --reason texte   acquitte l'écart docs.sync d'un lot (documentation en retard) avec la raison pour laquelle la documentation reste telle quelle (plan en lecture seule : .cadence/docs-ok.yaml, le plan n'est pas touché) ; lu par raf check et le tableau du lead, qui ne comptent plus le lot
  raf archive [--before date] [--dry-run]   déplace les lots done et dropped (terminés avant la date, s'il y en a une) du fichier du plan vers .cadence/archive/<année>.yaml ; le plan chargé présente toujours tous les lots (show, list, check, now, news, perf… inchangés), seules les sessions ne lisent jamais l'archive ; reste dans le plan un lot qui a un écart ouvert (raf check) ; un id présent dans deux fichiers est une erreur nommée ; rejouable
  raf gantt [-o .cadence/gantt.html]
  raf import --from-config [--out plan-natif.yaml] [--verify] [--rename ancien=nouveau]… [--force] [--dry-run]   écrit en natif (.cadence/raf.yaml par défaut) le plan tenu par un autre outil que décrit cadence.yaml (plan.lots, fields, statuses, estimates), sans perte : états d'origine gardés (state:), effort en jours (estimate_label:), sous-lots à plat avec parent:, clés non mappées recopiées telles quelles (--rename pour celles qui portent un nom du natif) ; le fichier d'origine n'est jamais touché ; --verify relit le fichier écrit et rejoue l'écriture inverse ; --dry-run vérifie sans écrire
  raf import --to-config [--from plan-natif.yaml] [--out plan.yaml] [--rename ancien=nouveau]… [--force] [--dry-run]   le chemin inverse : réécrit au format d'origine (états, effort en libellé, alias, clés non mappées) le plan natif, écritures faites depuis comprises ; remplace la liste des lots du fichier d'origine (--force) en gardant ses autres clés ; refuse un statut qu'aucun état du format ne porte
  cadence config set <clé> <valeur> --all [--dry-run] [--depth n]   pose la même clé dans le cadence.yaml de chaque projet du dossier (ceux de lead tour), commentaires et ordre gardés, un lot de config qui la cite (raf add + start) et un commit à chemin explicite par projet ; ne pousse pas ; liste ce qui est fait et sauté (dépôt sale, déjà posée, plan en lecture seule) ; s'arrête sur une config qui ne se relit pas
  raf migrate [--dry-run] [--strict] | cadence migrate [--dry-run] [--strict]   déplace le plan hérité docs/plan/raf.yaml (plus lu depuis 3.1.0) vers .cadence/raf.yaml (git mv) et réécrit les lecteurs du chemin dans le dépôt ; renomme la clé orchestrate: (plus lue depuis 3.1.0) de cadence.yaml en porte: et retire les clés qui ne servaient qu'aux vagues (L855, commentaires gardés) ; nomme sur stderr (chemin:ligne) les tests du projet qui lisent encore la clé orchestrate, à faire lire porte (L999), --strict refuse alors la migration ; --dry-run les liste sans rien toucher ; refusé sur une branche tenue par un programme (L948) ; refus tant qu'un lecteur n'est pas traité (migrate.keep de cadence.yaml pour ceux qui ne lisent pas le plan) ; rejouable
  raf hook install      (pre-commit, post-commit, pre-push et reference-transaction, L1062 : un cherry-pick, merge, pull, rebase ou update-ref qui déplace une branche tenue est refusé avec le geste, CADENCE_PASSER_TENUE=1 pour passer outre ; cadence.yaml hook.autostart: warn|refuse|start ; hook.docs: warn|refuse, un fix( qui change un identifiant cité par la doc sans la toucher ; le pre-commit refuse un commit sur une branche tenue par un programme, voir raf attente, et un commit du plan ou d'une entrée des Nouveautés sans son fichier dérivé à jour (plan.onWrite.files ; nouveautes.json de cadence news build, déclaré ou suivi, L939) ; dans un pre-commit maison le bloc raf va en tête, une réinstallation l'y déplace)
  cadence lead tour [dossier] [--idle 3] [--depth n] [--json [--panneau] | --court [--lu n]]   (--panneau, L1164 : avec --json, les seuls champs que lit le panneau des lots de cadence-hud — avancement, lots, lots en cours, clos, non publiés —, sans la dérive ; --court, L1167 : le tour du salon avec lead.salon: on, 30 lignes au plus — ⚠ perf, questions des runs en attente, lignes « au lead » du moteur non dites lues, créneaux ; --lu n les dit lues jusqu'au rang n) le tableau du lead, sans modèle (et, sous les lignes, ⚠ N lots done depuis le dernier tag v<x.y.z> quand des lots en service ne sont pas publiés, et doc · <projet> : … quand le README ou la clé docs.sync manque, L1124) : une ligne par sous-dossier qui a un plan, ou la ligne du dossier seul s'il est lui-même un projet (en cours, dérive, notes de clôture, prochain lot tirable, dépôt), précédées de l'en-tête perf : une ligne par ⚠ de cadence perf, rien si tout est stable
  cadence suivant [dossier] [--depth n] [--json]   sans modèle et sans rien lancer (L931) : le prochain projet:lot à lancer depuis le dossier parent, ou « rien » avec la raison ; ordre priority: du cadence.yaml du dossier (sinon celui du tour), créneaux libres du registre (0 : rien), dépôt tenu sauté (tâche locale, livraison, porte, banc, ou plein : moteur.parDepot runs, 2, locaux et des machines comptés une fois ; à côté d'un run, un lot reste proposé sauf si sa note « fichiers : … » et celle du lot du run se recoupent, L892, L1096 ; les dépôts où rien ne tourne d'abord), un lot en cours sans run ni commit avant un lot neuf (run fini ou commits : en revue, jamais relancé), puis un lot en tête (validé par l'humain ou son apres: passé, L1018), puis les tirables aux ressources libres hors « à décider » et porte.continue (exclude, maxEstimate, « non tirable »), et hors lot dont le titre ou after: nomme un lot encore ouvert (dit en attente, L1129) ; code 0 un lot, 1 rien ; lead tour en donne la ligne « prochain dans l'ordre » ; avec la clé lancement: (L1022), la machine où le lancer d'après les sondes, ou « attendre » si aucune n'est sous ses seuils ; avec la clé moteur:, chaque lot prêt que le moteur ne tirera pas et pourquoi (L1303)
  cadence suivant --tous [--project nom] [dossier] [--depth n] [--json]   (L1107) tous les lots tirables, dans l'ordre où cadence suivant les rendrait l'un après l'autre et avec les mêmes filtres (dépôts tenus, en revue, à décider, porte.continue, runs des autres machines), rangés par rang ; --project : ceux d'un seul projet ; sans machine choisie ; JSON stable (version 1) pour un script hors du paquet, qui n'importe jamais dist/ ; code 0 un lot au moins, 1 aucun (raison dite)
  cadence moteur passe [dossier] [--depth n] | moteur bilan [--jour AAAA-MM-JJ] [--json] | moteur oublier <projet:lot> | moteur lu <projet:lot|tout> | moteur reprise <run> [--json]   le moteur de lots (L1081, clé moteur: du cadence.yaml du dossier ou d'un parent ; docs/moteur.md) : un passage, joué par un minuteur, remplit les places libres des machines déclarées froides aux heures ouvertes avec les lots de cadence suivant (seul responsable de l'ordre), voit les runs de chaque machine (au plus moteur.parDepot runs par dépôt, un dépôt plein est une raison valable ; moteur.affinite : projet → machines, L1096), ne relance jamais un lot lancé, passe au suivant sur un refus et saute un lot refusé deux fois, ne tire ni lot de banc ni lot d'un autre dépôt (repos:), récupère les runs finis (reconnus par l'id du run ; recuperer en échec rejoué, 3 essais, L1096), signale questions et trous de plus de moteur.signal minutes avec les projets sautés (une place libre n'a de raison valable que si aucun projet n'est sauté pour une autre cause qu'un dépôt plein) ; bilan : trous sans raison valable et lots lancés du jour ; oublier : le lot peut être tiré de nouveau (project:L12 suffit pour parent/project:L12 si une seule clé connue finit ainsi ; sinon code 2 et la liste, L1303) ; lu : les FINI que lead tour montre sont lus ; L1250 : un run qui attend la remise à zéro du quota garde sa place, aucun lancement tant qu'un run attend (« quota : aucun lancement jusqu'à 12:50 UTC », une ligne au journal), et reprise <run> donne son tour à un run après la remise à zéro (code 0 : tour venu ; 1 : en attente, places prises ou seuils de lancement: atteints)
  cadence lead priority <projet> --before|--after <projet> [dossier] [--depth n]   range un projet dans la liste priority: du cadence.yaml du dossier (ordre du tour, de cadence suivant et du panneau des lots), commentaires gardés ; ne commite pas
  cadence projets [dossier] [--depth n] [--json]   (L1118) les projets du dossier dans l'ordre priority:, chacun avec son état : en pause (nommé par la clé pause: du cadence.yaml du dossier, nom exact, jamais par préfixe), en cours (un lot à faire ou en cours), fini, sans lot ou illisible, et ses comptes de lots ; sans dossier, celui du lead ; ⚠ un nom de pause: qui n'est aucun projet ; lecture seule ; code 1 quand un ⚠ ou un plan illisible est montré ; JSON stable (version 1)
  cadence lead hold <étiquette> [--ttl minutes] [--projet <dossier>] | lead release <étiquette>   déclare (60 min par défaut), puis rend, une session lancée à la main par le lead : elle est soustraite des créneaux libres de lead tour et de la bande cadence-hud ; au TTL échu, lead tour la signale en ⚠ jusqu'au release ; refusée si elle nomme un cadence run vivant, par son id, ou par son lot dans le dépôt de la session (--projet, ou projet nommé dans l'étiquette ; L1204)
  cadence lead jour [dossier] [--json]   le compteur du jour du dossier lead (L1186) : « aujourd'hui, en lots : livrés au plan N · clos au plan M · poussés sur le distant K · en correction C », puis « conformes en attente de push : P » quand il y en a, et un projet par ligne ; livrés = delivered: du jour, clos = done du jour (depuis minuit), poussés = lots clos, quel que soit le jour, dont un commit de travail est arrivé aujourd'hui sur origin/main (reflog local, sans réseau) ; la bande cadence-hud et l'en-tête de la salle des machines le montrent ; --json : ce que lit la bande
  cadence lead plafond [<n> | aucun]   le plafond que le lead s'applique sous CADENCE_MAX_SESSIONS (rythme du quota…) : les créneaux de la bande cadence-hud et de lead tour se comptent sur lui ; jamais au-dessus du réglage ; sans argument, le plafond appliqué
  cadence corrections [dossier] [--classify [--model m]] [--cache fichier] [--cache-sous-causes fichier] [--sample n] [--until date] [--since date] [--json]   mesure des passes de correction des runs de cadence run des projets du dossier : lots à ≥1 et ≥2 corrections, par projet, visibles ou non, passes par cause (classées par Ollama avec --classify, hors quota)
  cadence perf [dossier] [--since date] [--json]   tableau de bord du workflow, sans modèle : deux fenêtres (7 derniers jours contre les 7 précédents) lues dans les runs de cadence run des projets du dossier et les plans (lancé dans un dépôt, racine ou sous-dossier : le plan de ce dépôt, L973), chaque vitesse à côté de sa qualité, ⚠ au-delà de 25 % de dégradation ; délais création → done → livraison, durée de mur par étape, coût par lot livré (grille cadence.yaml perf.prices, monnaie perf.currency) ; --since est un jour qui tronque les fenêtres ; compactages des runs et leurs minutes, perdues au-delà de run.compactLossPercent
  cadence cost <déroulé.json|yaml> [--config cadence.yaml] [--json]   le coût estimé d'un déroulé, sans modèle ni banc (L693) : sessions, appels par session, socle, croissance et sortie par appel, part lue dans le cache, modèle ; chaque appel renvoie tout le contexte, cache lu au prix cacheRead, cache écrit au prix cacheWrite (sinon entrée × cacheWriteFactor, 2 par défaut), prix du déroulé ou de perf.prices, la grille de cadence perf (L704) ; une ligne par session puis le total (docs/cost.md)
  cadence inspect [dossier] [--jour AAAA-MM-JJ] [--json]   l'inspection des runs de cadence run du dernier jour de runs (ou de --jour), sans modèle : minutes de chaque lot, de ses portes et ses sessions, mode de ses runs, pièces à lire avant d'écrire et leur taille, compactages et leurs minutes, pertes classées par cause (porte rouge, rendu au lead, refus d'intégration, conflit, correction après revue, compactage au-delà de run.compactLossPercent, reprise du lead), cause déjà vue un jour d'avant (récidive) et le lot du plan qui la traite, sinon la commande raf add qui la supprimerait
  cadence ref add <document.pdf> [--sections 3-5,9] [--slug nom]   enregistre un document de référence hors du dépôt (references.dir de cadence.yaml, sinon $XDG_DATA_HOME/cadence/references) : pages rendues à 200 dpi, texte positionné, images incluses, index des figures et des passages qui les citent ; exige poppler, ImageMagick et tesseract (outil absent nommé avec sa commande, code 2)
  cadence ref analyse <document.pdf> [--sections 3-5,9] [--slug nom] [--model sonnet|opus|haiku] [--model-b sonnet|opus|haiku] [--seuil 30] [--double]   la chaîne : add, puis UNE lecture (une session de l'agent reference-analyst, lectures/a.json, le programme relit le fichier : ref check, document et genre) ; --double : deux lectures indépendantes (A sur --model, B sur --model-b, lectures/a.json et b.json), ref diff, le troisième regard (agent reference-verifier : confirme ou écarte ce qu'une seule lecture porte, d'après une découpe) et l'inventaire réconcilié (inventaire.json, usage.tokens = les trois sessions) — option dont la mesure n'a pas montré de gain (docs/mesures/ref-double-lecture-2026-10-25.md) ; --model-b et --seuil n'ont de sens qu'avec --double ; plafond déclaré : 20 pages par lecture ; code 1 lecture refusée ou (--double) trop d'éléments non appariés (--seuil, 30 %), 2 refus (plafond, modèle, session en échec), 3 quota
  cadence ref diff <lecture-a.json> <lecture-b.json> [--out inventaire.json] [--seuil 30]   réconcilie deux lectures du même document (même slug et même empreinte) : concordant → un élément lu ou mesuré, divergent → incertain avec les deux versions, seul (une lecture) → incertain en attente du troisième regard ; silences réunis ; au-delà de 30 % d'éléments non appariés (--seuil, en pour cent) code 1 et rien d'écrit ; --out écrit l'inventaire
  cadence ref measure <slug> <page> <page | x,y | x,y,l,h> [--quoi couleurs|contraste|boites|texte] [--largeur 1440] [--json]   mesure une zone d'une page rendue (pixels de la page) : couleurs (point, moyenne, dominantes), contraste WCAG 2.2, boîtes, mots OCR tesseract et taille de police estimée ; valeurs ramenées à 1440 px de large, tolérance déclarée
  cadence ref check <inventaire.json | lecture.json>   valide un inventaire ou une lecture (schéma version 1, modèle templates/inventaire.json) : une ligne « ✗ chemin : raison » par écart puis « N écart(s) » sur la sortie standard (code 1), le résumé par type sinon (code 0) ; fichier absent, vide ou illisible : code 2 ; n'appelle aucun outil système
  cadence ref coverage <inventaire.json>   couverture d'un document de référence, sans modèle : les éléments qu'aucun lot fait ne couvre (lot qui cite l'id) et qu'aucune exclusion écrite avec sa raison (clé « exclusions » de l'inventaire) ne justifie, une ligne ✗ chacun ; code 1 s'il en reste, 0 sinon, 2 pour un appel mal formé ou un fichier qui n'est pas un inventaire valide
  cadence ref eval <attendu.json | dossier> <lecture.json | dossier> [--json]   note une lecture contre l'inventaire attendu (vérité connue) : rappel et précision par type, faux lu (éléments sûrs et faux), pièges trouvés, tokens par page (usage.tokens de la lecture) ; lecture d'un autre document refusée (code 2) ; sur dossiers, un cas par sous-dossier (attendu.json / lecture.json)
  cadence ref corpus <dossier> [--sans-rendu]   écrit le corpus synthétique à vérité connue (7 pièges : texte ambigu levé par une figure, figure qui contredit, table en image, gabarit BUFR, contrôle translucide, page Proposal, scan bruité) : par cas document.html et attendu.json, puis document.pdf et page-<n>.png (1700×2200) rendus par Playwright (CADENCE_PLAYWRIGHT = dossier du paquet) ; dossier existant ou Playwright introuvable : code 2
  cadence release stable <x.y.z> [--reason "<correctif bloquant>"]   avance le canal stable (dist-tag npm) sur une version publiée, une fois par semaine après le banc du samedi (refus à moins de 6 jours de la précédente ou en arrière, sauf correctif avec sa raison) ; n'écrit rien, imprime le tag stable/v<x.y.z> et le npm dist-tag add du lead (L972, docs/canaux.md)
  cadence --version --canal   la version installée et son canal npm (stable, latest ou hors canal), lu au registre
  cadence --version --empreinte   la version et l'empreinte des sources du code exécuté (3.1.1+0a1b2c3d4e5f : src/, v2/src/, bin/, scripts publiés, verrou des dépendances ; jamais dist/), comparée par le moteur entre le lead et une machine (L1073)
  cadence docs confirm <doc> --reason "<vérifié contre quoi>"   note qu'un document de docs.release (cadence.yaml) a été relu contre ses sources et reste juste (.cadence/docs-release.yaml, à commiter) ; un nouveau changement de source l'annule ; cadence release [--dry-run] s'arrête (code 1) avant toute porte tant qu'un document dont une source a changé depuis la dernière version n'est ni corrigé ni confirmé (L1364, docs/releasing.md#documents-to-reread)
  cadence release patch|minor|major [--dry-run] [--force-niveau "<raison>"]   prépare le commit de version (package.json, package-lock.json, plugin.json, marketplace.json, CHANGELOG.md, qui assemble les fragments de changelog.d/ s'il existe et les retire) sans commiter ni publier ; écrit les formes manquantes de docs/whats-new.md (L753) et les vérifie, rejoue la CI de publication dans un clone jetable du commit de version, sans la suite de tests quand GitHub l'a déjà jouée verte sur ce code (L1354) (--dry-run aussi, sur le commit simulé, L918) et imprime les étapes du lead : refus sur un arbre sale, un [Unreleased] vide sans fragment, un fragment mal formé, une version déjà taguée ou un niveau sous celui que dicte le CHANGELOG (Added → minor, Removed ou entrée **Breaking** → major, L1041 ; --force-niveau et sa raison, écrite dans la section de la version, pour passer outre)
  cadence release patch|minor|major --suite | release --suite   prépare puis joue elle-même les étapes du lead (commit de version, tag, porte, éval enveloppée par scripts/eval-plugin.mjs, push, suivi du run, npm view, mise à jour du plugin), arrêtée au premier rouge (tag retiré à la porte ou à l'éval) ; sans patch|minor|major, reprend la release préparée là où git la montre (L924)
  cadence verify [--retry s] [--sha rév]   rejoue deliver.verify hors livraison : 0 vert (et, au sha de la dernière livraison rouge, l’inscrit au journal des livraisons), 1 effet rouge, 2 rien à vérifier
  cadence verify --gate --sha rév [--project dossier] [--garder]   porte du projet (porte.build puis porte.test), jouée au sha dans un worktree jetable aux dépendances copiées (porte.worktreeDeps), même l'arbre principal propre au sha (verify.inPlace: true : l'arbre principal ; au commit de version, build seul quand GitHub a joué la suite verte sur ce code, L1354), puis le retire (--garder : gardé au rouge, chemin dit) : 0 vert, 1 rouge avec les tests en échec (sans test nommé : sortie entière dans .git/cadence/verify-gate/, chemin dit), 2 rien à rejouer ; une étape verte à plus de 70 % de son délai est dite en une ligne avant le verdict, sans changer le code (L1331) ; le verdict (0 ou 1) est noté par sha et le hook pre-push refuse un push dont le sha n'a pas de verdict vert (CADENCE_PUSH_UNGATED=1 passe outre ; porte.push: ci : la branche principale part sans verdict si sa CI joue chaque envoi) ; sur porte.gate.host, sinon sur la machine que retient lancement: parmi celles qui déclarent porte (L1030, docs/remote-gate.md)
  cadence verify --gate --sha rév --tests a,b   tests ciblés d'une revue (porte.testReplay, {files} = a b), joués au sha là où joue la porte (hôte, machine de lancement:, sinon copie jetable) ; aucun verdict noté : 0 vert, 1 rouge, 2 rien joué
  cadence eval <lot> [--dry-run]   rejoue, bras « with » seul, les cas d'éval du plugin (evals/) que la clé evals de cadence.yaml lie aux fichiers des commits du lot, et note chaque verdict au sha de HEAD (facturé, ~0,40 $ et ~1 min par cas) ; raf done refuse un lot dont un de ces cas n'a pas de verdict vert pour le contenu actuel de ses fichiers (L755) ; refus si un fichier couvert n'est pas commité ; 0 tous verts ou rien à rejouer, 1 un cas rouge, 3 aucun rouge mais un cas non jugé (connexion, limite d'usage, délai : le lot n'est pas en cause, L1287) ; un cas noté par un modèle et rouge est rejoué sur le point de départ du lot (main) et ne refuse que si le lot réussit au moins 2 essais sur 3 de moins (L1309) ; --dry-run dit les cas et les commandes
  raf news new <lot…> [--title t] | list | check | stamp | build [-o dossier]   (aussi « cadence news … »)

Un commit appartient à un lot quand son message cite l'identifiant : « feat(L3): … », « L3/t1 ».
Quand la portée du sujet cite des lots — « feat(L3): … », « chore(L31,L32): … » — elle seule décide : une
mention en passage (« page équipe (L27) »), une plage (« L28–L31 », « L45 à L48 ») ou le corps n'y comptent pas.
Sans portée citant un lot, tout le message est lu : « fix: L3 corrigé », « L3/t1 ».
Un commit qui ne touche que le plan, la clé plan: de cadence.yaml (deliver/session sont du travail) (et les fichiers déclarés sous plan.files, un plan
publié par exemple, ainsi que le fichier d'attendus QA : docs/qa/expectations.md ou qa.expectations) n'a pas à en citer, et ne compte pas pour les lots qu'il cite ; le sujet n'y change rien.
Un lot --visible attend une entrée Nouveautés (docs/nouveautes/, --dir) avec capture ; raf check le vérifie.
Un texte qui commence par « - » se passe après « -- » : raf note L1 -- "-5 %".
Le plan est .cadence/raf.yaml (versionné, jamais publié avec docs/ ; un docs/plan/raf.yaml hérité n'est plus lu depuis 3.1.0 : raf le refuse et nomme cadence migrate, qui le déplace), ou celui que nomme « plan: » dans cadence.yaml ; un plan tenu par un
autre outil se lit sans migration (correspondance des champs, voir docs/raf.md du paquet @sylad/cadence) et reste en lecture seule.
Options communes : --file chemin (ou RAF_FILE), RAF_TODAY=AAAA-MM-JJ pour figer la date.`;

/**
 * Les commandes retirées en 3.1.0 : leur nom tapé (tous modes, toutes options) répond par ce qui les remplace, code 2, sans pile d'erreur. `raf <nom>`
 * et `cadence <nom>` passent par `run` ; bin/cadence.js lit la table pour un outil qu'il ne connaît plus.
 */
export const COMMANDES_RETIREES: Readonly<Record<string, string>> = {
  'cadence orchestrate': 'cadence orchestrate est retiré (3.1.0) : un lot se fait avec cadence run "<demande>" --lot <lot> (une demande, une session, porte, '
    + 'intégration ; cadence run --help), les runs en cours se suivent avec cadence run --liste et les créneaux libres avec cadence lead tour.',
  'raf did': 'raf did est retiré (3.1.0) : un lot récurrent refait se clôt par raf done <lot> (il revient à faire, '
    + 'le « dû depuis N j » repart de ce jour), et raf note <lot> "texte" pour la trace.',
  'raf quickwins': 'raf quickwins est retiré (3.1.0) : les gains rapides prêts (estimation ≤ 0,25 j, ou ⚡) sont listés par cadence session start '
    + '(section « Gains rapides »), les lots prêts par raf now.',
};

/** Le message d'une commande retirée, sous `raf` comme sous `cadence` ; undefined pour une commande vivante. */
const commandeRetiree = (nom: string | undefined): string | undefined =>
  nom === undefined ? undefined : Object.entries(COMMANDES_RETIREES).find(([k]) => k.split(' ')[1] === nom)?.[1];

/** Le nom et la version du paquet (`package.json` est à côté de `src/` comme de `dist/`). */
function ownPackage(): { name: string; version: string } {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; version: string };
}

export function run(argv: string[], io: Io): number | Promise<number> {
  setPlanNotice(io.err);
  setConfigNotice(io.err); // l'ancien nom de la clé porte: à migrer, une clé inconnue de porte:, dites une fois par commande
  try {
    // Comme `cadence --version` : en premier argument seulement, ailleurs c'est une option comme une autre.
    if (argv[0] === '--version' || argv[0] === '-v') {
      const own = ownPackage();
      // « --version --canal » demande au registre sur quel canal (stable, latest) est la version installée.
      // L1073 : « --version --empreinte » ajoute l'empreinte des sources du code exécuté, que le moteur compare entre le lead et une machine.
      if (argv[1] === '--empreinte') return imprimerIdentite(io);
      else io.out(argv[1] === '--canal' ? canalLine(own.version, own.name, distTags(own.name, io.env)) : own.version);
      return 0;
    }
    // Commande retirée : tous ses modes répondent par ce qui la remplace, avant toute lecture du plan.
    const retiree = commandeRetiree(argv[0]);
    if (retiree) {
      io.err(retiree);
      return 2;
    }
    const result = dispatch(argv, io);
    return result instanceof Promise ? result.catch((e: unknown) => failure(e, io)) : result;
  } catch (e) {
    return failure(e, io);
  }
}

/** `cadence init` (L922) : le socle des mécanismes génériques, hors de la table des commandes de raf (`raf init` reste le plan seul). */
export function initCadence(argv: string[], io: Io): number | Promise<number> {
  setPlanNotice(io.err);
  setConfigNotice(io.err);
  if (argv.includes('--help') || argv.includes('-h')) {
    io.out(HELP);
    return 0;
  }
  try {
    const result = cadenceInit(argv, io, run);
    return result instanceof Promise ? result.catch((e: unknown) => failure(e, io)) : result;
  } catch (e) {
    return failure(e, io);
  }
}

function failure(e: unknown, io: Io): number {
  if (e instanceof RafError) {
    io.err(`raf: ${e.message}`);
    return 2;
  }
  if (e instanceof Error && 'code' in e && String(e.code).startsWith('ERR_PARSE_ARGS')) {
    io.err(`raf: ${e.message} (un texte qui commence par « - » se passe après « -- »)`);
    return 2;
  }
  throw e;
}

/**
 * Les commandes qui ne lisent pas le plan (ni le cadence.yaml du dossier courant) : rendent `null` quand l'appel en
 * particulier, lui, en a besoin et passe à la table suivante.
 */
const BEFORE_PLAN: Record<string, (c: EarlyCtx) => number | Promise<number> | null> = {
  lead: cmdLead,
  suivant: cmdSuivant,
  projets: cmdProjets,
  moteur: cmdMoteur,
  inquisition: cmdInquisition, // L1363
  docs: cmdDocs, // L1364
  config: cmdConfig,
  corrections: (c) => corrections(c.rest, c.values, c.io),
  perf: (c) => perf(c.rest, c.values, c.today, c.io),
  inspect: (c) => inspect(c.rest, c.values, c.io),
  cost: (c) => cost(c.rest, c.values, c.io),
  ref: (c) => (c.rest[0] === 'coverage' ? null : refCommand(c.rest, c.values, c.root, c.io)),
  // Prépare le commit de version : écrit les fichiers de version, ne commite ni ne publie rien ; avec --suite (L924), joue ensuite les étapes du lead.
  // « release stable <x.y.z> » avance le canal stable (une fois par semaine, ou un correctif avec --reason) ; n'écrit rien.
  release: (c) => (c.rest[0] === 'stable'
    ? releaseStable(c.rest, c.values.reason as string | undefined, c.root, c.today, c.io.out)
    : releaseMarquee({
      rest: c.rest, dryRun: !!c.values['dry-run'], suite: !!c.values.suite, forceNiveau: c.values['force-niveau'], root: c.root, today: c.today, out: c.io.out,
      marque: { home: cadenceHome(c.io.env), now: c.io.now },
      // L1099 : les lots de l'intervalle depuis le dernier tag doivent avoir une revue conforme ; config et plan se lisent à chaque garde.
      revues: () => releaseReviewGuard(() => buildCtx({ ...c, command: 'release' })),
      // L1305 : la CI de la branche doit être verte sur le code publié
      ci: { gh: ghReel(c.root), plan: () => planFileIn(c.root, buildCtx({ ...c, command: 'release' }).planPath) },
    })),
  migrate: cmdMigrate,
  // Les hooks du plugin, avant toute lecture du plan : un rappel sort toujours en 0, une garde en panne en 2 (L1286).
  'claude-hook': (c) => {
    const input = () => (c.io.stdin ? c.io.stdin() : readFileSync(0, 'utf8'));
    // L922 : les gardes du greffon (processus, arret, heure, compactage, modele-agent), puis les hooks d'avant
    return claudeHookGarde(c.rest[0], input, c.io.out, { env: c.io.env, now: c.io.now(), err: c.io.err }) ?? claudeHook(c.rest[0], input, c.io.out, c.io.err);
  },
  spec: cmdSpecChecks,
  session: (c) => cmdSessionAll(c, run),
  attente: (c) => cmdAttente(c, run),
  demande: cmdDemande,
};

/** Les commandes qui lisent le plan. */
const WITH_PLAN: Record<string, (c: Ctx) => number | Promise<number>> = {
  init: cmdInit,
  add: cmdAdd,
  // L1044 : l'avis « plusieurs outils » du démarrage ne compte que les commandes que l'aide documente, sous leur outil (« raf list », pas « cadence list »).
  start: (c) => cmdSetStatus(c, commandesDocumentees(HELP)),
  done: (c) => cmdSetStatus(c, new Set()),
  drop: (c) => cmdSetStatus(c, new Set()),
  archive: cmdArchive,
  status: cmdStatus,
  todo: cmdTodo,
  note: cmdNote,
  title: cmdTitle,
  uses: cmdUses,
  plan: cmdPlan,
  import: cmdImport,
  move: cmdMove,
  public: cmdPublic,
  apres: cmdApres,
  screen: cmdScreen,
  estimate: cmdEstimate,
  visible: cmdVisible,
  maquette: cmdMaquette,
  config: cmdLotConfig,
  spec: cmdSpec,
  ux: cmdGate,
  review: cmdGate,
  commits: cmdCommits,
  relecture: cmdRelecture,
  show: cmdShow,
  list: cmdList,
  export: cmdExport,
  events: cmdEvents,
  now: cmdNow,
  ignore: cmdIgnore,
  'docs-ok': cmdDocsOk,
  check: cmdCheck,
  gantt: cmdGantt,
  hook: cmdHook,
  session: cmdSession,
  deliver: (c) => (c.values.marquer !== undefined || c.values.articles !== undefined ? cmdMarquer(c) : c.values.constat ? cmdConstat(c) : cmdDeliver(c)),
  verify: cmdVerify,
  eval: cmdEval,
  skills: cmdSkills,
  local: cmdLocal,
  news: cmdNews,
  ref: cmdRef,
};

/** Les commandes que `run` dispatche : le test d'aide vérifie qu'elles figurent toutes dans `HELP`. */
export const COMMAND_TABLES = [...new Set([...Object.keys(BEFORE_PLAN), ...Object.keys(WITH_PLAN)])];

// Une session lancée par cadence ne ferme pas un lot, n'enregistre pas de verdict à la place du lead et ne livre pas.
const LEAD_ONLY = new Set(['done', 'ux', 'review', 'deliver']);

/** Ce qui répond avant toute lecture du plan, ou null : une écriture de raf sur une branche tenue par un programme, puis les commandes de BEFORE_PLAN. */
function beforePlan(command: string, argv: string[], base: EarlyCtx): number | Promise<number> | null {
  const held = heldPlanWrite(command, argv, base, run);
  if (held !== null) return held;
  // Object.hasOwn : « constructor » ou « toString » ne sont pas des commandes.
  return Object.hasOwn(BEFORE_PLAN, command) ? BEFORE_PLAN[command]!(base) : null;
}

/** Les commandes qui prennent `--all` ou `--depth` (session start|close, config set) et celles qui ne prennent que `--depth` (le tour : `suivant`). */
const DEPTH_OK = new Set(['session', 'config']);
const TOUR_DEPTH = new Set(['lead', 'suivant', 'moteur', 'projets', 'inquisition']);

/** Ce qu'une session lancée par cadence ne fait pas à la place du lead : clore, noter un verdict, livrer, ni (L1136) poser une preuve de banc. */
function refuseLeadOnly(command: string, rest: string[], values: EarlyCtx['values'], env: NodeJS.ProcessEnv): void {
  const run = env[RUN_SESSION_VAR];
  if (!run) return;
  if (LEAD_ONLY.has(command)) throw new RafError(`${command} refusé dans une session de run (${run}) : c'est le travail du lead`);
  // la preuve de banc dit que le lead a joué le banc ; un run qui la poserait lui-même passerait la garde de raf done sans banc.
  // Les deux textes libres qui deviennent une note telle quelle : celui de raf note, et --note de raf add (L1133).
  const note = command === 'note' ? rest.slice(1).join(' ') : values.note ?? '';
  if (estPreuveDeBanc(note)) {
    throw new RafError(`preuve de banc refusée dans une session de run (${run}) : le lead joue le banc et la note`);
  }
}

function refuseEnTrop(command: string, rest: string[], values: EarlyCtx['values']): void {
  const refus = refusArguments(command, rest, values);
  if (refus) throw new RafError(refus);
}

/** La ligne de commande lue ; `raf drop L12 --reason` sans rien derrière donne la commande à taper, pas l'erreur d'analyse de node. */
function lireCommande(argv: string[]): ReturnType<typeof parseCli> {
  try {
    return parseCli(argv);
  } catch (e) {
    const { positionals: [command, ...rest], values } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS_RAF, strict: false });
    const refus = command === 'drop' && values.reason === true ? refusArguments(command, rest, { ...values, reason: '' }) : null;
    throw refus ? new RafError(refus) : e;
  }
}

function dispatch(argv: string[], io: Io): number | Promise<number> {
  const { values, positionals } = lireCommande(argv);
  const [command, ...rest] = positionals;
  if (!command || values.help || command === 'help') {
    io.out(HELP);
    return 0;
  }
  if (!DEPTH_OK.has(command) && !(TOUR_DEPTH.has(command) && !values.all) && (values.all || values.depth !== undefined))
    throw new RafError(`${values.all ? '--all' : '--depth'} ne va qu'avec session start ou session close`);
  const today: Day = io.env.RAF_TODAY ?? toDay(io.now());
  if (!isDay(today)) throw new RafError(`RAF_TODAY invalide : ${today} (attendu AAAA-MM-JJ)`);
  // Avant la mise en attente : un done, review ou ux d'une session lancée par cadence ne passe pas par le plan en attente pour être joué plus tard.
  refuseLeadOnly(command, rest, values, io.env);
  // Avant la mise en attente aussi : un mot que personne ne lirait n'y entre pas (L1385).
  refuseEnTrop(command, rest, values);
  const base = { rest, values, io, today, root: gitRoot(io.cwd) ?? io.cwd };
  const early = beforePlan(command, argv, base);
  if (early !== null) return early;
  const ctx = buildCtx({ ...base, command });
  if (!Object.hasOwn(WITH_PLAN, command)) throw new RafError(`commande inconnue : ${command} (raf --help)`);
  return withDerivedHint(ctx, WITH_PLAN[command]!);
}
