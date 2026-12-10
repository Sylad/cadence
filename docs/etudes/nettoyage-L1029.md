# Nettoyage et organisation des sources — inventaire mesuré et plan (L1029, D-54)

Étude en lecture seule, au sha `6785c102` (3.0.0 + travaux en cours), le 03-12-2026. Aucun code, gabarit, agent ni
test n'a changé. Ce document et ses scripts de mesure ([nettoyage-L1029/](nettoyage-L1029/)) sont le seul livrable.

**Demande (D-54, 02-12, mot pour mot).** « j'aimerais que l'on prévoit aussi une tache de nettoyage, formatage,
organisation du code, pour avoir une appli avec des sources propres, organisées, sans traces des échec précédents ».
Précision du même jour : « je parlais pour cadence bien sur ». Lecture du lead : le code ne garde que ce qui sert. Les
échecs restent racontés dans `docs/etudes`, plus dans les sources. Retirer une commande documentée casse le compte
pro : c'est une version majeure annoncée.

## Verdict

- **`src/` n'est pas un reste mort de la V1.** `bin/cadence.js` envoie toutes les commandes à `dist/cli.js`
  (`src/cli.ts`), sauf `run` qui va à `v2/dist/cli.js`. Sur 188 fichiers de `src/`, **187 sont atteints** depuis
  `bin/`. Un seul, `src/doc-readers.ts` (124 lignes), n'est importé que par des tests. `v2/src` n'importe **aucun**
  fichier de `src/` : les deux moitiés partagent 25 imports vers `scripts/*.mjs`.
- **Le code mort est rare.** knip : 0 constat. jscpd : 0 bloc dupliqué au seuil de la porte, y compris sur `v2/src`.
  Il reste 23 exports cités par les seuls tests, 3 exports cités par personne, 24 clés ESLint de variable, d'import
  ou d'affectation inutiles, et 4 scripts de banc jetables.
- **Les « traces des échecs » sont surtout dans les commentaires et les noms.** Le code compte 1 692 lignes de
  commentaire qui citent un lot : 977 dans `src/`, 526 dans `v2/src` et 189 dans `scripts/`. Il reste 299 lignes
  qui parlent de vagues ou d'`orchestrate`, 52 fichiers de test nommés `orchestrate-*` (5 189 lignes) et
  269 tests nommés par un numéro de lot (`-lNNN`) au lieu de leur sujet.
- **L'organisation est le vrai chantier.** `src/` met 133 fichiers à plat (21 `plan-*`, 8 `deliver-*`, 6 `perf-*`…).
  `cadence run` tire tout le banc (`v2/src/bench`, `v2/src/sequence` : 25 fichiers, 3 653 lignes) par deux fichiers
  seulement (`bench/bras.ts`, `bench/environnement.ts`, 273 lignes).
- **Le formatage est déjà uniforme**, sauf la longueur des lignes. On compte 0 CRLF, 0 tabulation, 0 guillemet double
  dans les imports et 0 fichier sans saut final. Il y a 1 348 lignes de plus de 160 colonnes dans `src/`, dont 545
  lignes de commentaire seul.
- **121 fichiers sont hors bornes** dans `qualite-baseline.json` (76 de `src/`). Les sous-lots ne visent pas ces
  bornes : ils ne doivent pas les faire monter, et ils figent ce qui baisse.
- **Le plan compte 8 sous-lots sans changement observable** (a à h). Le premier enregistre un golden master des
  commandes documentées sur `main`. Chaque sous-lot suivant le rejoue. La sonde de faisabilité joue 44 commandes deux
  fois : les sorties sont identiques, en 6,5 s.
