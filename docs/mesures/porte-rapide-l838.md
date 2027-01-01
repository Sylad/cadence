# Porte rapide de cadence run : mesure avant/après sur cadence (L838, D-33)

Constat de l'étude L835 : chaque porte de `cadence run` rejouait la suite complète (11 min sur cadence), à la porte du travail et
après chaque correction, puis encore à la livraison (`cadence verify --gate`). La porte rapide (`run.fastGate`, voir
[config.md](../config.md#fast-gate-during-a-run-runfastgate)) ne joue pendant le run que les tests touchés par le diff du lot ; la suite
complète reste jouée une fois, à la porte de livraison, car aucun verdict n'est noté pour une porte rapide.

## Méthode

- Avant : `npx vitest run` sur l'arbre du lot, une fois (`Duration` de vitest).
- Après : pour des lots déjà livrés, la sélection que fait `choisir` (scripts/porte-rapide.mjs) sur leur diff, avec la clé
  `run.fastGate` préparée dans `cadence.yaml` (en commentaire jusqu'à L1293, active depuis),
  puis la commande liée jouée telle quelle (`npx vitest related --run <fichiers>`).
- Machine : Big-Blue, 32 cœurs, charge 12 à 47 pendant la mesure (d'autres runs tournaient) : les durées sont des ordres de grandeur.
- Dans un run, chaque porte garde désormais sa portée et sa durée dans l'état (`portes[]` : `ciblee`, `ok`, `duree_s`) : la mesure
  continue sur les vrais runs sans outil à part.

## Résultats

| Lot | Fichiers touchés | Sélection | Fichiers de test joués | Durée |
|---|---|---|---|---|
| (suite complète) | — | — | 690 | 440 s |
| L757 (agents, doc, un script) | 8 | ciblée | 13 | 45 s |
| L811 (`scripts/analyse.mjs`) | 5 | ciblée | 504 | 356 s |
| L841, L794, L781, L778 | 9 à 37 | ciblée | non joués | — |
| L803 | — | suite complète : `cadence.yaml` touché | 690 | 440 s |
| L840 | — | suite complète : fichier supprimé | 690 | 440 s |

Lecture : le gain est net pour un lot périphérique (L757 : ÷ 10). Il est faible pour un lot qui touche un module central, importé
par presque tout (`scripts/analyse.mjs`, `scripts/etapes-porte.mjs` : 523 fichiers de test, 502 s, `src/cli.ts`, `v2/src/run/run.ts`) :
`vitest related` suit le graphe d'import et retrouve alors presque toute la suite. Le repli sûr (fichier supprimé ou déplacé, fichier
de `full`, `cadence.yaml`) joue la suite complète, comme avant. Depuis L1265, la suppression de tests que rien n'importe ni ne cite
ne la joue plus ; toute autre suppression la joue toujours.

## Limites

- Non mesuré : un run complet avec corrections, où le gain se multiplie par le nombre de portes rejouées. Le champ `portes[]` le
  donnera sur les prochains runs de cadence.
- Un test qui lit un fichier sans l'importer n'est trouvé que s'il cite son nom (lecteurs par nom) ou s'il est déclaré dans `bounds`.
  Depuis L1244 (issue #94), un fichier touché nommé par `docs.sync` ou cité par plus de `run.fastGate.citeMax` tests (10 par défaut) n'amène
  plus ses lecteurs par nom : sur les fichiers du commit 29bb63faa de cadence (21 fichiers, dont README.md et package.json), la sélection
  passe de 199 à 32 fichiers (mesure du 29-12, `choisir` de `scripts/porte-rapide.mjs`).
  Ce qu'il manque est rattrapé par la suite complète de la porte de livraison.

## Activation sur cadence (L1293, 30-12)

### Preuve sur le passé : les portes rouges

Pour chaque porte rouge des états de run (`.cadence-run/`, du 08 au 30-12), la sélection de `choisir` est refaite sur les fichiers du lot,
puis on regarde si le fichier de test rouge en fait partie. Une porte est « vue » dès qu'un de ses tests rouges est joué : elle est alors
rouge et la session corrige. Trois machines sont lues : dark-blue et mini-blue par le lot, Big-Blue à la relecture.

**`package.json` dans un run.** Hors d'un run, vitest rejoue toute la suite quand `related` reçoit `package.json` (`forceRerunTriggers`, réglage
par défaut). Dans le worktree d'un run il ne le fait pas : ce motif ne traverse pas un dossier pointé, et le worktree est sous
`.cadence-run/`. Les deux preuves sont donc calculées au plus étroit, sans cette relance.

#### dark-blue : 35 portes rouges, 30 runs (rejoué le 30-12 avec la configuration de ce lot)

`node docs/mesures/porte-rapide-l1293-rejeu.mjs <dossier des états> <sortie.json> [--large]` refait le tableau : l'arbre du commit jugé est
extrait sous un dossier `.cadence-run/`, comme un vrai run, et vitest dit quels tests rouges seraient joués (aucun test n'est joué). Les
fichiers du lot sont ceux de ses commits. L'état ne dit pas lesquels existaient au moment de la porte : la borne étroite retire tout fichier
que la correction a aussi touché, la borne large (`--large`) les garde. La vérité est entre les deux.

| Résultat | Borne étroite | Borne large | Lesquelles (borne étroite) |
|---|---|---|---|
| Rouge au build ou au cliquet, joués par la porte rapide comme avant | 7 | 7 | L1095 (1re), L1104, L1193 (deux), L1204, L1209, L1245 (run 100811) |
| Vu par la sélection | 4 | 12 | L892 (4e), L1049, L1087 (run du 11-12), L1224 |
| Vu : suite entière d'office (fichier de `full`) | 1 | 2 | L1087 (run du 12-12) ; borne large : L960 aussi |
| Vu par la seule règle `**` de `bounds` | 10 | 9 | L924, L937, L938, L939, L960, L962, L1016, L1024 (1re), L1043 (3e), L1101 |
| **Manqué** | 11 | 3 | voir ci-dessous |
| Non rejouable : le rouge n'est pas gardé dans l'état | 2 | 2 | L1024 (2e), L1095 (2e) |

Quatre des portes vues par la règle `**` le sont par les tests ajoutés à la revue : `mise-en-service` (L960, L962, L1043) et
`golden-master-l1032` (L1016). Les manquées, causes lues dans le rouge et dans le message de la correction gardés par l'état :

| Lot | Test rouge non joué | Cause | Borne large |
|---|---|---|---|
| L932, L1043 (1re) | `test/sondes-fenetres-l778` | Chromium sous charge, sans lien avec le lot ; aucune correction commitée | manqué |
| L1002 | `test/sondes-fenetres-l778` | né du lot : le rejeu seul de la porte (`scripts/rouges-porte.mjs`) rougissait un test vert seul | manqué |
| L892 (2e) | `test/sondes-interaction-l778` | Chromium sous charge ; la correction retouche le test | vu |
| L958 | `v2/test/run-integration-l966` | instable sur la machine de la porte ; correction dans `scripts/verrou-git-orphelin.mjs` | vu |
| L1126/t1, L1064 | `test/tenue-git-l1062` | git passé en 2.53 sur la machine ; correction dans `src/repo/ref-guard.ts` | vu |
| L1091 | `test/salle-v3-l1126` | le test lisait l'heure réelle, sa fixture datait de la veille | vu |
| L1225 | `v2/test/run-branche-lot-l1114` | sans lien avec le travail du lot ; correction dans `scripts/branche-du-lot.mjs` | vu |
| L1119, L1245 (run 144731) | `test/salle-rayures-l1210` | minutage sous charge ; correction dans `templates/salle/salle.js` | vu |

Une seule manquée vient du code du lot : L1002. Son rouge naît dans le rejeu de la porte elle-même, pas dans un test lié au fichier changé :
une règle `bounds` de `scripts/rouges-porte.mjs` vers un test de Chromium ne se justifie pas, la porte de livraison le voit. Les dix autres
ne viennent pas du travail du lot (Chromium, git, charge, date du jour, nom de branche) : la porte rapide ne les voit que si le lot touche le
fichier en cause, et c'est la porte de livraison qui les trouve. Rattrapé par `bounds` : `templates/salle/**` nomme maintenant les 26 tests `test/salle-*`, qui chargent ou
servent ces pages sans les importer (L1119 et L1245 en borne large).

#### Big-Blue : 26 portes rouges, 25 runs (rejoué à la relecture le 30-12, sur Big-Blue)

Les états des runs lancés depuis un worktree s'appellent `.bb-cadence-*.json` : le script les lit (18 des 26 portes).

| Résultat | Borne étroite | Borne large | Lesquelles (borne étroite) |
|---|---|---|---|
| Rouge au build ou au cliquet, joués par la porte rapide comme avant | 9 | 9 | L1044, L1049, L1062, L1073 (4e), L1084, L1112, L1212, L1235, L1275 |
| Vu par la sélection | 5 | 11 | L1044, L1064, L1073 (2e), L1076 (run 173839), L1149 (run 115033) |
| Vu par la seule règle `**` de `bounds` | 5 | 5 | L922, L1076 (run 213323), L1086, L1127, L1266 |
| **Manqué** | 6 | 0 | voir ci-dessous |
| Sans test nommé dans le rouge gardé | 1 | 1 | L1149 (run 193419) |

| Lot | Test rouge non joué (borne étroite) | Cause, lue dans le rouge et le message de la correction |
|---|---|---|
| L1061, L1126/t2 | `v2/test/ecran-l993` | un paquet Playwright sans navigateur dans le cache npx ; correction dans le test |
| L1088 | `test/porte-mod` | délai de 120 s dépassé sous charge |
| L1090 | `test/salle-maquette-l1126` | Chrome des tests de la salle ; correction dans le test et `test/salle-navigateur.ts` |
| L1125, L1250 | `test/salle-rayures-l1210` | défaut antérieur de `templates/salle/salle.js`, révélé sous charge |

Aucune des six ne vient du code du lot ; toutes sont vues en borne large.

#### mini-blue : 26 portes rouges, 20 runs (première passe, sélection refaite avant la revue)

Ce tableau vient des états de mini-blue, pas de Big-Blue, et n'a pas pu être rejoué depuis dark-blue. Trois portes y sont rejouées sur une
version voisine du commit jugé : L1003 (run 153506) sur `b8e6da8ff`, L1089 (1re porte) et L1262 sur leur version rebasée. La revue en a
reclassé trois : L1203 est vu (`sous-taches-preuve-l1083`, un de ses deux rouges, est sélectionné) ; L1090 est manqué (son rouge n'était
joué que par la relance de `package.json`, qui n'a pas lieu dans un run) ; L895 est vu par la règle `**`, où `demarrage-lead` est entré.

| Résultat | Portes | Lesquelles |
|---|---|---|
| Rouge au build ou au cliquet, joués par la porte rapide comme avant | 4 | L980 (deux), L991, L1241 |
| Vu par la sélection | 8 | L960, L1003 (153506), L1089 (1re, 3e), L1094, L1096, L1203, L1214 |
| Vu : suite entière d'office (fichier de `full` ou `cadence.yaml`) | 6 | L1003 (164022), L1008 (2e), L1089 (2e, 4e), L1164 (2e), L1265 |
| Vu par la seule règle `**` de `bounds` | 5 | L895 (`demarrage-lead`), L933 (anti-rechute), L1085 (budget), L1262 (deux, budget) |
| **Manqué** | 3 | L1008 (1re), L1090, L1164 (1re) |

| Lot | Test rouge non joué | Cause |
|---|---|---|
| L1008 (1re) | `v2/test/ecran-l993` | Chromium, délai de 60 s dépassé |
| L1090 | `test/salle-maquette-l1126` | le Chrome des tests de la salle (corrigé par `NODEVICE_SELECT=1`), sans lien avec le lot |
| L1164 (1re) | `v2/test/ecran-juge-l1086-revue`, `-revue2` | Chromium, délai de 120 s dépassé |

Aucune des trois n'est un défaut du code du lot. Dans quatre portes vues, un second rouge n'aurait pas été joué : `ecran-juge-l1086-revue`
(L1096) et `sous-taches-preuve-l1083` (L1262, délai de 30 s, vert à la porte suivante sur le même contenu), sensibles à la charge,
`v2/test/perimetre-l1090` (L1203, `trap` posé trop tard dans le test) et `test/tenue-git-l1062` (L1089, 3e), dont la cause n'a pas été
retrouvée dans les journaux. Limite : un test qui lance la CLI en sous-processus n'a pas de lien d'import ; la suite de livraison le rattrape.

### Temps avant et après

« Avant » : durée de la porte complète dans l'état du run (`portes[].duree_s`). « Après » : l'étape des tests de la porte rapide (sélection, règle `**` comprise, puis
`vitest related`), jouée le 30-12 sur mini-blue dans un clone au commit intégré, `CADENCE_TEST_WORKERS=10`, deux à la fois, machine partagée avec d'autres runs.
« Avant » compte aussi le build, et ses travailleurs et sa charge étaient autres : ce sont des ordres de grandeur. Les lots qui touchent
`package.json` ont été mesurés sans la relance de vitest, comme elle se passe dans un run.

| Lot | Fichiers de test joués | Avant | Après | Charge (1 min, début → fin) |
|---|---|---|---|---|
| L1119 | 45 | 750 s | 42 s | 19 → 20 |
| L1232 | 59 | 752 s | 48 s | 19 → 18 |
| L1189 | 58 | 923 s | 55 s | 20 → 16 |
| L1205 | 48 | 978 s | 55 s | 18 → 16 |
| L1183 | 110 | 588 s | 182 s | 16 → 2 |
| L1130 | 362 | 1182 s | 789 s | 54 → 32 |

| Lot (touche `package.json`) | Fichiers de test joués | Avant | Après | Charge |
|---|---|---|---|---|
| L1246 | 418 | 1301 s | 747 s | 32 → 25 |
| L1252 | 430 | 915 s | 1206 s | 54 → 19 |
| L1127 | 584 | 681 s | 1277 s | 25 → 19 |
| L1275 | 570 | 1474 s | 1278 s | 19 → 24 |

L1231, mesuré à la première passe parmi les lots qui touchent `package.json` alors qu'il n'y touche pas (707 fichiers de test, 889 s), est retiré
de ces tableaux : sa sélection recomptée est de 514 fichiers de test sur 845, et elle n'a pas été remesurée. Les nombres de fichiers des
autres lignes sont ceux de la première passe ; recomptés sur dark-blue, ils s'en écartent de 3 à 9 fichiers.

**Ces « Après » datent d'avant la revue**, quand la règle `**` nommait 44 tests (11 s seuls). Elle en nommait 56 après la revue, qui prenaient
2 min 15 seuls (voir plus bas ; 61 depuis L1393) : chaque porte rapide en reçoit jusqu'à 2 min de plus, non remesurées lot par lot. Un lot périphérique passerait d'environ
50 s à moins de 3 min.

Plusieurs de ces mesures ont eu des tests rouges (délais dépassés sous charge, cliquet dans un clone) ; seul `tests-temps-reel` (délai) a été lu en détail.

La part du temps de test cumulé compare sans la charge. Sur les 60 derniers commits de lot intégrés (durées par fichier de la suite entière
du 30-12, liste de 44 tests, non recalculé avec 56) : la suite entière est jouée pour 2 lots sur 60 (`cadence.yaml` touché) ; la part médiane
des 58 autres est de 49,5 %, la moyenne sur les 60 de 51 %. Hors d'un dossier pointé, où `package.json` relance tout (20 lots de plus), ces
chiffres seraient 22 lots sur 60, 59 % et 61 %.

Lecture, avec les deux minutes de la règle `**` : le temps est divisé par 4 à 5 pour un lot périphérique (45 à 59 fichiers), par 2 pour L1183
(110 fichiers), et il n'y a pas de gain mesurable au-delà de 360 fichiers de test, sous ces charges. Une médiane de 2 min n'est pas atteinte :
la moitié des lots touche un module importé par presque tout. Le reste du gain vient de la session, qui ne joue plus la suite entière avant
la porte (1,4 fois en moyenne du 08 au 30-12). Une suite, laissée au lead : réduire l'éventail d'imports des modules centraux.

### Tests toujours joués

La règle `paths: ['**']` de `bounds` (`cadence.yaml`) nomme les tests qui relisent tout le dépôt ou y lancent un outil : structure et budgets,
imports, workflows, paquet publié, pages, configuration, cliquet de qualité, commandes documentées, évaluations. C'est une liste fermée : un test neuf
de ce genre s'y ajoute. Deux tests qui relisent chaque fichier d'un dossier ont leur propre règle, jouée quand ce dossier change :
`v2/test/agents-lecture-l1125.test.ts` et `v2/test/perimetre-l1090.test.ts` (`v2/src/run/**`). Preuve : `test/porte-rapide-active-l1293.test.ts` joue un lot factice qui dépasse le budget d'un module sans toucher
`v2/test/budget.test.ts` (la porte rapide est rouge avec la règle, verte sans), et vérifie pour treize fichiers pris dans la revue du lot et
dans une porte rouge passée que le test qui les relit est sélectionné.

**Durée le 30-12 (56 tests) : 2 min 15, au-delà des 60 s visées.** La liste jouée seule (`npx vitest run <la liste>`), trois tirages avant la revue et trois
après, le 30-12 sur dark-blue (12 cœurs, node v22.23.5), sans charge fabriquée :

| Liste | Fichiers, tests | Tirages (charge 1 min, début → fin) |
|---|---|---|
| Avant la revue | 44 fichiers, 565 tests et 11 sautés | 12,1 s (2,1 → 2,4), 10,6 s (6,6 → 6,0), 11,1 s (8,9 → 8,2) |
| Après la revue | 56 fichiers, 750 tests et 11 sautés | 129,8 s (2,4 → 6,6), 137,8 s (6,0 → 8,9), 138,0 s (8,2 → 9,7) |

Les douze tests ajoutés à la revue, chacun joué seul (charge 2,6 → 5,8). La revue a montré pour chacun un fichier dont le changement ne le
sélectionnait pas ; les sortir de la liste ramènerait la durée sous la minute au prix de ces rouges, vus alors à la seule porte de livraison :

| Test | Ce qu'il relit | Seul |
|---|---|---|
| `golden-master-l1032` | les commandes citées par `README.md` et `docs/*.md` | 47 s |
| `golden-master-version-montee-l1106` | les numéros de version dans `agents/`, `skills/`, `templates/` | 34 s |
| `mise-en-service` | `scripts/mise-en-service.mjs`, qui compile `src/` et `v2/` (projet `lourds`, un fichier à la fois) | 34 s |
| `probe-L485-bords` | le cliquet de qualité sur tout le dépôt | 25 s |
| `probe-L539-bords` | les versions alignées et le cliquet contre `origin/main` (projet `lourds`) | 20 s |
| `retrait-vagues-l851` | les déclarations de vague restées dans `src/` | 13 s |
| `release-ci-l698` | les étapes du workflow de publication, rejouées dans un clone | 6 s |
| `build-dist` | une copie du paquet où les scripts npm sont lancés | 6 s |
| `qualite-l483`, `qualite-l484` | les `export` jamais importés de `src/` et de `test/` | 4 s chacun |
| `eval-lot-l755` | les cas de `evals/` et leur déclaration | 3 s |
| `demarrage-lead` | les blocs de code de la page de démarrage du lead | 1 s |

#### Les cinq tests ajoutés par L1393 (01-01)

La CI de main était rouge le 01-01 (run GitHub 53157020189) : `test/fichiers-joues-l1003.test.ts` énumère les fichiers de tests, et L1389 en avait
ajouté un qu'il refuse. La porte du lot était verte : ce test manquait à la règle `**`. Quatre autres tests qui énumèrent `test/`, `v2/test/` ou
`src/` y manquaient aussi. `test/porte-rapide-active-l1293.test.ts` les cherche maintenant (par `test/enumerations-depot.ts`, qui lit les appels à
`readdir`, `opendir` et `glob`) et rougit quand l'un d'eux n'est pas dans la règle. Il ne voit pas un dossier listé par `git ls-files`, `find` ou
`import.meta.glob`, ni un chemin qu'il ne sait pas calculer (reçu de `src/` ou `scripts/`, pile de dossiers à parcourir, objet calculé). Le 01-01,
il trouve 28 tests, tous dans la règle ; les appels hors de la règle dont le chemin lui est inconnu, relus dans la liste, lisent des dossiers
temporaires ou ceux du `PATH`.

Chacun joué seul (`npx vitest run <fichier>`, temps de la commande), trois tirages le 01-01 sur Mini-blue (20 cœurs, node v22.23.5), sans charge
fabriquée :

| Test | Ce qu'il énumère | Tirages (charge 1 min, début → fin) |
|---|---|---|
| `salle-l1126` | `src/` | 18,1 s (2,09 → 1,83), 18,7 s (1,83 → 1,77), 18,2 s (1,77 → 1,45) |
| `porte-rapide-active-l1293` | `test/`, `v2/test/`, par son aide | 17,8 s (6,62 → 6,10), 17,3 s (6,10 → 5,15), 17,9 s (5,15 → 4,74) |
| `arguments-raf` | `src/` | 16,5 s (1,09 → 1,33), 15,5 s (1,33 → 1,40), 16,3 s (1,40 → 1,62) |
| `fichiers-joues-l1003` | `test/`, `v2/test/` | 12,3 s (1,62 → 1,47), 12,6 s (1,47 → 1,55), 11,8 s (1,55 → 1,70) |
| `inquisition-doc-l1363` | `src/` | 6,8 s (1,70 → 1,91), 6,1 s (1,91 → 1,92), 7,0 s (1,92 → 2,09) |

`fichiers-joues-l1003` était rouge à ces trois tirages (1 test sur 10, avant la correction de `test/copies-tenues.test.ts`). Avant la garde de L1393,
`porte-rapide-active-l1293` prenait 12,5 s, 10,9 s et 12,6 s. `v2/test/perimetre-l1090.test.ts`, ajouté à la seule règle `v2/src/run/**`, prend
9,7 s, 10,3 s et 8,9 s (charge 2,26 → 2,53). La liste entière de 61 tests n'a pas été remesurée : bout à bout, les cinq prennent environ 71 s ;
joués en parallèle avec les autres, ils doivent en ajouter moins.
