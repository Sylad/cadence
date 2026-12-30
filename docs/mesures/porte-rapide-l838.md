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
de `full`, `cadence.yaml`) joue la suite complète, comme avant.

## Limites

- Non mesuré : un run complet avec corrections, où le gain se multiplie par le nombre de portes rejouées. Le champ `portes[]` le
  donnera sur les prochains runs de cadence.
- Un test qui lit un fichier sans l'importer n'est trouvé que s'il cite son nom (lecteurs par nom) ou s'il est déclaré dans `bounds`.
  Ce qu'il manque est rattrapé par la suite complète de la porte de livraison.

## Activation sur cadence (L1293, 30-12)

### Preuve sur le passé : les portes rouges

Pour chaque porte rouge des états de run (`.cadence-run/`, du 08 au 30-12), la sélection de `choisir` est refaite sur les fichiers du lot,
puis on regarde si le fichier de test rouge en fait partie. 26 portes rouges, 20 runs, **0 non rejouable**. Trois
sont rejouées sur une version voisine du commit jugé : L1003 (run 153506) sur `b8e6da8ff`, L1089 (1re porte) et L1262 sur leur version rebasée.
La sélection est calculée au plus étroit, comme si vitest n'élargissait rien (voir `package.json`, plus bas).

| Résultat | Portes | Lesquelles |
|---|---|---|
| Rouge au build ou au cliquet, joués par la porte rapide comme avant | 4 | L980 (deux), L991, L1241 |
| Vu par la sélection | 8 | L960, L1003 (153506), L1089 (1re, 3e), L1090, L1094, L1096, L1214 |
| Vu : suite entière d'office (fichier de `full` ou `cadence.yaml`) | 6 | L1003 (164022), L1008 (2e), L1089 (2e, 4e), L1164 (2e), L1265 |
| Vu par la seule règle `**` de `bounds` | 4 | L933 (anti-rechute), L1085 (budget), L1262 (deux, budget) |
| **Manqué** | 4 | L895, L1008 (1re), L1164 (1re), L1203 |

Une porte est « vue » dès qu'un de ses tests rouges est joué : elle est alors rouge et la session corrige. Les quatre manquées :

| Lot | Test rouge non joué | Cause |
|---|---|---|
| L895 | `test/demarrage-lead` R7 | délai de 31 s dépassé sous charge (environ 7 s au repos), sans lien avec le lot |
| L1008 (1re) | `v2/test/ecran-l993` | Chromium, délai de 60 s dépassé |
| L1164 (1re) | `v2/test/ecran-juge-l1086-revue`, `-revue2` | Chromium, délai de 120 s dépassé |
| L1203 | `v2/test/perimetre-l1090` | test mal écrit (`trap` posé trop tard) ; l'autre rouge, `sous-taches-preuve-l1083`, est joué ; porte comptée manquée par prudence |

Aucune des quatre n'est un défaut du code du lot : `bounds` n'y gagnerait rien, aucune règle n'est ajoutée pour elles.
Dans trois portes vues, un second rouge n'aurait pas été joué : `ecran-juge-l1086-revue` (L1096) et `sous-taches-preuve-l1083` (L1262, délai de 30 s,
vert à la porte suivante sur le même contenu), sensibles à la charge, et `test/tenue-git-l1062` (L1089, 3e), dont la cause n'a pas été retrouvée dans
les journaux. Limite : un test qui lance la CLI en sous-processus n'a pas de lien d'import ; la suite de livraison le rattrape.

### Temps avant et après

« Avant » : durée de la porte complète dans l'état du run (`portes[].duree_s`). « Après » : l'étape des tests de la porte rapide (sélection, règle `**` comprise, puis
`vitest related`), jouée le 30-12 dans un clone au commit intégré, `CADENCE_TEST_WORKERS=10`, deux à la fois, machine partagée avec d'autres runs.
« Avant » compte aussi le build, et ses travailleurs et sa charge étaient autres : ce sont des ordres de grandeur.