- **Aucun sous-lot ne retire de commande documentée.** La [section 4](#4-commandes-documentées-quun-sous-lot-retirerait)
  liste ce qu'une 4.0.0 pourrait retirer. **Sylvain décide** ; ce sera annoncé au compte pro.

## 1. Méthode et limites

Toutes les mesures se rejouent depuis la racine du dépôt. Les scripts sont dans [nettoyage-L1029/](nettoyage-L1029/) :

| Script | Ce qu'il mesure |
|---|---|
| `graphe.mjs` | graphe des imports statiques et dynamiques à chaîne littérale entre fichiers suivis par git ; `dist/` lu comme `src/`, `v2/dist/` comme `v2/src/` |
| `v1.mjs` | pour `src/`, `v2/src/`, `scripts/` : fichiers atteints depuis `bin/cadence.js`, `bin/raf.js`, `v2/bin/cadence2.js`, ceux que seuls les tests atteignent, les autres (`DETAIL=1` les nomme) |
| `v2run.mjs` | la part de `v2/src` que `cadence run` (`v2/src/run/cli.ts`) atteint |
| `exports.mjs` | exports de `src/`, `v2/src/`, `scripts/` dont le nom (mot entier) n'apparaît que dans les tests, ou nulle part |
| `commandes.sh` | mentions de chaque commande : commits, appelants du paquet, `v2/src`, pages de référence, plan |
| `golden-sonde.sh` | sonde du golden master : 44 commandes jouées dans un dépôt-fixture figé |

**Limite 1 : les commandes réellement appelées.** Le dépôt ne garde aucun journal d'usage. `.cadence/` ne suit que
le plan, l'archive, la carte et les demandes. Les sessions des comptes perso et pro sont hors du dépôt, et cette étude
n'avait pas le droit de lire hors du dépôt. La [section 2.3](#23-commandes-appelées) donne donc des **mentions**
(commits, skills, hooks, code). Le sous-lot **a** ajoute le relevé des journaux, fait par le lead sur sa machine,
avant toute décision de retrait.

**Limite 2 : knip en mode production n'est pas configuré.** Aucune entrée de `knip.json` ne porte le suffixe `!`.
Ainsi `npx knip --production` ne voit pas `src/doc-readers.ts`, que seuls des tests importent. Le graphe de `v1.mjs`
comble ce manque.

## 2. Inventaire

### 2.1 Taille

| Dossier | Fichiers de code | Lignes | Commande |
|---|---|---|---|
| `src/` | 188 (133 à la racine) | 28 249 | `node docs/etudes/nettoyage-L1029/v1.mjs` |
| `v2/src/` | 48 | 6 148 | idem |
| `scripts/` | 44 `.mjs` (+ 43 `.d.mts`, 2 `.sh`) | 8 528 | idem |
| `test/` | 533 fichiers de code (562 suivis), 77 324 lignes | | `git ls-files test` |
| `v2/test/` | 102 fichiers de code, 15 122 lignes | | `git ls-files v2/test` |
| `docs/` | 294 fichiers | | `git ls-files docs \| wc -l` |

Le dépôt suit 1 504 fichiers (`git ls-files | wc -l`) et compte 6 500 commits depuis le 28-09-2026.

### 2.2 Code mort

| Constat | Chiffre | Commande |
|---|---|---|
| knip (config de la porte) | 0 fichier, 0 export, 0 dépendance | `npx knip --reporter json` (5,0 s) |
| knip production | 1 : `yaml` « inutilisé » dans `package.json` (faux : `v2` l'importe par son propre paquet) | `npx knip --production --include-entry-exports` |
| `knip.json` périmé | l'entrée `src/orchestrate/*.ts` ne désigne plus rien (dossier supprimé par L855) | `git ls-files 'src/orchestrate*'` (vide) |
| fichier de `src/` atteint par les seuls tests | 1 : `src/doc-readers.ts` (124 l.), lu par 4 tests L658/L672 | `DETAIL=1 node docs/etudes/nettoyage-L1029/v1.mjs` |
| scripts que `bin/` n'atteint pas | 12. Onze sont des outils lancés à la main ou par `cadence.yaml`, la CI ou une doc (`qualite-fusion`, `mise-en-service`, `check-links`, `temps-d-un-lot`…), la douzième est `fumee/cadence2-aide.mjs` (`release.smoke`). Tous vivants. | idem, puis `git grep -l <nom>` |
| exports cités par les seuls tests | 23 : `src/` 18, `v2/src` 2, `scripts/` 3. Exemples : `cost.ts:waveEuros`, `plan-commit.ts:commitMsgRefusal`, `bounds.ts:boundsText` | `DETAIL=1 node docs/etudes/nettoyage-L1029/exports.mjs` |
| exports cités par personne | 3 : `commandes-du-brief.mjs:leverPourSpec`, `:cadenceHorsSpecCheck`, `lecture-cat.mjs:suiviCats` | idem |
| clés ESLint « inutile » de la ligne de base | 24 occurrences : `no-unused-vars` 13 (10 fichiers) + `sonarjs/no-unused-vars` 6 + `sonarjs/unused-import` 4 + `no-dead-store` 1 | `grep -E 'unused\|dead-store' qualite-baseline.json` |
| gains non figés | 13 mesures sous la ligne de base | `node scripts/qualite.mjs --contre main` |

Ces constats sont des candidats. Un export « cité par les seuls tests » peut être une fonction gardée pour un test
de règle. Le sous-lot **c** tranche chaque cas.

### 2.3 Commandes appelées

Mentions par commande (`bash docs/etudes/nettoyage-L1029/commandes.sh`). « appelants » compte les skills, agents,
hooks, gabarits, le mod et la CI, c'est-à-dire ce qui appelle la commande chez le compte pro sans qu'il la tape.

| Commande | commits | appelants | v2/src | docs | plan |
|---|---|---|---|---|---|
| run | 195 | 81 | 93 | 267 | 126 |
| done / deliver / lead / ux / session | 59 / 29 / 26 / 15 / 4 | 27 / 35 / 60 / 25 / 22 | 1 / 1 / 1 / 0 / 2 | 87 / 63 / 65 / 36 / 45 | 28 / 18 / 11 / 3 / 3 |
| check / spec / add / start / review | 60 / 43 / 31 / 25 / 25 | 3 / 6 / 9 / 8 / 13 | 0 / 2 / 3 / 11 / 4 | 78 / 57 / 78 / 31 / 47 | 3 / 4 / 20 / 11 / 15 |
| perf / release / migrate / ref / show / now | 34 / 34 / 31 / 23 / 20 / 16 | 15 / 3 / 0 / 14 / 10 / 2 | 0 / 7 / 0 / 6 / 6 / 0 | 37 / 35 / 20 / 72 / 24 / 25 | 21 / 18 / 3 / 2 / 3 / 4 |
| move / ignore / commits / hook / suivant / verify | 12 / 11 / 12 / 15 / 14 / 13 | 27 / 0 / 3 / 2 / 1 / 9 | 0 / 20 / 3 / 1 / 8 / 0 | 3 / 5 / 22 / 15 / 17 / 44 | 9 / 5 / 4 / 2 / 4 / 8 |
| **peu mentionnées** : did, title, uses, plan, import, public, apres, visible, export, quickwins, eval, skills, sondes, vitesse, claude-hook | 1 à 3 | 0, sauf `claude-hook` (4, `hooks/hooks.json`) et `sondes` (3) | 0 à 6 | 2 à 15 | 0 à 2 |

`cadence orchestrate` reste mentionné dans 2 lignes de `skills/lead/SKILL.md` (le récit du retrait) et dans
33 lignes de doc. La commande ne fait plus que répondre code 2 en nommant `cadence run` (`src/cli.ts:151`).

**Ce qui manque** : le relevé des appels réels dans les journaux des sessions Claude Code des deux comptes
(`~/.claude/projects/*/*.jsonl`, commandes Bash qui commencent par `cadence` ou `raf`). Il est à faire par le lead,
sur sa machine (sous-lot **a**). Sans lui, aucune commande « peu mentionnée » ne doit être retirée.

### 2.4 Ce qui reste de la V1 face à `v2/src`

| Constat | Chiffre | Commande |
|---|---|---|
| fichiers de `src/` atteints depuis `bin/` | 187 / 188 (28 125 l. sur 28 249) | `node docs/etudes/nettoyage-L1029/v1.mjs` |
| imports de `v2/src` vers `src/` | 0 | `grep -rnE "from '(\.\./)+src/" v2/src` |
| imports de `v2/src` vers `scripts/` | 25 (pont commun : porte, plafond, verdicts, rejeu) | `grep -rn "scripts/" v2/src \| grep import` |
| fichiers de `v2/src` que `cadence run` atteint | 47 / 47 hors `cli.ts`, dont tout le banc : 25 fichiers de `bench/` et `sequence/`, 3 653 l. | `node docs/etudes/nettoyage-L1029/v2run.mjs` |
| par où run tire le banc | `run/run.ts` → `bench/bras.ts` (`creerExecuteur`, `argsClaude`…) et `bench/environnement.ts` ; `run/cli.ts`, `run/aiguillage.ts` → types de `bench/bras.ts` | `git grep -n "from '../bench/" v2/src/run` |
| `v2/bin/cadence2.js` (banc, séquence) | hors de `files` de `package.json` : outil du dépôt, non publié | `package.json` |
| lignes qui parlent de vagues ou d'orchestrate | `src/` 201, `v2/src` 20, `scripts/` 78 ; `src/cli.ts` 20, `porte-config.ts` 11, `lead.ts` 11, `plan-commit.ts` 10 | `git grep -ciE 'orchestrat\|vague' -- src` |
| compatibilité encore lue | clé `orchestrate:` lue avec avertissement (`porte-config.ts`, `migrate-lecteurs-porte.ts`) ; plan hérité `docs/plan/raf.yaml` ; dossier partagé des sessions `~/.cadence/orchestrate/` (`slots/`, `holds/`, `waiters/`, `hud-context/`, `hud-quota.json`, [config.md](../config.md)) | `git grep -n "orchestrate" -- src/porte-config.ts src/migrate*.ts src/hud-context.ts` |
| tests nommés `orchestrate-*` | 52 fichiers, 5 189 lignes : ils testent du code vivant (`session-claude/snapshot.ts`…) sous l'ancien nom | `git ls-files test \| grep -i orchestr` |
| fiches `docs/specs/orchestrate-*` | 3 (historique de spécification) | `git ls-files docs/specs \| grep orchestr` |

La V1 au sens de « code qui ne sert plus » est déjà partie avec L850-L856 (`src/orchestrate/` supprimé, 11 404
lignes de déclarations, [retrait-vagues.md](retrait-vagues.md)). Ce qui reste, ce sont ses **traces** : des noms, des
commentaires, des alias de compatibilité et des tests au nom de la vague.

### 2.5 Doublons

| Constat | Chiffre | Commande |
|---|---|---|
| jscpd, seuil de la porte (8 l., 70 jetons), `src scripts bin` **et `v2/src`** | 0 bloc sur 281 sources, 42 691 lignes | `npx jscpd src scripts bin v2/src v2/bin --format typescript,javascript --min-lines 8 --min-tokens 70 --ignore '**/*.test.ts,**/*.d.mts' --reporters json --output <dossier>` |
| jscpd, seuil bas (5 l., 50 jetons) | 3 blocs, 20 lignes (`bin`↔`bin` 7, `scripts`↔`scripts` 6, `src`↔`src` 10) | même commande, `--min-lines 5 --min-tokens 50` |
| `.jscpd.json` | ne couvre pas `v2/src` (`"path": ["src", "scripts", "bin"]`) | `cat .jscpd.json` |
| exports homonymes `src`↔`v2/src`, `src`↔`scripts` | 2 et 3 (`identite`, `run`, `CAUSES`, `agreger`, `rendre`) : des noms génériques, pas des copies | `git grep -hoE "export (async )?(function\|const\|class) \w+"` par dossier, puis `comm -12` |

Il n'y a pas de doublon de code à retirer. Les doublons qu'on trouve sont **de notion** : `docs-ok`, `docs_ok` et
`docsOk` pour la même clé, `express`, `light` et `small` pour le seuil de `quickwins` ([stabilite.md](../stabilite.md)).
Ils touchent une surface documentée (section 4).

### 2.6 Fichiers hors bornes (`qualite-baseline.json`)

`node -e` sur `qualite-baseline.json` : 629 clés, **121 fichiers** (src 76, v2/src 21, scripts 16, plugins 7, test 1).

| Règle | Fichiers | Dépassements | Somme mesurée |
|---|---|---|---|
| `complexity` | 67 | 97 | 2 671 |
| `sonarjs/cognitive-complexity` | 64 | 98 | 3 190 |
| `sonarjs/super-linear-regex` | 42 | 73 | 73 |
| `max-params` | 16 | 21 | 141 |
| `max-lines-per-function` | 8 | 13 | 2 602 |
| `max-lines` | 5 | 5 | 3 246 (`src/perf.ts` 757, `src/plan.ts` 718, `src/deliver.ts` 469, `v2/src/run/run.ts` 430, `plugins/cadence-hud/hooks/register.tsx` 872) |

Complexité cumulée (cyclomatique + cognitive) par dossier : `src/` 1 687 + 2 174, `v2/src` 706 + 724, `scripts/`
36 + 61, `plugins/` 242 + 231. Fichiers les plus lourds : `src/spec.ts` 705, `register.tsx` 281,
`v2/src/bench/cli.ts` 218, `src/deliver.ts` 207, `v2/src/run/run.ts` 200, `src/plan.ts` 180.

Ramener ces fichiers sous les bornes, c'est réécrire des fonctions. Ce n'est pas du nettoyage sans changement
observable, et chacun de ces fichiers est un lot à lui seul. Ce plan s'interdit de les faire monter, fige ce qui baisse,
et laisse leur découpe à des lots dédiés, ouverts quand un lot de fonction y passe.

### 2.7 Formatage

Aucun formateur n'est configuré : ni Prettier, ni Biome, ni dprint, ni EditorConfig. Mesure par dossier (une boucle
`grep`/`awk` sur `git ls-files <dossier>`, fichiers `.ts .tsx .mjs .js .mts`) :

| Dossier | CRLF | tabulation en tête | espaces en fin | sans saut final | `from "…"` | lignes > 160 col. | > 200 col. |
|---|---|---|---|---|---|---|---|
| `src/` | 0 | 0 | 0 | 0 | 0 | 1 348 | 473 |
| `v2/src/` | 0 | 0 | 0 | 0 | 0 | 630 | 186 |
| `scripts/` | 0 | 0 | 0 | 0 | 0 | 388 | 111 |
| `test/` | 0 | 0 | 1 fichier | 0 | 0 | 2 006 | 594 |
| `v2/test/` | 0 | 0 | 0 | 0 | 0 | 1 019 | 193 |
| `plugins/` | 0 | 0 | 0 | 0 | 0 | 499 | 134 |

Dans `src/`, les lignes de plus de 160 colonnes se répartissent en 545 lignes de commentaire seul, 16 lignes de code
avec un commentaire en fin et 787 lignes de code, surtout des messages et l'aide. La plus longue fait 947 colonnes
(`src/cli.ts`, le texte de `HELP`). Le seul écart de format est donc la longueur. Reformater les 1 504 fichiers d'un
coup produirait un diff qui entre en conflit avec chaque lot en cours, pour un gain de lecture faible. Le sous-lot
**h** se limite à empêcher la longueur de croître et à replier les commentaires que les sous-lots touchent déjà.

### 2.8 Fichiers jetables suivis par git

| Fichier | Lignes | Dernier commit | Cité par | Verdict |
|---|---|---|---|---|
| `tmp/` | — | — | — | absent (`git ls-files \| grep tmp/` vide) |
| `v2/scripts/migrer-bancs-essai.sh` | 63 | 08-11 | un plan de `docs/superpowers` | migration ponctuelle des bancs de l'essai du 07-11 (chemin `~/projects/developpeur/tmp/essai`) : jetable |
| `v2/scripts/micro-banc.mjs` | 85 | 11-11 | personne | essai du 09-11 : jetable |
| `v2/scripts/banc-parallele.sh` + `banc-parallele-bilan.py` | 38 + 35 | 09-11 | l'un l'autre | « banc rapide » du 09-11, remplacé par `banc-mini-blue.sh` : jetable |
| `v2/scripts/banc-mini-blue*.{sh,ps1}`, `v2/systeme/*` | 505 | | tests L901, L941, L985, `scripts/suivi-lead.mjs` | vivant |
| `docs/perf/ventilation.py` | 471 | 24-10 | `test/ventilation-plan.test.ts` | vivant (testé) |
| `test/sondes-essais-r3-l778.ts` | | 18-11 | `test/sondes-interaction-l778.test.ts` | vivant (assistant de test) |
| `docs/superpowers/` | 16 fichiers, 296 Ko | | plans et conceptions d'octobre-novembre | récit d'un ancien procédé : à ranger dans `docs/etudes/` |

Commandes : `git ls-files | grep -iE '(^\|/)(tmp\|temp\|scratch\|old\|backup)(/\|$)\|\.(bak\|orig\|log\|tmp)$\|essai\|brouillon\|draft\|wip'`,
puis `git grep -l <nom>` et `git log -1 -- <fichier>` pour chaque candidat.

### 2.9 Organisation

| Constat | Chiffre | Commande |
|---|---|---|
| fichiers à la racine de `src/` | 133 ; groupes par préfixe : `plan-` 21, `deliver-` 8, `perf-` 6, `verify-` 4, `release-` 4, `push-` 3, `news-` 3, `migrate-` 3, `corrections-` 3 | `ls src/*.ts \| sed -E 's/-.*//' \| sort \| uniq -c` |
| tests nommés par lot (`-lNNN`) | 269 sur 593 | `git ls-files test \| grep -cE '\-l[0-9]+'` |
| aide par commande | 19 des 25 outils répondent à `--help` par l'aide générale (même empreinte md5 que `cadence --help`) ; 4 refusent `--help` (`analyse`, `sondes`, `vitesse`, `orchestrate`, code 2) | sonde `golden-sonde.sh`, `md5sum aide-*.o` |
| `v2/` paquet imbriqué | son propre `package.json` (privé), lockfile, `tsconfig.json`, `vitest.config.ts` | `ls v2` |

### 2.10 Durée de la porte (mesure « avant »)

Machine du lead, 20 cœurs, charge 0,55 au départ, le 03-12 à 09 h 04.

| Étape | Durée | Résultat |
|---|---|---|
| `npx tsc --noEmit` | 7,3 s | code 0 |
| `node scripts/qualite.mjs --contre main` | 19,3 s | « rien n'empire (625 mesures sous la ligne de base) », 13 mesures baissées |
| `npx vitest run` | 306,7 s (RSS max 938 Mo) | 593 fichiers, 8 085 passés, 1 échec attendu, 10 sautés |

## 3. Plan de sous-lots

### 3.1 Règles communes

- **Aucun changement observable.** Les sorties, codes de retour, fichiers écrits et clés lues restent identiques. Le
  golden master (sous-lot **a**) le prouve sur les commandes documentées, et la suite complète le prouve sur le reste.
- **Mesure avant/après** dans le message de commit et le fragment `changelog.d/` éventuel : fichiers et lignes
  (`v1.mjs`), complexité (clés `|total` de `qualite-baseline.json`), durée de la porte (les trois étapes de 2.10, à
  charge comparable), plus la mesure propre au sous-lot.
- **Preuve de non-régression** : `npx tsc --noEmit && node scripts/qualite.mjs --contre main` vert (un fichier
  déplacé passe par `--migrer`), `npx vitest run` vert, golden master rejoué sans écart.
- **Les échecs restent racontés.** Un commentaire qui raconte un échec part dans le document de `docs/etudes/` (ou de
  `docs/mesures/`) qui le raconte déjà. S'il n'en existe pas, on ajoute une ligne à
  [nettoyage-L1029.md](nettoyage-L1029.md#5-leçons-déplacées-du-code). Aucun fichier de `docs/etudes` n'est supprimé.
- **Un sous-lot par semaine de travail parallèle au plus** : a, b, c et d touchent peu de fichiers ; e et f touchent
  beaucoup de fichiers et se lancent quand aucun run n'est en cours sur `src/`.

### 3.2 Les sous-lots, dans l'ordre

**a. Golden master des commandes documentées, et relevé des appels réels (0,5 j).**
`test/golden/` + `scripts/golden-master.mjs --enregistrer | --rejouer`, construit sur la sonde `golden-sonde.sh`. On
le joue dans un dépôt-fixture neuf avec `HOME`, `TZ=UTC`, `LANG`, `RAF_TODAY` et les dates git figés, et on
normalise les chemins, SHA et durées. Il couvre :
(1) `--help` et l'erreur d'usage de chacune des 68 commandes et sous-commandes citées par README et `docs/*.md`
(`grep -ohE '\`(cadence|raf) [a-z-]+( [a-z-]+)?' README.md docs/*.md`) ;
(2) les commandes de lecture sur un plan-fixture : `show`, `list`, `check`, `now`, `gantt`, `export`, `events`,
`commits`, `quickwins`, `news list|check`, `spec check`, `ref check` ;
(3) les écritures (`add`, `start`, `done`, `drop`, `note`, `move`, `archive`, `ignore`, `docs-ok`, `estimate`,
`title`, `public`, `visible`, `screen`, `spec on|off`, `demande new`, `config set`, `migrate`) : sortie, plan écrit,
commits créés ;
(4) `--dry-run` quand il existe (`release`, `import`).
`run`, `deliver`, `verify --gate`, `vitesse`, `sondes`, `eval` et `ref corpus` exigent Claude, le réseau, un
navigateur ou une CI. Pour eux, le golden master couvre l'aide et les refus d'usage, et leurs tests actuels couvrent
le reste.
Le golden master est enregistré **sur `main`, avant tout autre sous-lot**, puis rejoué par un test de la suite.
Le lead fait en plus le relevé des appels réels dans les journaux des deux comptes, hors dépôt, et l'écrit dans
`docs/mesures/`.
*Avant/après* : 0 → N commandes couvertes ; durée du test (sonde : 44 commandes en 6,5 s).
*Preuve* : deux enregistrements successifs identiques (sonde : 44/44, `diff -rq` vide).

**b. Fichiers jetables et configuration périmée (0,25 j).**
Supprimer `v2/scripts/migrer-bancs-essai.sh`, `micro-banc.mjs`, `banc-parallele.sh` et `banc-parallele-bilan.py`
(221 lignes). Leur histoire est déjà dans `docs/v2/` et `docs/superpowers/`. Retirer de `knip.json` l'entrée
`src/orchestrate/*.ts`. Déclarer les entrées de production (suffixe `!`) pour que `knip --production` voie le code
que seuls les tests atteignent. Ajouter `v2/src` à `.jscpd.json` (0 bloc aujourd'hui : rien ne monte).
Déplacer `docs/superpowers/` vers `docs/etudes/superpowers/`, liens réécrits.
*Avant/après* : fichiers suivis −4 ; constats de `knip --production` 1 → la vraie liste (≥ 1 :
`doc-readers.ts`).
*Preuve* : golden master, suite, `node scripts/check-links.mjs`.

**c. Code mort réel (0,5 j).**
Déplacer `src/doc-readers.ts` vers `test/` (c'est un assistant de test). Traiter un par un les 23 exports cités par
les seuls tests : soit on garde la fonction en interne et on teste par l'appelant, soit on la retire avec son test
quand elle n'a pas d'appelant de production (`waveEuros`, par exemple). Retirer les 3 exports cités par personne et
les 24 occurrences ESLint de variable, d'import ou d'affectation inutiles. Figer les 13 gains (`npm run qualite:cliquet`).
*Avant/après* : exports « tests seuls » 23 → 0, « personne » 3 → 0, clés `unused|dead-store` 24 → 0, `src/` 188 → 187
fichiers.
*Preuve* : golden master, suite ; `exports.mjs` et `v1.mjs` rejoués.

**d. Traces des vagues dans les noms (0,5 j).**
Renommer les 52 tests `orchestrate-*` d'après leur sujet. `git mv` garde l'historique. On met à jour `bounds[].tests`
de `cadence.yaml` et les tests qui citent un nom de fichier de test. Renommer les identifiants internes qui disent
« vague » ou « orchestrate » sans être lus de l'extérieur (`waveEuros` s'il reste, champs internes). On ne touche
**pas** à la clé `orchestrate:`, au plan `docs/plan/raf.yaml`, au dossier `~/.cadence/orchestrate/` (partagé
par les sessions et le mod `cadence-hud`) ni au message de `cadence orchestrate` : tous les quatre sont observables (section 4).
*Avant/après* : `git ls-files test | grep -ci orchestr` 52 → 0 ; lignes `orchestrat|vague` de `src/` 201 → le seul
code de compatibilité (cible ≤ 40).
*Preuve* : golden master, suite ; `cadence.yaml` relu par `raf check` dans un clone.

**e. Commentaires : garder le pourquoi, retirer le récit (1 j, en deux passes `src/` puis `v2/src` + `scripts/`).**
Les 1 692 lignes de commentaire qui citent un lot racontent souvent ce qui a échoué avant la version actuelle. On
garde la règle et sa raison (« délai 30 s : un test lance des dépôts git »), sans la date ni le récit. Le récit part
dans l'étude ou la mesure qui le raconte déjà, citée par son lot. On ne touche à aucune ligne de code. Un diff qui
contient autre chose que des commentaires est refusé : `git diff -w` filtré sur les commentaires doit être vide.
*Avant/après* : commentaires citant un lot 977 / 526 / 189 → mesuré ; lignes de commentaire de plus de 160 colonnes
545 → 0 dans les fichiers touchés ; lignes de `src/` 28 249 → mesuré.
*Risque* : des tests lisent du texte source (garde des directives, citations de pages). Les jouer avant.
*Preuve* : `tsc` (le JS émis doit rester identique : comparer `dist/` avant/après, sans les commentaires), suite,
golden master.

**f. Organisation de `src/` en dossiers (1 j).**
Regrouper les 133 fichiers de la racine par domaine, en commençant par les préfixes déjà nets : `src/plan/` (21),
`src/deliver/` (8), `src/perf/` (6), `src/release/` (4), `src/verify/` (4), `src/news/`, `src/migrate/`,
`src/corrections/`, `src/push/`. `git mv` et imports réécrits, sans changer de contenu. La base de qualité est migrée
par `node scripts/qualite.mjs --migrer --contre main`. `files` de `package.json` publie `dist`, qui suit
automatiquement.
*Avant/après* : fichiers à la racine de `src/` 133 → ≤ 45 ; durée de `tsc` 7,3 s (attendue égale).
*Preuve* : golden master, suite, `npm pack` puis `cadence --help` installé (fumée `release.smoke`).

**g. `cadence run` sans le banc (0,5 j).**
Sortir de `v2/src/bench/` ce que `run` utilise vraiment, à savoir le lancement d'une session Claude (`bras.ts` :
`creerExecuteur`, `argsClaude`, `libererReglages`, `lire`, `OUTILS_INTERDITS` ; `environnement.ts` : `ajouterSession`,
`claudeVide`), et le mettre dans `v2/src/session/`. Le banc importe alors ce module, et non plus l'inverse.
*Avant/après* : fichiers de `v2/src` que `run/cli.ts` atteint 47 → ≈ 22 (`v2run.mjs`) ; complexité de `bench/cli.ts`
inchangée.
*Preuve* : golden master (aide et refus de `cadence run`), suite `v2/test`, une fumée `run-leger.sh`.

**h. Longueur des lignes sous cliquet (0,25 j).**
Ajouter à `eslint.config.mjs` une règle `max-len` de 160 colonnes qui ignore chaînes, gabarits, URL et
commentaires (ces derniers sont traités en **e**). L'existant entre dans la ligne de base (787 lignes de code dans
`src/`), et le cliquet empêche d'en ajouter. Aucun reformatage de masse, aucun formateur ajouté : le reste du format
est déjà uniforme (2.7).
*Avant/après* : clés `max-len` 0 → leur mesure, puis seulement à la baisse.
*Preuve* : `node scripts/qualite.mjs --contre main` (lot de config, `docs/qualite.md`), suite.

**Pas proposé.** On ne renomme pas les 269 tests `-lNNN` : le numéro renvoie au lot qui porte la règle, et
`bounds[].tests` les cite par nom. Le renommage coûte beaucoup pour un gain faible. On ne découpe pas non plus les
121 fichiers hors bornes : ce sont des réécritures (voir 2.6). On ne réécrit pas l'aide par commande : c'est un
changement visible, à faire dans un lot de fonction.

### 3.3 Commandes `raf add`

La session de cette étude n'avait pas le droit de lancer `raf`. Le lead ajoute les sous-lots tels quels :

```sh
raf add "L1029 — a. Golden master des commandes documentées (aide, refus, lectures, écritures sur un dépôt-fixture figé), enregistré sur main avant tout autre sous-lot ; relevé des appels réels dans les journaux des deux comptes (docs/etudes/nettoyage-L1029.md §3.2 a)" --estimate 0.5
raf add "L1029 — b. Fichiers jetables et config périmée : 4 scripts de banc d'essai, entrée src/orchestrate de knip.json, knip --production configuré, v2/src dans .jscpd.json, docs/superpowers rangé dans docs/etudes (§3.2 b)" --estimate 0.25
raf add "L1029 — c. Code mort réel : doc-readers.ts vers test/, 23 exports cités par les seuls tests, 3 par personne, 24 variables/imports inutiles, 13 gains figés (§3.2 c)" --estimate 0.5
raf add "L1029 — d. Traces des vagues dans les noms : 52 tests orchestrate-* renommés d'après leur sujet, identifiants internes « vague » ; compatibilité observable intacte (§3.2 d)" --estimate 0.5
raf add "L1029 — e. Commentaires : garder le pourquoi, le récit des échecs part dans docs/etudes ; diff de commentaires seulement, JS émis identique (§3.2 e)" --estimate 1
raf add "L1029 — f. src/ rangé par domaine (plan, deliver, perf, release, verify…) : 133 fichiers à la racine → ≤ 45, git mv et qualite --migrer (§3.2 f)" --estimate 1
raf add "L1029 — g. cadence run sans le banc : lancement de session sorti de v2/src/bench vers v2/src/session, run n'atteint plus le banc (§3.2 g)" --estimate 0.5
raf add "L1029 — h. Longueur des lignes de code sous cliquet (max-len 160 hors chaînes et commentaires), sans reformatage de masse (§3.2 h)" --estimate 0.25
```

## 4. Commandes documentées qu'un sous-lot retirerait

**Aucune dans les sous-lots a à h.** Les surfaces suivantes sont des traces des échecs passés. Les retirer est
observable, donc ce serait une **4.0.0 annoncée au compte pro**. **Décision de Sylvain**, après le relevé des appels
réels du sous-lot a :

| Surface | Où elle est documentée | Ce que le retrait change | Avis |
|---|---|---|---|
| `cadence orchestrate` (ne fait plus que répondre code 2 en nommant `cadence run`) | [stabilite.md](../stabilite.md), [raf.md](../raf.md), [overview.md](../overview.md), [quickstart.md](../quickstart.md), skill `lead` | « outil inconnu » au lieu du message de remplacement ; le code 2 reste | à retirer en 4.0.0 |
| la clé `orchestrate:` de `cadence.yaml`, lue avec avertissement | [stabilite.md](../stabilite.md), [config.md](../config.md), [quickstart.md](../quickstart.md) | un dépôt non migré perd sa porte ; `cadence migrate` doit être passé avant | à retirer en 4.0.0, après le relevé des dépôts du compte pro encore en `orchestrate:` |
| le plan hérité `docs/plan/raf.yaml` | [stabilite.md](../stabilite.md), [raf.md](../raf.md) | un dépôt non migré ne trouve plus son plan | même condition |
| `docs-ok` / `docs_ok` / `docsOk` ; `express` / `light` / `small` de `quickwins` | [stabilite.md](../stabilite.md) (expérimental) | un seul nom lu | mineure selon stabilite.md, mais à annoncer avec le reste |
| commandes peu mentionnées : `did`, `title`, `uses`, `plan`, `import`, `public`, `visible`, `export`, `quickwins` | [raf.md](../raf.md) | la commande disparaît | **ne pas retirer** sans relevé des appels réels ; `export` et `import` ont un contrat de schéma |
| le dossier `~/.cadence/orchestrate/` (créneaux, attentes, contexte et quota publiés par le mod `cadence-hud`) | [config.md](../config.md), [cadence-hud.md](../cadence-hud.md) | la CLI et le mod doivent changer ensemble ; `CADENCE_HOME` le remplace déjà | à renommer avec repli sur l'ancien dossier, dans une version du mod |

## 5. Leçons déplacées du code

Cette section est vide pour l'instant. Les sous-lots **d** et **e** y ajoutent une ligne par récit d'échec retiré
d'un commentaire, quand aucune étude ni mesure ne le raconte déjà. La ligne donne le lot, la leçon, et le fichier où
le commentaire vivait.

## 6. Fait par le sous-lot b (L1033)

Les retraits, chacun avec sa preuve d'inutilité. « Code » : `git grep -n <nom>` sur tout le dépôt (code, tests, CI,
hooks, `package.json`, `cadence.yaml`, skills, agents). Seuls l'historique et les récits le citent encore : plan,
archive, CHANGELOG publié, `docs/etudes/`. Le test `test/nettoyage-l1033.test.ts` empêche leur retour.

