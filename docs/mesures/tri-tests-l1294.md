# Tri des tests : les 100 fichiers les plus lents (L1294, D-131)

Point de départ (30-12) : 861 fichiers de test, deux fois plus de lignes que le code, 616 fichiers au nom d'un lot. But du lot : une suite deux
fois plus courte sans perdre de protection. **Obtenu : 23 % de moins
(980 → 758 s), pas la moitié ; en durée cumulée, 24 % de moins, dont environ 18 points dus au lot. La protection mesurée est gardée.**

## Méthode

- Durée d'un fichier : temps mural, du premier au dernier cas (des cas joués ensemble se chevauchent),
  `CADENCE_TEST_WORKERS=3 npx vitest run --reporter=json`, le 30-12, sur la même machine (12 cœurs partagés avec d'autres sessions).
- Carte de la suite : les fonctions nommées de `src/`, `v2/src/` et `scripts/` que chaque fichier de test exécute, processus enfants compris
  (`NODE_V8_COVERAGE`). La colonne « propres » compte celles qu'aucun autre fichier n'exécute. La carte ne voit ni les scripts shell, ni les pages,
  et zéro fonction propre ne prouve pas un doublon : le même code sert plusieurs comportements.
- Un cas n'est retiré que si la suite restante devient rouge sur au moins trois mutations du code qu'il gardait (liste plus bas).

## Durées

| | Avant | Après | Écart |
|---|---|---|---|
| Durée de la suite (3 workers) | 980 s | 758 s | −23 % |
| Durée cumulée des fichiers (`tests` de vitest) | 2 391 s | 1 824 s | −24 % |
| 31 fichiers modifiés par le lot | 861 s | 385 s | −55 % |
| 830 autres fichiers | 1 489 s | 1 399 s | −6 % |
| Fichiers, cas | 861, 12 618 | 862, 12 617 | |

Charge moyenne sur 1 min : de 6 à 20 pendant la mesure « avant », de 4 à 20 pendant « après ». Les 830 fichiers que le lot n'a pas touchés ont aussi
baissé de 6 % : cette part vient de la machine. La même baisse ôtée aux 31 fichiers du lot (861 → 809 s à charge égale), le lot retire environ 424 s
cumulées, 18 % du total.

La suite « avant » avait deux cas rouges, le cliquet de `probe-L485-bords` et de `probe-L539-bords` : une ligne de `v2/src/run/run.ts` trop longue sur
`main` depuis L1275, réglée par ce lot. La suite « après » est verte.

Avant, les 10 premiers fichiers font 29 % de la durée, les 30 premiers 48 %, les 100 premiers 73 %. Le reste est réparti sur 761 fichiers : la
moitié ne s'atteint pas par ces 30 fichiers seuls, même en les retirant tous.

## Ce qui a été retiré

| Cas retiré | Ce qui le remplace | Mutations jouées sur la suite restante |
|---|---|---|
| `probe-L539-bords`, « cliquet contre origin/main » | `probe-L485-bords` (`--contre main`), commande `build` de la porte, `tests.yml` | 8 rouges sur 8 : trois exports et trois types jamais importés, une ligne trop longue, une base montée à la main |
| `qualite-l483`, knip relancé | le même cliquet | 3 rouges sur 3 : constante, fonction et type exportés sans usage (`src/verify/verify.ts`, `src/lead/lead.ts`, `src/plan/gantt.ts`) |
| `qualite-l484`, knip relancé | le même cliquet | 3 rouges sur 3 : type, constante et interface (`test/tmp-hygiene.ts`, `src/ref/store.ts`, `src/ref/figures.ts`) |
| `golden-master-l1032`, rejeu en ordre inverse | le rejeu de la version mineure suivante de `golden-master-version-montee-l1106`, fait en ordre inverse (ses trois rejeux sont gardés, voir plus bas) | `HOME` partagé entre les cas : rouge |
| `sondes-fenetres-l778`, second passage des 8 variantes | le premier passage | 3 rouges : fenêtre non gardée acceptée, `document.open` non vérifié, rapport muet. Une quatrième (`dire('fenetre', …)` retiré) survit, avec l'ancien fichier aussi : rien n'est perdu |
| `qualite-ci-mesure-l1051`, mesures répétées du dépôt | une seule mesure, lue par les cas | 3 rouges sur 3 : sha ignoré, écarts vides, worktree non retiré |

**Rétabli à la revue du 30-12 : les trois rejeux de `golden-master-version-montee-l1106`.** Le lot les avait remplacés par une recherche de la
version suivante dans le texte de `test/golden/` et un seul rejeu. La recherche ne voit pas un fichier de plus de 60 lignes, dont le golden ne garde
que l'empreinte (`scripts/golden-master-rendu.mjs`) : une version corrective ou majeure écrite en dur dans un skill ou un agent passait. Le test
rejoue de nouveau les trois versions suivantes (la mineure en ordre inverse), et un cas de contrôle mute `skills/lead/SKILL.md` pour montrer
l'écart d'empreinte que le texte enregistré ne montre pas. Durée du fichier seul, node 22.23.5, le 31-12 : 37,0 s, 35,1 s et 35,2 s (charge de la
machine sur 1 min : 14,4, 12,2 et 13,8) ; avec la recherche et un seul rejeu, le même jour : 54,5 s, 91,5 s et 51,0 s sous une charge de 37,9, 56,3
et 86,7 — la charge, pas le test, fait cet écart : ces tirages ne se comparent pas. La suite entière n'a pas été remesurée après ce retour ; les
758 s ci-dessus datent d'avant, à un rejeu.

## Ce qui a été accéléré sans retrait

- Bancs mini-blue (cinq fichiers) : les attentes du script deviennent réglables (`BANC_MB_PAS`, `BANC_MB_MARGE_S`) ; leur valeur livrée ne
  change pas. Au lancement, l'état du banc est relu toutes les 0,3 s pendant quatre tours, puis chaque seconde comme avant (30 s au plus hors appels).
- Cas qui attendent un processus ou un navigateur : joués ensemble dans leur fichier (`describe.concurrent`), trois passages verts chacun. Les sondes
  ouvrent trois navigateurs au plus (`test/sondes-reserve.ts`).
- `tempDir()` effaçait le dossier d'un cas concurrent à la fin d'un autre : corrigé (`test/helpers.ts`), test dans `test/menage-par-test-l1273.test.ts`.
- Essayé sur 70 autres fichiers lents : le reste n'y gagne rien (code synchrone) ou devient rouge (état partagé) ; laissé en série.

## Couverture

| Dossier | Lignes | Instructions | Fonctions | Branches |
|---|---|---|---|---|
| `src/` | 97,88 → 97,88 | 96,36 → 96,36 | 97,69 → 97,68 | 91,59 → 91,59 |
| `v2/src/` | 97,81 → 97,81 | 96,49 → 96,47 | 97,25 → 97,19 | 89,93 → 89,87 |
| `scripts/` | 93,78 → 93,82 | 91,78 → 91,82 | 93,94 → 94,02 | 85,77 → 85,78 |

Plus forte baisse : 0,06 point (seuil de la fiche : 0,5). `vitest run --coverage.enabled`, fournisseur v8, avant et après.

## Les 100 fichiers

Les 30 premiers ont été relus cas par cas (titres, durées, fichier voisin de la carte). Les 70 suivants sont classés d'après la carte et leurs titres, sans mutation :
aucun n'est retiré, et un doublon peut y rester. C'est la suite du lot, comme sa fiche le permet.

| # | Fichier | Avant (s) | Après (s) | Fonctions propres | Classe | Preuve |
|---|---|---|---|---|---|---|
| 1 | `v2/test/banc-mini-blue-revue-l1084` | 165.5 | 70.4 | 0 | protège | seul à jouer la revue du banc distant (`v2/scripts/banc-mini-blue*.sh`, invisibles de la carte) ; attentes réglables, aucun cas retiré |
| 2 | `test/sondes-fenetres-l778` | 84.5 | 18.7 | 1 | doublon partiel | fenêtres non gardées (v15, v16, v4…) ; second passage identique des 8 variantes retiré : le défaut était déterministe (commit 297a415a55). 3 mutations rouges, 1 survit avec l'ancien test aussi |
| 3 | `test/sondes-interaction-l778` | 71.6 | 49.1 | 11 | protège | seul à couvrir `apresNavigation`, `auRetour`, `nomDuPas` ; cas en concurrence, trois navigateurs au plus |
| 4 | `test/golden-master-version-montee-l1106` | 71.3 | 22.6 à un rejeu ; trois rejeux rétablis à la revue, non remesuré dans la suite | 0 | protège | seul à voir une version suivante écrite en dur dans un fichier réduit à son empreinte : les trois rejeux sont gardés, la mineure en ordre inverse |
| 5 | `test/porte-mod` | 56.4 | 54.4 | 7 | protège | seul à jouer `claude plugin test` et `tsc` sur le mod (`scripts/porte-mod.mjs`) ; vitest exclut `plugins/**` |
| 6 | `v2/test/banc-mini-blue-l901` | 50.8 | 19.1 | 0 | protège | passages du banc distant, arrêt et reprise (script shell) ; attentes réglables |
| 7 | `test/golden-master-l1032` | 44.6 | 31.9 | 8 | doublon partiel | aide et sorties des commandes ; rejeu en ordre inverse retiré, joué par `golden-master-version-montee-l1106` (rejeu de la version mineure). Mutation « HOME partagé » rouge |
| 8 | `v2/test/banc-parallele-l902` | 43.7 | 21.5 | 12 | protège | seul à couvrir `parallele.ts` ; cas en concurrence |
| 9 | `test/tenue-git-l1062` | 41.5 | 42.9 | 8 | protège | seul à couvrir `gitCommands`, `runRefusal`, `movedFiles` de `ref-guard.ts` |
| 10 | `test/mise-en-service` | 41.1 | 41.9 | 16 | protège | seul à couvrir 16 fonctions de `mise-en-service.mjs` |
| 11 | `test/probe-L539-bords` | 39.2 | 0.0 | 0 | doublon partiel | le cas « cliquet contre origin/main » refaisait `probe-L485-bords`, la commande `build` de la porte et `tests.yml`. 8 mutations rouges chez `probe-L485-bords` ; reste l'accord des versions (texte) |
| 12 | `test/deliver` | 37.4 | 12.0 | 0 | protège | livraison : descendants, signaux, délai ; trois groupes en concurrence |
| 13 | `test/qualite-ci-mesure-l1051` | 36.7 | 13.5 | 1 | doublon partiel | trois mesures du dépôt entier ramenées à une (`mesurerAuCommit`). 3 mutations rouges |
| 14 | `test/probe-L485-bords` | 35.2 | 30.4 | 0 | protège | garde le cliquet de la porte sur ce dépôt : c'est lui qui rend les autres mesures entières inutiles |
| 15 | `test/sondes-storage-state-l1212` | 28.2 | 20.4 | 6 | protège | seul à couvrir `refusDuNavigateur`, `origineValide`, `estUrl` ; cas en concurrence |
| 16 | `test/salle-mouvement-l1126` | 24.5 | 23.4 | 0 | protège | mouvement de la salle dans un vrai navigateur (page, invisible de la carte) ; sensible à la charge, laissé en série |
| 17 | `test/sous-taches-preuve-l1083` | 24.1 | 27.9 | 1 | protège | seul à couvrir `clotureEnSuspens` ; preuve d'une sous-tâche |
| 18 | `test/ref-analyse` | 23.1 | 21.0 | 2 | protège | `cadence ref analyse` : relance, journal des jetons |
| 19 | `v2/test/run-revue-11-12-l1061` | 22.6 | 16.9 | 0 | protège | verrou et reprise de `cadence run` avec de vrais processus ; trois cas en concurrence |
| 20 | `test/qualite-l477` | 22.0 | 6.9 | 1 | protège | le cliquet, `--migrer` compris ; groupe « dépôt réel » en concurrence |
| 21 | `test/salle-revue-11-12-l1126` | 20.4 | 20.3 | 2 | protège | coupure et relecture du serveur de la salle ; attend une vraie relecture de 5 s |
| 22 | `v2/test/run-signal-l711` | 18.9 | 13.6 | 1 | protège | cause d'arrêt d'un run `--fond` ; le premier groupe en concurrence |
| 23 | `test/ref-double-lecture` | 18.7 | 15.8 | 7 | protège | seul à couvrir `verdictsDuRegard`, `usageDesLectures` |
| 24 | `test/hook-autostart` | 17.7 | 15.3 | 5 | protège | seul à couvrir `syncIndexWithHead`, `matchesHead` |
| 25 | `test/qualite-l462` | 17.1 | 15.1 | 0 | protège | règles du cliquet et de son départ ; reçoit le cas de L1294 |
| 26 | `v2/test/run-signal-l932` | 15.6 | 17.1 | 0 | protège | outil ou commande de porte tué par un signal, dit au run |
| 27 | `test/analyse-adoption-l801` | 15.6 | 18.8 | 0 | protège | adoption de `cadence analyse` avec les vrais outils |
| 28 | `test/lead-tour` | 15.6 | 10.5 | 0 | protège | tour du lead : 52 cas courts, distincts |
| 29 | `v2/test/sequence-cli` | 14.9 | 12.2 | 0 | protège | commande `sequence` et ses refus |
| 30 | `test/retrait-vagues-l851` | 13.6 | 7.1 | 0 | protège | les commandes de vague retirées le disent encore ; de vrais lancements |
| 31 | `test/lancement-runs-charge-l1049` | 13.5 | 13.6 | 11 | protège | seul à couvrir la charge et le plafond de runs (`lancement.ts`) |
| 32 | `v2/test/run-disjoint-cible-revue-l1149` | 13.3 | 14.5 | 2 | protège | cible qui avance pendant l'intégration ; seul à couvrir `raisonPush` |
| 33 | `v2/test/banc-mini-blue-rouge-l985` | 13.3 | 10.0 | 0 | protège | un rouge du banc se voit dès qu'il est écrit (shell) ; attentes réglables |
| 34 | `test/moteur-integration-l1167` | 12.4 | 12.9 | 3 | protège | intégration par le moteur ; seul à couvrir `commandeSousTache` |
| 35 | `v2/test/ecran-juge-l1086-revue2` | 12.1 | 10.5 | 1 | protège | reprise de capture du juge d'écran ; la concurrence n'y gagne rien, laissé en série |
| 36 | `v2/test/run-gel-formatage-l1070` | 11.8 | 18.8 | 0 | protège | base de formatage gelée et commitée par le run |
| 37 | `v2/test/sauvegarde-run-l1227` | 11.8 | 11.5 | 5 | protège | seul à couvrir `sauvegarde-run.mjs` |
| 38 | `test/porte-deportee-pid-par-commande` | 11.7 | 11.7 | 0 | protège | un pid par commande distante (script de la porte déportée, invisible de la carte) |
| 39 | `v2/test/run-environnement-l1061` | 11.5 | 5.1 | 0 | protège | Ctrl-C et SIGTERM pendant `npm ci` ; cas en concurrence |
| 40 | `test/salle-l1126` | 11.3 | 11.1 | 1 | protège | machines, étapes et zéro config de la salle |
| 41 | `v2/test/run-arbre-sale-l1236` | 11.2 | 4.7 | 0 | protège | travail laissé non commité : run `sans-commit` |
| 42 | `v2/test/run-integration-l966` | 11.2 | 10.7 | 3 | protège | `index.lock` orphelin ; seul à couvrir `gitsVivants` |
| 43 | `v2/test/run-analyse-permise-l840` | 10.8 | 9.2 | 0 | protège | `cadence analyse` permise dans la session, et elle seule |
| 44 | `test/moteur-corrections-l1104` | 10.8 | 11.1 | 5 | protège | revue non conforme : correction en tête ; seul à couvrir `apresCorrection` |
| 45 | `test/porte-deportee` | 10.8 | 9.2 | 0 | protège | porte jouée sur l'hôte et repli local |
| 46 | `test/ecritures-arbre-tenu-l722` | 10.7 | 8.6 | 0 | protège | écritures en attente quand le dépôt est tenu |
| 47 | `test/spec-reseal` | 10.3 | 11.5 | 5 | protège | `cadence spec reseal` ; seul à couvrir `admettreFiche` |
| 48 | `test/golden-master-normalise-l1043` | 10.2 | 8.8 | 0 | protège | empreintes sur le contenu normalisé |
| 49 | `v2/test/run-analyse-l801` | 9.9 | 12.0 | 0 | protège | étape d'analyse de la porte du run |
| 50 | `v2/test/run-plafond-l971` | 9.8 | 4.1 | 0 | protège | plafond de coût avant l'escalade |
| 51 | `v2/test/run-integration-l865` | 9.7 | 8.9 | 0 | protège | deux runs qui s'intègrent ensemble ; verrou d'intégration |
| 52 | `test/build-dist` | 9.5 | 7.8 | 0 | protège | le `dist/` en service est le code du dépôt |
| 53 | `v2/test/banc-mini-blue-fuite-l960` | 9.4 | 7.4 | 0 | protège | aucun processus après un banc (shell) ; attentes réglables |
| 54 | `v2/test/run-battement-l1224` | 9.4 | 7.6 | 16 | protège | seul à couvrir 16 fonctions de `battement-run.mjs` |
| 55 | `v2/test/banc-niveaux-l689` | 9.2 | 4.2 | 0 | protège | niveaux du banc et garde de publication ; un groupe en concurrence |
| 56 | `v2/test/run` | 9.1 | 5.2 | 0 | protège | parcours principal de `cadence run`, choix du modèle |
| 57 | `test/avec-vos-outils` | 8.9 | 5.5 | 0 | protège | cadence avec les outils d'un autre projet |
| 58 | `v2/test/ecran-juge-l1086-revue` | 8.6 | 5.4 | 0 | protège | capture ratée puis reprise en SwiftShader ; deux groupes en concurrence |
| 59 | `v2/test/run-regeneration-l781` | 8.6 | 10.9 | 0 | protège | `run.regenerate` joué avant la porte |
| 60 | `v2/test/bench-cli` | 8.5 | 8.6 | 4 | protège | commande du banc ; seul à couvrir `controlesEclair` |
| 61 | `test/paquet-files-l698` | 8.4 | 0.0 | 0 | texte ou configuration | les chemins de `files` existent et couvrent chaque `bin` ; construit `dist/` une fois quand il manque |
| 62 | `v2/test/run-boucle-l947` | 8.3 | 6.7 | 3 | protège | boucle de revue ; seul à couvrir `consigneQa`, `lireQa` |
| 63 | `v2/test/run-signal-l1026` | 8.1 | 10.0 | 0 | protège | code 128 + n et trace dans l'état |
| 64 | `v2/test/passage` | 7.9 | 8.6 | 2 | protège | passage d'une séquence ; seul à couvrir `deLEtape` |
| 65 | `test/analyse-formatage-l1070` | 7.8 | 7.9 | 4 | protège | détection et sorties des formateurs ; 4 fonctions propres |
| 66 | `test/sondes-entete-l1006` | 7.8 | 4.6 | 2 | protège | menu d'une page de téléphone ; cas en concurrence |
| 67 | `v2/test/run-derives-l923` | 7.8 | 7.3 | 2 | protège | fichiers dérivés du plan ; seul à couvrir `restaurer` |
| 68 | `test/outils-porte-l1135` | 7.5 | 4.7 | 12 | protège | outils lus dans les commandes de porte ; 12 fonctions propres |
| 69 | `v2/test/run-processus-l837` | 7.4 | 6.9 | 4 | protège | processus arrêtés à la fin du run ; seul à couvrir la lecture par `ps` |
| 70 | `test/depot-tenu-l695-revue` | 7.3 | 7.2 | 0 | protège | verrou du dépôt rendu dans tous les cas |
| 71 | `v2/test/lecture-obligatoire` | 7.3 | 8.3 | 0 | protège | hook de lecture : 99 cas de commandes |
| 72 | `v2/test/banc-mini-blue-transcripts-l1084` | 7.1 | 1.8 | 0 | protège | sessions rapatriées avec chaque passage (shell) ; attentes réglables |
| 73 | `test/ref-add` | 7.0 | 6.5 | 1 | protège | `cadence ref add` ; seul à couvrir `slugOf` |
| 74 | `v2/test/recherche-bornee-l967` | 6.9 | 9.2 | 0 | protège | recherche depuis `/` refusée par les hooks |
| 75 | `v2/test/run-clore-l745` | 6.9 | 7.3 | 1 | protège | `--clore` archive avant de retirer |
| 76 | `test/gel-non-suivi-l1076` | 6.6 | 4.8 | 0 | protège | base non suivie pendant un rebase |
| 77 | `test/session-delais-ecriture` | 6.5 | 3.2 | 0 | protège | prolongation d'une session qui commite ; cas en concurrence |
| 78 | `test/attente-echec-l982` | 6.4 | 5.5 | 0 | protège | écriture en attente qui échoue |
| 79 | `test/plan-lock-edges-l468` | 6.4 | 6.0 | 0 | protège | verrou du plan au contenu inattendu |
| 80 | `v2/test/run-rejeu-seul-l842` | 6.4 | 6.9 | 11 | protège | rejeu d'un rouge seul ; 11 fonctions propres |
| 81 | `test/run-verrou-fichiers-l796` | 6.4 | 5.2 | 0 | protège | le run ne verrouille que ses fichiers |
| 82 | `test/verify-gate` | 6.3 | 7.3 | 0 | protège | porte rejouée au sha dans un worktree jetable |
| 83 | `test/sondes-fragment-l1217` | 6.2 | 2.1 | 0 | protège | ouverture d'une page à fragment ; cas en concurrence |
| 84 | `test/analyse-l801` | 6.2 | 4.8 | 10 | protège | clé `analyse:` et lecteurs de rapport ; 10 fonctions propres |
| 85 | `test/start-en-attente-tirables-l779` | 6.1 | 2.4 | 0 | protège | un lot dont le départ attend est vu en cours |
| 86 | `test/gel-release-l1112` | 6.0 | 4.1 | 0 | protège | gel posé par `cadence release` |
| 87 | `test/release-ci-l698` | 5.9 | 5.6 | 6 | protège | publication rejouée dans un clone neuf ; 6 fonctions propres |
| 88 | `v2/test/run-verifications-l792` | 5.7 | 9.5 | 1 | protège | vérifications nommées dans le brief |
| 89 | `test/ref-measure` | 5.6 | 6.3 | 26 | protège | `cadence ref measure` ; 26 fonctions propres |
| 90 | `test/en-revue-l1231` | 5.5 | 5.9 | 2 | protège | revue postérieure au run ; seul à couvrir `tapeeAuPlusTot` |
| 91 | `v2/test/run-verdict-porte-l786` | 5.5 | 8.3 | 0 | protège | verdict de la porte noté pour le hook pre-push |
| 92 | `v2/test/run-gh-lecture-l953` | 5.5 | 9.4 | 4 | protège | `gh` en lecture seule ; 4 fonctions propres |
| 93 | `test/salle-questions-l1189` | 5.5 | 2.8 | 0 | protège | icône et bulle des questions (page, invisible de la carte) |
| 94 | `test/qualite-l483` | 5.3 | 0.0 | 0 | texte ou configuration | le cas qui relançait knip est retiré : le cliquet le fait. 3 mutations rouges ; reste la lecture de la base |
| 95 | `v2/test/ecran-l993` | 5.3 | 4.4 | 0 | protège | clé `ecran:` et recette des deux bras |
| 96 | `test/qualite-l484` | 5.2 | 0.0 | 0 | texte ou configuration | même retrait que L483. 3 mutations rouges ; reste la lecture de la base |
| 97 | `v2/test/run-limite-usage-l1275` | 5.0 | 6.4 | 3 | protège | limite d'usage lue dans un champ fixe ; 3 fonctions propres |
| 98 | `v2/test/run-modele-l726` | 4.9 | 5.1 | 0 | protège | modèle de chaque passe |
| 99 | `v2/test/run-references-lot-l1276` | 4.9 | 10.2 | 1 | protège | mots de `references.run` cherchés dans le lot |
| 100 | `test/run-revue-conseillee-l976` | 4.6 | 4.6 | 0 | protège | la fin du run dit la revue conseillée |
