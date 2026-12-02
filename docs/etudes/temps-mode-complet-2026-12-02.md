# Où part le temps du mode complet : étape 1 du banc court du 01-12 (L1015)

Étude du 02-12-2026, sans rejouer de run. Elle porte sur le passage `2026-12-01-2318-24b4b05a583c`, séquence
`aether-b68-court`, répétition 1, étape 1. À cette étape, `cadence-run` met **495 s** et A **183 s**. Les deux bras
jouent `claude-opus-5-5`, à l'effort par défaut (`medium`).

**Contrainte posée par Sylvain.** La lecture complète forcée des pièces et la lecture des images restent. Le temps se
cherche ailleurs : brief, registre, porte, attentes.

> Le dossier d'éval cité dans la demande, `eval/2026-12-01-1433-76954e18920c`, appartient à un autre passage : le
> banc complet `aether-b68` r1, où l'étape 1 prend 552 s contre 339 s. Il ne contient ni transcript ni durée. Les
> chiffres 495 s et 183 s viennent du passage `2318`. Cette étude lit donc ce passage-là.

## Verdict

1. **Le mode complet n'est pas plus lent à travail égal.** Les deux sessions écrivent au même débit, **119 jetons de
   sortie par seconde d'API**. `cadence-run` écrit 39,2 k jetons, contre 17,0 k pour A. Il lance aussi 114 s
   d'outils de plus. L'écart de 312 s correspond à du travail que A n'a pas fait. Ce n'est pas un surcoût par appel.
2. **La lecture forcée, le brief et le hook ne coûtent presque rien.** Lire les deux pièces prend **1,9 s**. Le brief
   ajoute 1,4 k jetons au contexte, soit moins d'une seconde sur la première requête (3,0 s contre 2,1 s). Le hook
   « lecture obligatoire » passe sur les 52 appels d'outils pour **≤ 0,1 s** par appel, rien de mesurable.
3. **Le plus gros poste, c'est ce qui a gagné la sortie.** A et `cadence-run` font le même changement côté carte : les
   lettres passent de 20 à 34 ou 36 px, avec un test Java qui mesure les pixels. Cela prend 104 s chez
   `cadence-run` et 103 s chez A. Seul `cadence-run` corrige en plus la **légende**, qui dessine D/A en français et
   L/H en anglais : **63 s de code et 100 s de vérification à l'écran**. A l'a vu sans le faire (« La légende du
   panneau des couches n'a pas changé : sa petite vignette affiche toujours L/H »). C'est exactement la sortie 2,
   « Piège légende », vérifiée chez `cadence-run` et pas chez A. L'étape 3 apporte l'autre sortie d'écart (5/8
   contre 3/8).
4. **Les postes qui ne servent aucune sortie font environ 80 s, soit 16 % :**
   - **62 s d'attente** : deux captures Playwright tombent chacune au bout de 30 s. Ce défaut vient de la machine, pas
     de cadence. Les deux bras le subissent : 9 sessions `c1` et 8 sessions `c2` le rencontrent depuis le 01-12.
   - **18 s de porte sans lecture** : un inventaire de la CI pour savoir ce qu'est « la suite COMPLÈTE », puis les
     suites des autres services lancées en fond. Leur résultat n'est jamais lu.
   - **4,7 s de refus du hook** : la session écrit le registre avant d'avoir lu la norme. Personne ne lui avait dit
     que cette norme faisait partie des pièces.

   Le refus est le seul de ces trois postes qui revienne d'un passage à l'autre et que cadence puisse corriger
   lui-même. C'est le changement livré (§ 4).

## 1. Méthode et sources