| Retiré | Lignes | Preuve dans le code | Ce qui le remplace ou le raconte |
|---|---|---|---|
| `v2/scripts/migrer-bancs-essai.sh` | 63 | cité seulement par le plan n° 2 du banc ([superpowers/plans/2026-11-07-cadence-2-banc.md](superpowers/plans/2026-11-07-cadence-2-banc.md)) ; migration unique et idempotente du 08-11, qui lit `~/projects/developpeur/tmp/essai` et `~/.essai-cache-0711` | les bancs vivent sous `~/bench-cadence/bancs` ([docs/v2/banc.md](../v2/banc.md)) |
| `v2/scripts/micro-banc.mjs` | 85 | cité par personne (le mot « micro-banc » ne reste que dans le plan et [docs/v2/2026-11-09-cadence-run.md](../v2/2026-11-09-cadence-run.md), comme mesure du 09-11) | `cadence2 bench micro` (L689, `v2/src/bench/cli.ts`, niveau `micro`) |
| `v2/scripts/banc-parallele.sh` | 38 | cité seulement par `banc-parallele-bilan.py`, son bilan | bancs en parallèle de `cadence2 bench` (L689, `paralleles`) et `v2/scripts/banc-mini-blue.sh` |
| `v2/scripts/banc-parallele-bilan.py` | 35 | cité seulement par `banc-parallele.sh` | idem |
| `migrate.keep` : `docs/superpowers/**` | 1 | le dossier est déplacé ; `docs/etudes/**`, déjà dans la liste, couvre le nouvel emplacement | — |
| `migrate.keep` : `docs/orchestrate.md` | 1 | aucun fichier suivi : page retirée par L856 (`e821ae28`, 30-11) | [porte.md](../porte.md), [acceptation.md](../acceptation.md) |
| `migrate.keep` : `test/orchestrate-precheck-l322.test.ts` | 1 | aucun fichier suivi : test retiré par L856 (`e821ae28`) | — |

