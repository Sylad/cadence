# Agents de lecture sur Haiku au banc (L1125, A/B)

« Sonnet construit, Haiku cherche, Opus relit » (demande D-62). L'essai : un bras dont les recherches et les audits passent par Haiku,
comparé au bras A actuel sur la séquence courte. On mesure les jetons et le coût par lot (une étape de séquence) et les tests gardés ;
la conformité est celle du verdict du banc. `--advisor` n'existe pas dans Claude Code 2.1.337 : seul le modèle par agent est réglable.

État : l'outillage est posé, **la mesure n'a pas encore été jouée**. Rien n'est adopté.

## Le bras

Un bras déclaré `agents_lecture: true` dans `bras.yaml` reçoit trois choses de plus que les autres :

- **Un hook** `v2/hooks/agents-lecture.mjs` (PreToolUse, `Agent|Task`), ajouté à ceux du fichier de réglages du bras. Il force `haiku` sur
  `Explore`, `web-fetch` et `recherche`, même quand l'appel demande un autre modèle. Il ne décide d'aucune permission.
- **Un agent `recherche`**, en lecture seule (Read, Grep, Glob), donné par `--agents` : l'agent de recherche de la session.
- **Une consigne** après la demande : confier les recherches et les audits à `recherche`, ou à `Explore` pour un balayage large. La session
  lit ses pièces, code et relit.

La session garde son modèle, donc la relecture aussi. `general-purpose` n'est pas forcé : il code et relit autant qu'il lit.

`true` est la seule valeur permise. Toute autre valeur fait refuser `bras.yaml`, avec le nom du bras et la valeur ; avec `vanilla` ou
`temoin` aussi, car ces bras ne reçoivent pas ce hook. `cadence run` ne lit jamais cette clé.

`v2/scripts/agents-lecture.mjs` et le hook entrent dans l'empreinte du banc et dans le contrôle des changements non commités. `bench
bilan` retrouve toujours le commit des empreintes calculées avant L1125.

## Ce qui est mesuré

Chaque bras, A compris, relève ses agents dans `mesure.agents` : par type d'agent, le nombre d'appels et le modèle réellement servi, lu dans
le champ `tool_use_result.resolvedModel` du flux de Claude Code. Sans ce champ, le modèle est « inconnu », jamais celui que l'appel demandait.

Le rapport de séquence a une section « Agents de lecture sur Haiku (L1125) » dès qu'un des deux bras force ses agents : jetons, coût,
tests disparus et affaiblis par étape, puis les agents vus.

La conformité n'a pas de règle propre à ce script : la décision lit, dans le verdict que le banc écrit dans chaque rapport
(`verdict.criteres`, calculé par `verdictSequence`), les critères « régressions » et « sorties attendues vérifiées » ([banc](banc.md)).
« régressions » se lit à chaque répétition. « sorties attendues vérifiées » se lit là où le banc l'a jugé au cumul des répétitions, donc
dans le rapport de la dernière ; la valeur indicative d'une répétition seule ne compte pas. Une perte du bras forcé à une étape où la
référence échoue déjà compte donc comme ailleurs : les critères portent sur toute la séquence, pas sur chaque étape.

Une sortie dont un témoin de calibrage est en défaut (L1089), ou « incertaine » pour les deux bras, est hors compte, comme au verdict : son
« non » n'est pas une perte, son « incertain » n'est pas un trou. La section du rapport nomme les sorties au témoin en défaut. Quand le banc
dit son critère « non mesuré » (sortie « incertaine » pour un seul bras, aucune sortie mesurable sur tout le passage, sorties différentes
d'une répétition à l'autre), la décision est INCONNU, pas RETIRER.

Les deux critères tenus ne suffisent pas à adopter un passage rouge : si le verdict d'une répétition a un autre critère bloquant rouge
(bras en échec, build, juge final…), la décision est INCONNU et nomme ces critères.

## Jouer la mesure

1. Dans `bras.yaml`, à la racine du banc, recopier l'entrée de `A` sous le nom `A-lecture-haiku` et y ajouter seulement `agents_lecture: true`.
2. Lancer `cadence2 bench sequence aether-b68-court --candidat A-lecture-haiku --reference A --repetitions 2`.
3. Jouer, depuis la racine du banc, la commande donnée en bas de la section du rapport. Elle lit toutes les répétitions du passage et
   rend la décision.

| Décision | Quand | Suite |
|---|---|---|
| ADOPTER (code 0) | « régressions » et « sorties attendues vérifiées » sont tenus au verdict du banc, aucun test disparu ni affaibli de plus, et le coût baisse à chaque répétition | poser `gardes: { modeleAgents: on }` ([gardes](../gardes.md)) |
| RETIRER (code 0) | tout est mesuré, et un des deux critères n'est pas tenu, un test de plus a disparu ou a été affaibli, ou aucune répétition ne coûte moins | retirer le bras, la clé, le hook, le script et cette page |
| INCONNU (code 2) | une mesure manque (même si une perte est vue ailleurs), un rapport sans verdict du banc, un verdict rendu avec le bras forcé pour référence, aucun rapport qui juge les sorties au cumul (séquence sans sorties attendues comprise), une sortie non jugée ou « incertaine » pour un seul bras, aucune sortie attendue mesurable sur le passage, des sorties différentes d'une répétition à l'autre, un verdict rouge sur un autre critère bloquant alors que le coût baisse, une seule répétition, répétitions contradictoires sur le coût, aucun agent de lecture lancé, ou un agent forcé vu sur un autre modèle | ni l'un ni l'autre : corriger la cause, rejouer |

La commande refuse aussi (code 2) un passage dont une répétition prévue n'a pas de rapport, et nomme les répétitions absentes.

## Limites

- L'effet mesuré est celui de l'ensemble : consigne, agent `recherche` et modèle. Un bras A qui ne lance aucun agent ne permet pas de les séparer.
- La garde `gardes.modeleAgents` est plus faible que le bras : elle laisse un modèle donné par l'appel, sa table par défaut ne connaît pas
  `recherche`, et elle met aussi `Plan` sur Sonnet. Elle n'apporte ni l'agent ni la consigne.
- Le forçage de `web-fetch` est testé sur le hook, pas observé dans une vraie session ; `Explore` et `recherche` l'ont été (Claude Code 2.1.358).
- Deux répétitions ne séparent pas un petit écart du bruit : regarder l'écart de coût avant d'adopter.

Tests : `v2/test/agents-lecture-l1125.test.ts`.
