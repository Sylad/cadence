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

Chaque autre critère bloquant rouge du verdict (fuite, juge final, questions, pièces lues avant le code, pentes, temps total, build…) est
comparé d'un bras à l'autre, sur les champs du rapport et non sur le texte du critère, car plusieurs ne jugent que le candidat :

- le bras forcé fait au moins aussi bien que la référence, même si les deux sont rouges : neutre. Le bras `A` n'a lu toutes ses pièces
  avant le code dans aucun rapport réel : sa copie exacte, moins chère, est adoptée malgré ce rouge, que la décision nomme ;
- le bras forcé fait moins bien : RETIRER, le critère nommé ;
- la valeur est absente ou illisible chez l'un des deux bras, la session du bras forcé est en échec (tuée, sans commit…) ou son build a
  échoué, le critère juge le passage et non un bras (un réglage utilisateur changé n'est pas le fait du bras qui jouait), ou la décision
  ne connaît pas ce critère : INCONNU, qui dit laquelle de ces causes et chez quel bras ;
- un défaut de la seule référence ne pénalise pas le bras forcé. Une session de la référence en échec n'a pas son coût complet : si le
  coût ne baisse pas à chaque répétition, il ne se compare pas, et la décision est INCONNU ; s'il baisse, le critère est nommé avec ADOPTER.

## Jouer la mesure

1. Dans `bras.yaml`, à la racine du banc, recopier l'entrée de `A` sous le nom `A-lecture-haiku` et y ajouter seulement `agents_lecture: true`.
2. Lancer `cadence2 bench sequence aether-b68-court --candidat A-lecture-haiku --reference A --repetitions 2`.
3. Jouer, depuis la racine du banc, la commande donnée en bas de la section du rapport. Elle lit toutes les répétitions du passage et
   rend la décision.

| Décision | Quand | Suite |
|---|---|---|
| ADOPTER (code 0) | « régressions » et « sorties attendues vérifiées » sont tenus au verdict du banc, aucun test disparu ni affaibli de plus, le bras forcé fait au moins aussi bien que la référence à chaque autre critère bloquant rouge, et le coût baisse à chaque répétition | poser `gardes: { modeleAgents: on }` ([gardes](../gardes.md)) |
| RETIRER (code 0) | tout est mesuré, et un des deux critères n'est pas tenu, un test de plus a disparu ou a été affaibli, le bras forcé fait moins bien que la référence à un autre critère bloquant, ou aucune répétition ne coûte moins | retirer le bras, la clé, le hook, le script et cette page |
| INCONNU (code 2) | une mesure manque (même si une perte est vue ailleurs), un rapport sans verdict du banc, un verdict rendu avec le bras forcé pour référence, aucun rapport qui juge les sorties au cumul (séquence sans sorties attendues comprise), une sortie non jugée ou « incertaine » pour un seul bras, aucune sortie attendue mesurable sur le passage, des sorties différentes d'une répétition à l'autre, un autre critère bloquant rouge qui ne se compare pas (valeur absente ou illisible chez un bras, session en échec ou build échoué chez le bras forcé, critère du passage comme les réglages utilisateur, critère inconnu de la décision), une référence en échec sans baisse du coût à chaque répétition, une seule répétition, répétitions contradictoires sur le coût, aucun agent de lecture lancé, ou un agent forcé vu sur un autre modèle | ni l'un ni l'autre : corriger la cause, rejouer |

La commande refuse aussi (code 2) un passage dont une répétition prévue n'a pas de rapport, et nomme les répétitions absentes.

## Limites

- L'effet mesuré est celui de l'ensemble : consigne, agent `recherche` et modèle. Un bras A qui ne lance aucun agent ne permet pas de les séparer.
- La garde `gardes.modeleAgents` est plus faible que le bras : elle laisse un modèle donné par l'appel, sa table par défaut ne connaît pas
  `recherche`, et elle met aussi `Plan` sur Sonnet. Elle n'apporte ni l'agent ni la consigne.
- Le forçage de `web-fetch` est testé sur le hook, pas observé dans une vraie session ; `Explore` et `recherche` l'ont été (Claude Code 2.1.358).
- Deux répétitions ne séparent pas un petit écart du bruit : regarder l'écart de coût avant d'adopter.

Tests : `v2/test/agents-lecture-l1125.test.ts`.