**Déplacé.** `docs/superpowers/` (16 fichiers) devient [docs/etudes/superpowers/](superpowers/) par `git mv`. Les
liens relatifs internes gagnent un niveau. On a réécrit les renvois de [ref.md](../ref.md), [spec.md](../spec.md),
[raf.md](../raf.md), de deux mesures et de huit tests. Le CHANGELOG publié, le plan et l'archive gardent l'ancien
chemin : ce sont des récits datés.

**Journaux.** Le run n'a pas le droit de lire hors du dépôt. Les appels réels des quatre scripts dans les journaux
des sessions restent à relever par le lead :
`grep -lE 'micro-banc|banc-parallele|migrer-bancs-essai' ~/.claude/projects/*/*.jsonl`. Le relevé de L1032
(`scripts/appels-reels.mjs`) ne compte que `cadence` et `raf`, pas ces scripts. Un appel après le 13-11 (L689) serait
une raison de revenir sur le retrait (`git revert`).

**Non fait : la partie config du sous-lot.** `knip.json` et `.jscpd.json` sont des configs de la porte qualité.
`node scripts/qualite.mjs --contre main` refuse de les changer dans un lot qui n'est pas `config: true` au plan
([qualite.md](../qualite.md)). Un lot de config, lui, ne peut pas supprimer de scripts. Il faut donc un lot
`config: true` à part. Il est mesuré ici, prêt à faire :