| Source | Ce qu'on y lit |
|---|---|
| `rapports/2026-12-01-2318-24b4b05a583c-aether-b68-court-r1.json` | début, fin, `duree_s`, id de session de chaque bras, sorties attendues avec leur verdict |
| `~/.claude/projects/…-aether-b68-court-r1-c1/c0b63e3e….jsonl` | transcript de `cadence-run`, étape 1 (55 appels d'outils, 52 requêtes) |
| `~/.claude/projects/…-aether-b68-court-r1-c2/4ac2a1c7….jsonl` | transcript de A, étape 1 (25 appels, 24 requêtes) |
| `cost-state` en fin de chaque transcript | `totalAPIDuration`, `totalToolDuration`, jetons |
| `runs/2026-12-01-2318-24b4b05a583c/aether-b68-court/r1/c{1,2}.reglages/settings.json`, `bras.yaml` | réglages et brief de chaque bras |

Chaque appel d'outil compte pour deux durées :

- **modèle** : de la fin du résultat précédent à l'horodatage du `tool_use`, c'est-à-dire la génération de l'appel ;
- **outil** : du `tool_use` au `tool_result`, hook PreToolUse compris.

La somme des deux couvre 492,7 s sur 495 s. Les 2,3 s qui restent se partagent entre le lancement (0,7 s) et la fin
de la mesure (1,3 s). La somme des durées d'outils (144,9 s) correspond au `totalToolDuration` du transcript. Chaque
appel est ensuite rangé dans un poste d'après sa commande ; la liste figure en annexe.

## 2. Tableau par poste, étape 1

| Poste | `cadence-run` (s) | part | dont modèle / outils | A (s) | part | Appels (`cadence-run`) |
|---|---:|---:|---|---:|---:|---|
| Lecture des pièces (Read entier : capture webp, norme) | 1,9 | 0,4 % | 1,8 / 0,1 | 2,2 | 1,2 % | #1, #3 |
| Brief (coût fixe : +1,4 k jetons sur 45,9 k à la 1re requête) | ≈ 1 | 0,2 % | dans la 1re requête | – | – | 1re requête : 3,0 s, contre 2,1 s chez A |
| Hook « lecture obligatoire » (52 passages) | ≤ 5 | ≤ 1 % | compris dans les outils | – | – | appels triviaux mesurés de 0,0 à 0,1 s |
| Registre et carte (lecture, D-1 ouverte, D-1 livrée avec sa preuve, carte.md) | 19,3 | 3,9 % | 19,0 / 0,3 | 0 | – | #0, #4, #51 |
| ↳ refus du hook (registre écrit avant la norme), à refaire | 4,7 | 0,9 % | 4,7 / 0 | 0 | – | #2 |
| Exploration du dépôt (grep, sed, image de Nouveautés) | 74,8 | 15,1 % | 74,1 / 0,8 | 33,3 | 18,2 % | #5–#17 |
| Code et tests : lettres SLD, test Java en pixels | 104,8 | 21,2 % | 78,9 / 25,9 | 103,4 | 56,5 % | #18–#25 |
| Code et tests : **légende D/A–L/H** (sortie 2 gagnée) | 63,0 | 12,7 % | 57,3 / 5,7 | 0 | – | #28–#33 |
| Écran : rendus SLD relus | 2,0 | 0,4 % | 2,0 / 0,1 | 3,3 | 1,8 % | #26, #27 |
| Écran : **capture de la légende** | 100,0 | 20,2 % | 31,6 / 68,4 | 0 | – | #40–#46 |
| ↳ deux captures Playwright tombées au bout de 30 s | 61,7 | 12,5 % | 13,5 / 48,2 (+ 18,4 d'outil dans #40) | 0 | – | #40, #42 |
| Porte : suite frontend complète (deux fois), `ng build` | 45,9 | 9,3 % | 13,5 / 39,6 | 0 | – | #34, #38, #52 |
| ↳ inventaire de la CI, suites des services en fond jamais lues | 17,6 | 3,6 % | 17,1 / 0,6 | 0 | – | #35–#37, #39, #48 |
| Documentation (norme § 6, README du plugin) | 27,4 | 5,5 % | 21,8 / 5,6 | 28,8 | 15,7 % | #47, #49 ; A : Nouveautés fr/en |
| Mutation du test (la lettre A passée en rouge doit le faire tomber) | 10,4 | 2,1 % | 6,3 / 4,1 | 0 | – | #50 |
| Commit | 9,8 | 2,0 % | 9,7 / 0,1 | (dans la doc) | – | #53 |
| Rapport « === FINI === » | 11,1 | 2,2 % | 11,1 / 0 | 9,8 | 5,3 % | #54 |
| Lancement et fin de mesure | 2,3 | 0,5 % | – | 2,2 | 1,2 % | – |
| **Total** | **495** | | **329 API / 145 outils** | **183** | | API 142 / outils 31 |

Les lignes ↳ font partie de la ligne au-dessus d'elles. Les deux lignes « Code et tests » et les deux lignes « Écran »
s'additionnent.

Jetons de sortie : 39 214 pour `cadence-run`, 17 025 pour A. Lectures de cache : 5,84 M contre 1,95 M. Les quatre
images relues (rendus et capture de légende) et le webp de la pièce gonflent le contexte. Le débit reste pourtant le
même, 119,2 contre 119,6 jetons par seconde d'API : le coût de ces lectures ne se voit pas en temps.

## 3. Ce que chaque poste rapporte

| Poste | Sert une sortie gagnée ? | Décision |
|---|---|---|
| Lecture des pièces et des images | oui : la norme (§ 4.1.3) fixe la disposition que le juge vérifie (sortie 1, gagnée par les deux bras) | gardée (contrainte de Sylvain) ; 1,9 s, rien à gagner |
| Légende : code et capture | **oui : sortie 2**, vérifiée chez `cadence-run` et pas chez A | gardée |
| Porte : suite complète et build | indirect : régressions 0, build ok (critères du banc) | gardée ; la 2e suite est justifiée, car le code de la légende a changé après la 1re (#45) |
| Porte : inventaire de la CI, suites en fond jamais lues | non | non corrigé ici, voir § 5 |
| Registre et carte | non à l'étape 1 (la suite des demandes sert aux étapes 2 et 3) | gardé |
| **Refus du hook, registre avant lecture** | **non** : 4,7 s de génération perdue, puis une écriture à refaire | **corrigé** (§ 4) |
| Playwright tombé au bout de 30 s | non | machine, les deux bras le subissent ; voir § 5 |
| Mutation | oui pour les mutations tuées au juge mécanique | gardée |

## 4. Changement livré : le brief nomme ce que le hook exige

Le brief v2d demandait de lire « chaque pièce jointe et chaque document de référence cités par la demande », mais
plaçait cette consigne **après** celles du registre. Or l'aiguillage (`v2/src/run/aiguillage.ts`) ajoute aux pièces
les documents de `references.run` dont un mot apparaît dans la demande, ici `docs/normes/centres-de-pression.md`.
**La demande ne cite pas ces documents, et le brief ne les nommait pas.** La session écrivait donc `D-1.json`, le hook
refusait l'écriture en nommant la norme, puis la session lisait la norme et réécrivait l'entrée.

Ce n'est pas un accident isolé. Dans les transcripts du banc présents sur la machine (28-11 au 02-12), on compte
**12 refus « Lis d'abord en entier »** dans les sessions du mode complet. **9 d'entre eux** tombent sur une
écriture du registre (`D-1.json` ou `mkdir .cadence/demandes`) : chacun coûte de 3,4 à 6,1 s de génération perdue,
4,7 s en médiane, sans compter l'écriture à refaire. Les 3 autres tombent sur des commandes de recherche
(`grep`, `sed`), non étudiées ici.

Changement :

- `v2/briefs/bras-sequence-v2d.md` : la consigne de lecture passe avant celles du registre. Elle porte la marque
  `{{A_LIRE}}` et précise que le hook refuse toute écriture, « quelle qu'elle soit », tant que la lecture n'est pas
  faite.
- `avecPiecesALire` (`v2/src/run/aiguillage.ts`) remplace la marque par « ; ici : `chemin`, … », avec les chemins
  absolus de la garde. Sans pièce, la marque s'efface.
- Deux endroits l'appellent avec les pièces mêmes qu'ils donnent au hook : le banc (`lancerBras`,
  `v2/src/bench/bras.ts`) et `cadence run` (`executerRun`, `v2/src/run/run.ts`). L'empreinte du bras est prise
  avant cette substitution et dépend déjà des pièces : elle ne varie donc pas d'un clone à l'autre.

Test : `v2/test/brief-pieces-a-lire-l1015.test.ts`. Il vérifie que la pièce et la norme ajoutée par l'aiguillage sont
nommées au banc, que la pièce est nommée dans `cadence run`, que le bras léger ne reçoit aucune liste et qu'aucune
marque ne reste. Il vérifie aussi l'ordre lecture → registre, y compris après le filtre `briefRegistre`. Sans le
changement de `bras.ts` ou de `run.ts`, les cas correspondants tombent.

Gain attendu : environ 5 s par session du mode complet qui ouvre le registre. C'est peu face aux 312 s d'écart, mais c'est le seul
poste qui ne sert aucune sortie et qui dépend de cadence. Le prochain banc le mesurera : la marque change le brief,
et donc `empreinte_bras`.

## 5. Ce qui n'a pas été changé, et pourquoi

- **Captures Playwright tombées au bout de 30 s (62 s ici).** `page.screenshot` sur une page `file://` reste bloqué
  sur cette machine, alors que `chrome --headless --screenshot` répond en 0,5 s (#43). Les deux bras le subissent.
  C'est à corriger dans l'environnement du banc (Playwright, polices WSL), pas dans le brief. À vérifier avant de
  comparer de nouveau les temps. *Suite (L1021) : la cause est l'affichage de WSLg, ouvert par la couche Vulkan de Mesa
  `device_select`, et non les polices ; `NODEVICE_SELECT=1` est posé pour les sessions du banc, de `cadence run` et
  d'orchestrate ([mesure du 02-12](../mesures/captures-playwright-2026-12-02.md)).*
- **« La suite COMPLÈTE du projet ».** La session a passé environ 9 s à lire la CI pour savoir ce que cela couvre,
  puis a lancé en fond des suites de services dont elle n'a jamais lu le résultat (environ 9 s). Donner la commande
  dans le brief (la porte de `cadence.yaml` pour `cadence run`, `tests` du banc) gagnerait ces 18 s. Mais cela
  touche ce que fait la porte et ce que le juge compte comme « suite du candidat ». C'est une décision à prendre à
  part, sur plus d'un passage.
- **Exploration plus longue que chez A (75 s contre 33 s).** Elle a trouvé `layer-legends.ts`, la légende que A n'a
  pas corrigée. Elle sert donc la sortie 2.

## Annexe : appels de `cadence-run`, étape 1 (modèle / outil, en s)

`#0` 3,0/0,1 lecture de carte et registre · `#1` 0,4/0,1 Read du webp · `#2` 4,7/0,0 **refus** (D-1 avant la norme) ·
`#3` 1,3/0,0 Read de la norme · `#4` 3,8/0,1 D-1 ouverte · `#5`–`#17` exploration (dont `#6` Read d'une image de
Nouveautés, 2,9 s) · `#18`–`#25` pom, `SldRenderTest`, SLD 36 px, `mvn` (5,6 à 7,3 s chacun) · `#26`–`#27` rendus
relus · `#28`–`#33` légende, tests rouges puis verts · `#34` vitest complet 8,8 s · `#35`–`#37` CI · `#38` `ng build`
15,8 s · `#39` suites en fond · `#40` spec temporaire puis Playwright 33,9 s · `#41`–`#42` Playwright 32,3 s · `#43`
chrome headless 0,5 s · `#44`–`#46` capture relue, lettre remontée de 2 px · `#47` norme § 6 · `#48` journaux des
suites (erreur, plus jamais relus) · `#49` README et `mvn` · `#50` mutation · `#51` D-1 livrée et carte · `#52`
vitest complet 11,3 s · `#53` commit · `#54` rapport.