| Lot | Fichiers de test joués | Avant | Après | Charge (1 min, début → fin) |
|---|---|---|---|---|
| L1119 | 45 | 750 s | 42 s | 19 → 20 |
| L1232 | 59 | 752 s | 48 s | 19 → 18 |
| L1189 | 58 | 923 s | 55 s | 20 → 16 |
| L1205 | 48 | 978 s | 55 s | 18 → 16 |
| L1183 | 110 | 588 s | 182 s | 16 → 2 |
| L1130 | 362 | 1182 s | 789 s | 54 → 32 |

**`package.json` touché : toute la suite, pour l'instant.** vitest rejoue tout quand `related` reçoit `package.json` (`forceRerunTriggers`, réglage par
défaut, sans option de ligne de commande), et 20 lots sur 58 le touchent, souvent pour publier une page. Ce que donnerait le réglage sans `package.json` :

| Lot (touche `package.json`) | Fichiers de test joués | Avant | Après, avec ce réglage | Charge |
|---|---|---|---|---|
| L1246 | 418 | 1301 s | 747 s | 32 → 25 |
| L1231 | 707 | 770 s | 889 s | 24 → 22 |
| L1252 | 430 | 915 s | 1206 s | 54 → 19 |
| L1127 | 584 | 681 s | 1277 s | 25 → 19 |
| L1275 | 570 | 1474 s | 1278 s | 19 → 24 |

Plusieurs de ces mesures ont eu des tests rouges (délais dépassés sous charge, cliquet dans un clone) ; seul `tests-temps-reel` (délai) a été lu en détail.

La part du temps de test cumulé compare sans la charge. Sur les 60 derniers commits de lot intégrés (durées par fichier de la suite entière du 30-12) :

| | Réglage actuel | Si `package.json` ne relançait pas tout |
|---|---|---|
| Suite entière jouée | 22 lots sur 60 | 2 lots sur 60 (`cadence.yaml` touché) |
| Part médiane des 58 lots en sélection ciblée | 59 % | 49,5 % |
| Part moyenne sur les 60 | 61 % | 51 % |

Lecture : le temps est divisé par 16 à 18 pour un lot périphérique (45 à 59 fichiers), par 3 pour L1183 (110 fichiers), par 1,5 pour un module central (L1130). Il n'y a aucun gain de porte quand `package.json`
est touché. Une médiane de 2 min n'est pas atteinte : la moitié des lots touche un module importé par presque tout. Le reste du gain vient de la
session, qui ne joue plus la suite entière avant la porte (1,4 fois en moyenne du 08 au 30-12). Deux suites, laissées au lead : régler
`forceRerunTriggers` dans un lot de configuration, et réduire l'éventail d'imports des modules centraux.

### Tests toujours joués

La règle `paths: ['**']` de `bounds` (`cadence.yaml`) nomme les tests qui relisent tout le dépôt : structure et budgets, imports, workflows, paquet publié,
pages, configuration. **44 fichiers, 624 tests : 16 s** joués seuls (charge 8 à 23), sous les 60 s visées. Le plus long, `tests-temps-reel`,
prend 10 s, et plus de 37 s sous une charge de 25 à 45. Preuve : `test/porte-rapide-active-l1293.test.ts` joue un lot factice qui dépasse le
budget d'un module sans toucher `v2/test/budget.test.ts` ; la porte rapide est rouge avec la règle, verte sans.

Les tests lents de qualité et de code mort (`qualite-l483`, `qualite-l484`, `retrait-vagues-l851`, `probe-L485-bords`, `probe-L539-bords`) n'y sont pas :
`porte.build` joue déjà `scripts/qualite.mjs` à chaque porte, rapide ou complète.

Trois autres tests relisent un dossier entier et n'y sont pas non plus, faute de tenir dans la minute. Leur rouge peut n'apparaître qu'à la porte de livraison :

| Test | Ce qu'il relit | Temps cumulé dans la suite entière |
|---|---|---|
| `golden-master-l1032` | les commandes citées par `README.md` et `docs/*.md` | 289 s |
| `golden-master-version-montee-l1106` | les numéros de version dans `agents/`, `skills/`, `templates/` | 119 s |
| `eval-lot-l755` | les cas de `evals/` et leur déclaration | 25 s |