| Changement | Avant | Après (mesuré le 03-12 sur ce sha) |
|---|---|---|
| `knip.json` : retirer l'entrée `src/orchestrate/*.ts` (`git ls-files 'src/orchestrate*'` vide depuis L855) | `npx knip` : 0 constat | 0 constat, la mesure de la porte ne bouge pas |
| `knip.json` : suffixe `!` sur `src/cli.ts`, `scripts/*.mjs`, `bin/*.js` (entrées) et `src/**/*.ts`, `scripts/*.mjs`, `bin/*.js` (projet) | `npx knip --production` : 1 (`yaml` « inutilisé », faux) | 1 fichier (`src/doc-readers.ts`), 129 exports et 13 types cités par les seuls tests, plus de faux `yaml` ; mode normal : 0 |
| `.jscpd.json` : `"path"` reçoit `v2/src` | 0 doublon, 238 sources, 38 074 lignes | 0 doublon, 286 sources, 44 174 lignes |

Les 129 exports de `knip --production` dépassent les 23 de `exports.mjs` (§2.2) : knip compte aussi les constantes
et les aides exportées pour un test. Le sous-lot **c** les trie.

*Avant/après* : fichiers suivis 1 861 → 1 857 (−4 ; les 16 fichiers déplacés comptent une fois) ; 221 lignes de
scripts retirées ; 3 motifs de `migrate.keep` retirés ; golden master rejoué sans écart (335 cas).

## 7. Fait par le lot de config L1045

Le 03-12, au sha `d11bc334`. Deux des trois changements de §6 sont faits. Le troisième, le suffixe `!`, ne peut pas
se faire dans un lot de config seul : il attend un lot de code.

| Changement | Commande | Avant | Après |
|---|---|---|---|
| `knip.json` : entrée `src/orchestrate/*.ts` retirée | `npx knip --reporter json` | 0 fichier, 0 constat (code 0) | 0 fichier, 0 constat (code 0) |
| `.jscpd.json` : `"path"` reçoit `v2/src` | `npx jscpd -c .jscpd.json` | 0 doublon, 238 sources, 38 074 lignes | 0 doublon, 286 sources, 44 174 lignes |

**Le suffixe `!` est mesuré mais non livré.** Essayé sur les entrées et le projet, il donne bien l'annonce de §6 :
`npx knip --production` rend `src/doc-readers.ts`, 129 exports et 13 types, sans le faux `yaml`. Avec le `!` sur les
seules entrées, ce mode rend 0 constat. Mais `perimetres()` de `scripts/qualite.mjs` passe les globs `project` de
`knip.json` à `globSync`, qui lit le `!` comme un caractère du nom. Le périmètre de la directive `knip-tag` tombe
alors de 772 à 533 fichiers : `src/`, `scripts/` et `bin/` en sortent. Une balise `@public` mise dans `src/` n'est
plus comptée. Le test R11 de `test/qualite-l462.test.ts` (« en dépôt réel ») devient rouge.

Corriger `perimetres()` (retirer le `!` final de chaque motif avant `globSync`, une ligne) rend R11 vert. Mais c'est
du code, et la porte refuse du code dans un lot `config: true`. Doubler chaque motif (avec et sans `!`) garde le
périmètre, mais `knip --production` rend alors 0 constat : ce n'est pas une issue. Le chemin est donc le suivant :

1. un lot de code corrige `perimetres()` (le test R11 le garde déjà) ;
2. puis un lot `config: true` ajoute le `!` aux entrées et au projet de `knip.json`.

`npx knip --production` reste donc à 1 constat faux (`yaml`). Ce mode n'est pas joué par la porte.

## 8. Fait par le sous-lot c (L1034)

Le 03-12, depuis `9f72872c`. Chaque retrait est vérifié par `git grep -w <nom>` sur tout le dépôt (code, tests, CI,
hooks, skills, agents, gabarits, doc publiée) ; seuls le plan, l'archive, le CHANGELOG publié et `docs/etudes/` le
citent encore. Aucun changement observable : suite complète, tests du mod `cadence-hud` et golden master verts.
Les chiffres de `qualite-baseline.json` sont ceux de la base livrée, régénérée par `cadence run` sur `main` à jour
(`34c35fea`) : elle compte aussi ce que `main` a apporté entre-temps ; ceux de `c677ea82`, avant la régénération, sont
entre parenthèses.

| Constat | Commande | Avant | Après |
|---|---|---|---|
| exports cités par les seuls tests | `DETAIL=1 node docs/etudes/nettoyage-L1029/exports.mjs` | 24 | 5, gardés (ci-dessous) |
| exports cités par personne | idem | 3 | 2, faux constats : `v2/hooks/` les importe, le script ne lit pas ce dossier |
| fichiers de `src/` atteints par les seuls tests | `node docs/etudes/nettoyage-L1029/v1.mjs` | 1 (124 l.) | 0 ; `src/` 188 → 187 fichiers, 28 253 → 27 994 lignes |
| occurrences `no-unused-vars`, `unused-import`, `no-dead-store` | `qualite-baseline.json` | 24 | 1, `sonarjs/no-dead-store` de `src/deliver-mark.ts`, venu de `main` (0 dans `c677ea82`) |
| mesures de la ligne de base (gains figés) | `node scripts/qualite.mjs --ecrire` | 629 clés, 121 fichiers | 591 clés, 118 fichiers (587 et 116 dans `c677ea82`) |
| `npx knip` / `npx knip --production` | | 0 / 1 (`yaml`, faux) | 0 / 1 (`yaml`, faux) : le `!` attend L1046-L1047 |

**Retirés avec leurs tests, sans appelant de production** : `src/doc-readers.ts` entier (L658, L672 : les consignes du
brief des vagues ; la porte rapide de `cadence run` a sa propre recherche, `scripts/porte-rapide.mjs`), `coveredTasks`
(L82), `boundsText` et `declaredTests` (L626, même remarque), `publishedFragmentNote` (L679), `sumEuros`, `waveEuros`,
`missingModels` (L529, L578), `templateName` (L791), `leadAnswerMessage`, `commitMsgHook`, `commitMsgRefusal` (L343),
`unpublishedAt` (L571). Le plan prévoyait de déplacer `doc-readers.ts` vers `test/` : aucun autre test ne s'en sert,
il n'aurait plus testé que lui-même. La doc qui décrivait ces consignes ([config.md](../config.md#file-bounds-bounds),
[raf.md](../raf.md), `CLAUDE.md`) est corrigée.

**Retirés, cités par personne** : `leverPourSpec`, `cadenceHorsSpecCheck` (des raccourcis : les appelants passent
`{ specCheck: true }`).

**Devenus aides de test**, la fonction de production restant interne ou publique : `commandeDe`, `phrasesDuBloc`
(lue par `analyser`), `staleCitations` (par `citationsOf`, exporté : le hook l'appelle par `docCitations`, et
un test par l'appelant exigerait un dépôt git par cas), `testReussiJest`, `passageSequence`, `unpublishedAt`.

**Gardés, exportés pour les tests** : `refDepartLot` (la référence des sondes du cliquet, [qualite.md](../qualite.md)),
`delaiSousCharge` (délai de `test/setup-env.ts`), `changelogWithFragments` (cité par [releasing.md](../releasing.md)),
`COMMAND_TABLES` (les tests d'aide et d'écritures comparent chaque commande routée), `forgetRegistry` (vide un cache du
module entre deux commandes d'un même processus).

**Non traité** : `no-unused-expressions` de `v2/src/sequence/mesures.ts`, une expression, pas une variable.

## 9. Fait par le sous-lot d (L1035)

Le 04-12, depuis `988addb9`. Demande de Sylvain (D-56) : « nettoie tout ça. Il faut du code propre et clair, pour que si
quelqu'un tombe dessus ne soit pas perdu ». Seul écart observable admis : le texte de l'aide, réenregistré dans le
golden master (`test/golden/lecture--aide.txt`, 6 lignes), et le message de `raf check` sur un plan sans champ
`visible` (« se fait à la main » au lieu de « hors orchestrate », hors golden, test R4 de `check-faux-ecarts` mis à jour).

| Mesure | Commande | Avant | Après |
|---|---|---|---|
| fichiers de test nommés `orchestr*` | `git ls-files test \| grep -ci orchestr` | 59 (51 tests et aides + 8 cas du golden) | 8 |
| lignes `orchestrat\|vague` de `src/` | `git grep -ciE 'orchestrat\|vague' -- src` | 197 | 39 |
| golden master | `node scripts/golden-master.mjs --rejouer` | 335 cas | 335 cas, 1 fichier réenregistré (aide) |

**Les 8 cas du golden gardent leur nom** (`aide--cadence-orchestrate*`, `refus--cadence-orchestrate*`,
`lecture--orchestrate`, `ecriture--migrate-orchestrate`) : ils enregistrent deux des quatre surfaces que L1040 traite
(la commande retirée et la migration de la clé `orchestrate:`). Les renommer cacherait ce qu'ils gardent.

**Les 39 lignes restantes** sont le code de compatibilité : la commande retirée et son aide (`src/cli.ts`), la clé
`orchestrate:` lue, migrée et refusée à côté de `porte:` (`porte-config.ts`, `config-set.ts`, `migrate*.ts`,
`audit.ts`, `setup-commands.ts`), le dossier `~/.cadence/orchestrate/` (`registry.ts`), le nom du verrou du dépôt
`orchestrate.lock` et la variable `CADENCE_ORCHESTRATED` (lus par les versions installées et les hooks pre-push déjà
posés, désormais derrière `RUN_SESSION_VAR` de `proc.ts`), la marque et la ligne du hook pre-push d'avant 3.0.0
(`hook.ts`, enregistrée dans le golden), la ligne « vagues en cours : 0 » du tour (contrat lu par la bande),
la clé `vagues` de `perf --json`, le mot `{vague}` des gabarits `plan.commit`, le refus de `inspect --wave` et les
messages sur les branches et worktrees laissés par les vagues (`lead.ts`, `porte/worktree.ts`).

**Identifiants renommés** (internes, aucun lu de l'extérieur) : `StepSpec.wave` → `label`, `waveCreated` →
`journalCreated`, `waveReadable` → `journalReadable`, `localWave` → `localHolder`, `RUN_WAVE` → `RUN_JOURNAL`,
`byWave` → `byJournal`, `WAVE_PRE_PUSH_MARK` → `OLD_PRE_PUSH_MARK` ; `PLAN_COMMIT_WAVE` retiré (plus aucun appelant ne
passait de vague : `planCommitMessage` perd son paramètre `wave`, `{vague}` est toujours accepté et retiré).
Gardés : le champ `wave` du verrou (format sur disque partagé avec les versions installées), `Journal.wave` (il nourrit
`vagues[].wave` de `perf --json`).

**Pas fait ici** : `v2/src` (20 lignes) et `scripts/` (92 lignes) parlent encore de vagues ou d'orchestrate ; la mesure du
sous-lot ne portait que sur `src/`. Les fiches de `docs/specs/` et les mesures datées de `docs/mesures/` citent les
anciens noms de tests : ce sont des récits datés, laissés tels quels. Aucun récit d'échec retiré d'un commentaire
n'était absent des études ([retrait-vagues.md](retrait-vagues.md) raconte L850-L856) : rien n'est ajouté en §5.

Correspondance des noms (`git mv`, contenu inchangé hors renvois) :

| Avant | Après |
|---|---|
| `orchestrate-accept-list.test.ts` | `acceptation-lanceurs.test.ts` |
| `orchestrate-accept-regles.test.ts` | `acceptation-regles-du-lot.test.ts` |
| `orchestrate-accept.test.ts` | `acceptation-fichier-et-sceau.test.ts` |
| `orchestrate-agents-taille-l560-sonde.test.ts` | `session-agents-taille-l560-sonde.test.ts` |
| `orchestrate-aval.test.ts` | `agents-revue-avec-fiche.test.ts` |
| `orchestrate-baseline.test.ts` | `porte-tests-en-echec.test.ts` |
| `orchestrate-brief-limites-l559.test.ts` | `brief-stdin-limites-l559.test.ts` |
| `orchestrate-brief-taille-l559.test.ts` | `brief-stdin-taille-l559.test.ts` |
| `orchestrate-briefs.test.ts` | `agents-et-skill-lead-consignes.test.ts` |
| `orchestrate-budget-correction-l682.test.ts` | `add-estimate-cycle-l682.test.ts` |
| `orchestrate-charge-l350.test.ts` | `porte-part-machine-l350.test.ts` |
| `orchestrate-command-modules-l489.test.ts` | `registre-command-args-l489.test.ts` |
| `orchestrate-command.test.ts` | `lot-objectif-et-entree-cli.test.ts` |
| `orchestrate-constats-decision-bornes-l638.test.ts` | `perf-constats-ecartes-bornes-l638.test.ts` |
| `orchestrate-constats-decision-l638.test.ts` | `perf-constats-ecartes-l638.test.ts` |
| `orchestrate-contexte-doc-l398.test.ts` | `doc-plugins-desactives-l398.test.ts` |
| `orchestrate-continue-reglage-l390.test.ts` | `tirage-reglage-projet-l390.test.ts` |
| `orchestrate-continue.test.ts` | `tirage-priorite.test.ts` |
| `orchestrate-cout-euros-l529-bornes.test.ts` | `cout-euros-l529-bornes.test.ts` |
| `orchestrate-escalation-l337.test.ts` | `doc-escalade-l337.test.ts` |
| `orchestrate-estimation-cache-l704.test.ts` | `cout-estimation-cache-l704.test.ts` |
| `orchestrate-faux-rouges-l510-probe.test.ts` | `porte-faux-rouges-l510-probe.test.ts` |
| `orchestrate-faux-rouges-l510.test.ts` | `porte-faux-rouges-l510.test.ts` |
| `orchestrate-guard.test.ts` | `porte-config-cles.test.ts` |
| `orchestrate-guards.test.ts` | `gardes-session-lancee.test.ts` |
| `orchestrate-harness.ts` | `session-harness.ts` |
| `orchestrate-launch.test.ts` | `session-claude-launch.test.ts` |
| `orchestrate-maquette-exhaustive.test.ts` | `revue-maquette-exhaustive.test.ts` |
| `orchestrate-maquette-suite-inchange.test.ts` | `revue-maquette-suite-inchange.test.ts` |
| `orchestrate-maquette.test.ts` | `revue-maquette-agent.test.ts` |
| `orchestrate-passe-fix-sans-constat-l522.test.ts` | `corrections-sans-constat-l522.test.ts` |
| `orchestrate-porte-absente.test.ts` | `porte-tests-absente.test.ts` |
| `orchestrate-precheck-titre.test.ts` | `perf-precheck-oui.test.ts` |
| `orchestrate-registry.test.ts` | `registre-creneaux.test.ts` |
| `orchestrate-rejeu-l354.test.ts` | `porte-rejeu-l354.test.ts` |
| `orchestrate-rejeu-node-test-l514-bords.test.ts` | `porte-rejeu-node-test-l514-bords.test.ts` |
| `orchestrate-rejeu-node-test-l514.test.ts` | `porte-rejeu-node-test-l514.test.ts` |
| `orchestrate-reprise-perimee-l665-bords.test.ts` | `worktree-branche-perimee-l665-bords.test.ts` |
| `orchestrate-reprise-perimee-l665.test.ts` | `worktree-branche-perimee-l665.test.ts` |
| `orchestrate-reseal.test.ts` | `spec-reseal.test.ts` |
| `orchestrate-sandbox.test.ts` | `session-sandbox.test.ts` |
| `orchestrate-snapshot.test.ts` | `paquet-jetable-hermetique.test.ts` |
| `orchestrate-sonde-l497.test.ts` | `sonde-cas-limites-l497.test.ts` |
| `orchestrate-spec-back.test.ts` | `session-agents-spec-back.test.ts` |
| `orchestrate-state.test.ts` | `porte-verrous.test.ts` |
| `orchestrate-timeouts.test.ts` | `session-delais-ecriture.test.ts` |
| `orchestrate-worktree-git.test.ts` | `worktree-noms-et-conserves.test.ts` |
| `orchestrate-worktree-harness.ts` | `worktree-harness.ts` |
| `orchestrate-worktree-plan-writes.test.ts` | `worktree-plan-jamais-ecrit.test.ts` |
| `orchestrate-worktree-plan.test.ts` | `revue-reporte-et-raf-done.test.ts` |
| `docs-sans-orchestrate-l856.test.ts` | `docs-retrait-vagues-l856.test.ts` |

## 10. Fait par le sous-lot e (L1036)

Le 04-12, depuis `5e100ece`, en une passe sur `src/`, `v2/src` et `scripts/` (277 fichiers, 272 touchés). Règle :
garder le pourquoi (contrainte, piège, décision, chiffre mesuré qui justifie une valeur), retirer le récit (lot, demande
D-n, revue r1/M1, date, « vécu le … », « avant on faisait »). Un récit qu'une page de `docs/` raconte déjà devient un
renvoi vers elle. Aucune leçon n'a manqué d'une étude ou d'une mesure : rien n'est ajouté en §5, chaque leçon reste dans
son commentaire, dite comme une raison.

| Mesure | Avant | Après |
|---|---|---|
| lignes de commentaire citant un lot (`L[0-9]+`) ou une date : `src/` / `v2/src` / `scripts/` | 1 025 / 581 / 301 | 53 / 7 / 14 |
| lignes de commentaire de plus de 160 colonnes : `src/` / `v2/src` / `scripts/` | 521 / 114 / 127 | 291 / 48 / 92 |
| lignes des fichiers : `src/` / `v2/src` / `scripts/` | 27 881 / 6 109 / 11 623 | 28 158 / 6 108 / 11 649 |

Comptage : lignes des commentaires relevés par l'analyseur de TypeScript (`#` pour les deux `.sh`), date au sens
`AAAA-MM`, `JJ-MM` ou « 12 novembre ». **Les 74 restantes** sont des exemples de format (`L3/t1`, `feat(L1,L2): …`,
`2026-02-30`, « L217 done le 24-10 ») et des chemins de mesures datées (`docs/mesures/socle-run-2026-11-28.md`).
**Plus de 160 colonnes** : la cible de 0 n'est pas atteinte, et ce n'est pas le fait des commentaires de fin de ligne.
La plupart des lignes restantes sont des lignes de **commentaire seul** que la passe n'a pas recoupées (397 selon la revue
de L1036). Mesure reprise au départ de L1037 par l'analyseur de TypeScript (`src/` / `v2/src` / `scripts/`) :
294 / 42 / 88 lignes de commentaire seul, contre 19 / 88 / 6 lignes de code qui portent un commentaire en fin de ligne.
`v2/src` garde ses JSDoc sur une ligne quand les recouper ferait passer le budget de `v2/test/budget.test.ts`. `src/`
gagne 277 lignes, les blocs recoupés. L1037 replie les lignes de commentaire seul de `src/` ([§11](#11-fait-par-le-sous-lot-f-l1037)).

**Preuve qu'aucun code ne change** : chaque fichier réimprimé sans commentaires par l'imprimeur de TypeScript
(`removeComments`), avant et après : identique pour tous, sauf `src/plan-commit.ts`, où la regex `OLD_FIELD_GROUP`
est désormais construite depuis `OLD_FIELD` (mineur de la revue L1035 : le mot « vague » n'y est plus écrit deux fois ;
même source de regex, vérifiée). `npx tsc --noEmit`, `node scripts/qualite.mjs --contre main`, `npx vitest run` (golden
master compris) et la suite de `v2/` sont verts.

## 11. Fait par le sous-lot f (L1037)

Le 04-12, depuis `9def431a`. Les 122 fichiers de la racine de `src/` qui relèvent d'un domaine passent dans un dossier,
par `git mv`, sous leur nom d'origine. Les imports sont réécrits par un script qui résout chaque chemin relatif depuis
l'ancienne place du fichier. Le code ne change pas, à deux exceptions près, sans effet : les chemins des imports, et
l'import paresseux `../dist/qa-keys.js` de `scripts/vitesse.mjs`, devenu `../dist/config/qa-keys.js`.

| Dossier | Fichiers venus de la racine |
|---|---|
| `src/plan/` | `plan*.ts` (22), `archive`, `audit`, `check`, `link`, `schedule`, `gantt`, `quickwins`, `recurring`, `ready-free`, `resources`, `raf-status`, `raf-close-checks`, `stale-notes`, `started-elsewhere`, `lot-lines`, `apres`, `notes-programme` |
| `src/deliver/` | `deliver*.ts` (8), `articles` |
| `src/perf/` | `perf*.ts` (6), `percentile`, `decision-constat` |
| `src/corrections/` | `corrections*.ts` (3), `ollama` |
| `src/release/` | `release*.ts` (4), `unpublished` |
| `src/verify/` | `verify*.ts` (4) |
| `src/porte/` (existant) | `gate-config`, `gate-verdict`, `porte-config`, `remote-gate` |
| `src/news/` | `news*.ts` (3), `whats-new-forms`, `changelog-fragments` |
| `src/migrate/`, `src/push/`, `src/cost/`, `src/inspect/`, `src/review/` | `migrate*` (3), `push-*` (3), `cost*` (2), `inspect*` (2), `review-*` (2) |
| `src/lead/` | `lead`, `suivant`, `tirage`, `priority`, `lancement`, `quota-tour`, `bench-tour`, `issues`, `hud-context` |
| `src/hook/` | `hook`, `hook-config`, `claude-hook`, `geste`, `bounds` |
| `src/docsync/` | `docsync`, `doc-follow`, `docs-config`, `docs-ok-file`, `references-config` |
| `src/session/` | `session`, `session-config`, `state`, `clean`, `memory-index` |
| `src/repo/` | `repo-busy`, `repo-held`, `repos`, `local-task` |
| `src/config/` | `config-onwrite`, `config-set`, `yaml-keys`, `qa-keys` |
| `src/cli/` (existant) | `cli-add` |

**Restent à la racine** (10) : `cli.ts`, le point d'entrée que `bin/cadence.js` charge (`dist/cli.js`) ; `skills.ts` et
`service-version.ts`, qui résolvent `skills/`, `agents/` et la racine du paquet depuis leur propre place ; et
`git.ts`, `proc.ts`, `dates.ts`, `duree.ts`, `language.ts`, `spec.ts`, `lot-evals.ts`, utilisés par plusieurs domaines.
Le dossier de la synchronisation des docs s'appelle `src/docsync/` et non `src/docs/` : un motif `docs/**` de
`cadence.yaml` ne doit pas le confondre avec la documentation.

**Chemins cités.** Les mentions `src/<fichier>.ts` des tests, des scripts, de `v2/`, des fiches de `docs/specs`, des pages
de `docs/*.md` et de `qualite-baseline.json` suivent les fichiers. Les récits datés restent tels quels :
`docs/etudes`, `docs/mesures`, `docs/perf/`, `docs/v2`, `docs/whats-new.md`, `CHANGELOG.md`, `.cadence/`, un
commentaire de `cadence.yaml` et `test/fixtures/`. La base de qualité est migrée par
`node scripts/qualite.mjs --migrer --contre main` (585 mesures). Elle fige au passage des gains déjà acquis sur `main` : 14 clés baissent (8)
ou disparaissent (6) (`verify-gate.ts`, `deliver-articles.ts`, `plan-commit.ts`, `v2/src/run/run.ts`, entre autres), et
aucune ne monte.

**Commentaires de plus de 160 colonnes** (mineur de la revue de L1036, §10). Les lignes de commentaire seul de `src/`
sont repliées à 120 colonnes, paragraphe par paragraphe. Une puce, une ligne vide ou un bloc de code coupe le
paragraphe, et un code entre accents graves n'est jamais coupé. Une JSDoc d'une ligne devient un bloc `/** … */`.
Cela couvre aussi la coupure de `src/acceptation/accept.ts` (« l'entrée porte alors » seul sur sa ligne). Les fichiers
de `scripts/` dont ce lot réécrit un chemin sont repliés de même, et `v2/src` n'est pas touché.

| Mesure | Avant | Après |
|---|---|---|
| fichiers à la racine de `src/` | 132 | 10 |
| lignes de plus de 160 colonnes, `src/` : toutes / avec commentaire / commentaire seul | 1 089 / 313 / 294 | 795 / 19 / 0 |
| idem, `scripts/` | 382 / 94 / 88 | 355 / 67 / 61 |
| idem, `v2/src` | 568 / 130 / 42 | 568 / 130 / 42 |
| lignes des fichiers : `src/` / `scripts/` | 28 158 / 10 720 | 28 848 / 10 782 |
| `npx tsc --noEmit` (12 cœurs, charge ≈ 5, deux passes) | 7,5 s puis 5,6 s | 5,7 s puis 5,2 s |

Comptage : analyseur de TypeScript, une ligne compte quand elle dépasse 160 caractères. Elle est « avec commentaire »
quand un commentaire y figure, et « commentaire seul » quand elle ne porte aucun code. Les 795 lignes longues de `src/`
qui restent sont du code : le cliquet `max-len` du sous-lot h les traitera.

**Preuve.** Chaque fichier réimprimé sans commentaires par l'imprimeur de TypeScript (`removeComments`) est identique
avant et après le repli (102 fichiers). `npx tsc --noEmit` et `node scripts/qualite.mjs --contre main` sont verts,
comme `npx vitest run` (golden master compris) et la suite de `v2/`. `npm pack` a été installé dans un dossier
jetable. Ses 187 modules de `dist/` s'y chargent tous, et `SKILLS_DIR`, `AGENTS_DIR`, `PACKAGE_ROOT` (avec
`templates/`), `dist/config/qa-keys.js` et `v2/dist/cli.js` s'y résolvent.

## 12. Fait par le sous-lot h (L1039)

Le 04-12, depuis `0929f899`, lot de config (`config: true` au plan). `eslint.config.mjs` reçoit la règle `max-len` :
160 colonnes, qui ignorent les chaînes, les gabarits, les URL, les regex et les commentaires (`ignoreStrings`,
`ignoreTemplateLiterals`, `ignoreUrls`, `ignoreRegExpLiterals`, `ignoreComments`). Les commentaires ont été repliés en
**e** et **f**, et une chaîne d'aide ou de message ne se coupe pas sans changer ce qu'elle affiche. La règle ne vise donc
que le code. L'existant entre dans `qualite-baseline.json` par `npm run qualite:cliquet -- --contre main`, et le cliquet
empêche d'en ajouter : un fichier ne peut plus gagner une ligne de code trop longue. Aucun reformatage, aucun
formateur, aucune ligne de code touchée. Le tableau des outils de [docs/qualite.md](../qualite.md) cite la règle.

| Mesure | Avant | Après |
|---|---|---|
| clés `max-len` de la base (fichiers) | 0 | 117 |
| lignes de code de plus de 160 colonnes figées : `src/` / `v2/src` / `scripts/` / `plugins/` | — | 126 / 106 / 29 / 22 (283) |
| clés de `qualite-baseline.json` | 593 | 827 (117 × 2 clés `max-len` et `max-len\|total`) |
| `npx tsc --noEmit` (20 cœurs, charge ≈ 1) | 7,3 s (§2.10) | 6,7 s |
| `node scripts/qualite.mjs --contre main` | 19,3 s (§2.10) | 20,8 s |

**Écart avec les 795 lignes de §11.** §11 compte toute ligne de code de `src/` de plus de 160 caractères. La règle
n'en retient que 126 : une ligne qui contient une chaîne, un gabarit, une URL ou une regex est ignorée par ESLint en
entier, et la plupart des lignes longues de `src/` sont des messages et l'aide (§2.7). Ces lignes restent hors cliquet :
les couper changerait le texte ou demanderait une concaténation, ce qui n'est pas du nettoyage.

**Au passage**, `--ecrire` fige deux gains déjà acquis sur `main` (`src/porte/porte-config.ts` : `complexity|total`
33 → 30, `sonarjs/cognitive-complexity|total` 42 → 36). Aucune autre clé ne change.

**Preuve.** `node scripts/qualite.mjs --contre main` : « rien n'empire (827 mesures sous la ligne de base) ».
`npx tsc --noEmit` vert. Les tests du cliquet et des lots de config (`test/qualite*`, `test/lot-de-config*`, `test/probe-L613*`,
`test/analyse-*l801*`) passent avec la nouvelle config, et la porte joue la suite complète.

**Correction après revue (L1039/t1, L1039/t2).** La revue a montré deux trous : `ignoreStrings` ignore la ligne
**entière** dès qu'elle contient une chaîne (236 colonnes de code autour d'un `'-'` passaient), et le cliquet comptait
les lignes longues d'un fichier sans leur longueur (une ligne figée passée de 332 à 372 colonnes restait verte).
Le `max-len` d'ESLint est remplacé par une règle locale, `cadence/max-len`, écrite dans `eslint.config.mjs` (sous la garde
des fichiers de config) : une chaîne, un gabarit, une regex ou un texte JSX compte pour ses 2 délimiteurs sur chaque ligne
qu'il touche, un commentaire pour 0, tout le reste compte. Elle émet un message par colonne au-delà de 160 : la clé
`eslint|fichier|cadence/max-len`, qui compte les messages, est l'excès de colonnes du fichier, et toute ligne longue qui
s'allonge la fait monter. `scripts/qualite.mjs` (une entrée `MESURE`, que proposait la revue) n'est pas touché : c'est du
code, qu'un lot `config: true` ne peut pas changer. Le prix : `npx eslint` à la main affiche une ligne par colonne de trop.

| Mesure | Avec `ignoreStrings` | Avec `cadence/max-len` |
|---|---|---|
| lignes de code de plus de 160 colonnes figées : `src/` / `v2/src` / `scripts/` / `plugins/` | 126 / 106 / 29 / 22 (283) | 245 / 222 / 72 / 55 (594) |
| fichiers (clés `…\|max-len` dans la base) | 117 | 167 |
| colonnes de trop figées (somme des clés) | — | 22 760 |
| clés de `qualite-baseline.json` | 827 | 927 |
| `node scripts/qualite.mjs --contre main` | 20,8 s | 19,8 s |

Tests : `test/qualite-longueur-l1039.test.ts` (la règle sous la vraie config : 236 colonnes avec `'-'` signalées, longues
chaînes, gabarits, regex et commentaires tolérés, 332 → 372 colonnes rouge au cliquet).

## 13. Fait par L1065

Le 04-12, depuis `79e7b3d4`. Demande D-56, suite de §12 : raccourcir les lignes de code de `src/` que `cadence/max-len`
compte au-delà de 160 colonnes, sans changer le comportement. Les 795 lignes de §11 comptaient aussi les messages et
l'aide : la règle de L1039 n'en retient que le code autour des littéraux, soit 245 lignes. Seules des coupures de lignes
et quelques extractions nommées sont faites (constantes, petites fonctions, types), sans logique réécrite ni texte
changé. Il y a un commit par groupe de dossiers, avec les tests des fichiers touchés.

| Mesure | Avant | Après |
|---|---|---|
| lignes de `src/` au-delà de 160 colonnes de code | 245 (87 fichiers) | 17 (1 fichier) |
| colonnes de trop (`cadence/max-len` de `src/`) | 9 004 | 281 |
| `src/perf/perf.ts` : lignes de code / `computePerf` | 757 / 240 | 757 / 232 |
| `src/plan/plan.ts` : lignes de code | 717 | 716 |

**Le reste : `src/perf/perf.ts`.** Le fichier dépasse `max-lines` (757 lignes de code, figées) : une coupure y ajoute
une ligne, et le cliquet la refuse. `perLot` (la part « null si vide, sinon n / taille ») et les fonctions sorties de
`computePerf` ont rendu assez de lignes pour 10 des 27 lignes longues. Les 17 autres (281 colonnes, dont l'import
de `corrections.js`, +43) demandent de sortir une partie du fichier dans un module neuf (`qualite.mjs --migrer`) :
c'est un découpage, pas une coupure de lignes. Il reste à faire dans un sous-lot de L1065.

**Fait par L1065/t1.** Le calcul du coût par lot livré sort de `computePerf` dans `src/perf/perf-cout.ts` (`costOf`,
`withoutPriceOf` et le type `CostBlock`, recopiés sans changement), migré au cliquet par `qualite.mjs --migrer`. Les 17
lignes sont coupées, et quatre petites fonctions nommées (`doneInWindow`, `passDay`, `uxOk`, `medians`) remplacent
chacune une expression recopiée telle quelle. Les littéraux de `perf.ts` et `perf-cout.ts` sont ceux de `perf.ts`
avant le découpage, au `'done'` près : `doneInWindow` le partage entre deux filtres.

| Mesure | Avant | Après |
|---|---|---|
| colonnes de trop de `src/perf/perf.ts` | 281 (17 lignes) | 0 |
| `src/perf/perf.ts` : lignes de code / `computePerf` | 757 / 232 | 755 / 213 |

**Au passage**, la base fige quatre gains : `perf.ts` `max-lines-per-function|total` 240 → 232, `plan.ts`
`max-lines|total` 717 → 716, et `analyse.ts` `complexity|total` 37 → 36, `sonarjs/cognitive-complexity|total` 39 → 38.

## 14. Fait par le lot de config L1047

Le 10-12, au sha `2889a7bd` de `main` (mesure refaite à la reprise du lot), après L1046 (`perimetres()` retire le `!`
final avant `globSync`). Les entrées et le projet de production de `knip.json` portent le suffixe `!` : `src/cli.ts`,
`scripts/*.mjs`, `bin/*.js` en entrée, `src/**/*.ts`, `scripts/*.mjs`, `bin/*.js` au projet.

Une entrée est ajoutée : `src/salle/salle-commande.ts!`. `bin/cadence.js` charge la salle (L1126) par
`import('../dist/salle/salle-commande.js')`, que knip ne relie pas à `src/`. Sans cette entrée, `knip --production`
rend les 9 fichiers de `src/salle/` « inutilisés », un faux constat comme l'était `yaml`. En mode normal, les tests les
atteignaient déjà.

| Commande | Avant | Après |
|---|---|---|
| `npx knip` | 0 constat (code 0) | 0 constat (code 0) |
| `npx knip --production` | 1 (`yaml` « inutilisé », faux) | 0 fichier, 141 exports et 14 types cités par les seuls tests ; plus de faux `yaml` |
| `npx knip --production`, `!` sans l'entrée de la salle | | 9 fichiers (`src/salle/`, faux), 137 exports et 14 types |
| R11 de `test/qualite-l462.test.ts` | vert | vert |

Les chiffres de §6 (129 exports, 13 types, `src/doc-readers.ts`) sont périmés : L1034 a retiré `doc-readers.ts`, et
`main` a apporté du code depuis. Les 141 exports sont à trier comme les 129 l'étaient (§6, sous-lot **c**). Le mode
`--production` n'est toujours pas joué par la porte.

Le test `test/knip-production-l1047.test.ts` tient ces deux règles : `src/`, `scripts/` et `bin/` suffixés de `!` à
l'entrée comme au projet (`test/` jamais), et chaque module que `bin/*.js` charge par `../dist/` déclaré en entrée de
production. Il rougit sur le `knip.json` d'avant et sans l'entrée de la salle.
