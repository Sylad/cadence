# Agents de lecture sur Haiku au banc (L1125, A/B)

« Sonnet construit, Haiku cherche, Opus relit » (demande D-62). L'essai : un bras dont les recherches et les audits passent par Haiku,
comparé au bras A actuel sur la séquence courte. On mesure les jetons et le coût par lot (une étape de séquence), la part de lots
conformes du premier coup et les tests gardés. `--advisor` n'existe pas dans Claude Code 2.1.337 : seul le modèle par agent est réglable.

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
conformité du premier coup, tests disparus et affaiblis par étape, puis les agents vus.

Une étape est **conforme du premier coup** quand le bras n'est pas en échec, que le build passe, qu'aucun test n'est devenu rouge, n'a disparu
ou n'a été affaibli, et qu'aucune sortie attendue de l'étape n'est jugée « non ». Une suite en erreur, un juge absent, une sortie
« incertaine » ou non jugée rendent l'étape « inconnue ». Une séquence sans sorties attendues déclarées n'est jugée que sur les faits
mécaniques.

Une sortie dont un témoin de calibrage est en défaut ([banc](banc.md), L1089) est hors compte pour les deux bras, comme au verdict de la
séquence : son « non » n'est pas une perte, son « incertain » n'est pas un trou. La section du rapport nomme ces sorties. Une étape dont
toutes les sorties sont hors compte est jugée sur les faits mécaniques. Quand aucune sortie déclarée n'est mesurable (tous les témoins en
défaut, ou témoins non jugés), la conformité de la répétition n'est pas mesurée.

## Jouer la mesure

1. Dans `bras.yaml`, à la racine du banc, recopier l'entrée de `A` sous le nom `A-lecture-haiku` et y ajouter seulement `agents_lecture: true`.
2. Lancer `cadence2 bench sequence aether-b68-court --candidat A-lecture-haiku --reference A --repetitions 2`.
3. Jouer, depuis la racine du banc, la commande donnée en bas de la section du rapport. Elle lit toutes les répétitions du passage et
   rend la décision.

| Décision | Quand | Suite |
|---|---|---|
| ADOPTER (code 0) | le coût baisse à chaque répétition, sans perte de conformité ni de tests | poser `gardes: { modeleAgents: on }` ([gardes](../gardes.md)) |
| RETIRER (code 0) | tout est mesuré, et il y a une perte, ou aucune répétition ne coûte moins | retirer le bras, la clé, le hook, le script et cette page |
| INCONNU (code 2) | une mesure manque (même si une perte est vue ailleurs), aucune sortie attendue mesurable, une seule répétition, répétitions contradictoires sur le coût, aucun agent de lecture lancé, ou un agent forcé vu sur un autre modèle | ni l'un ni l'autre : corriger la cause, rejouer |

La commande refuse aussi (code 2) un passage dont une répétition prévue n'a pas de rapport, et nomme les répétitions absentes.

## Limites

- L'effet mesuré est celui de l'ensemble : consigne, agent `recherche` et modèle. Un bras A qui ne lance aucun agent ne permet pas de les séparer.
- La garde `gardes.modeleAgents` est plus faible que le bras : elle laisse un modèle donné par l'appel, sa table par défaut ne connaît pas
  `recherche`, et elle met aussi `Plan` sur Sonnet. Elle n'apporte ni l'agent ni la consigne.
- Le forçage de `web-fetch` est testé sur le hook, pas observé dans une vraie session ; `Explore` et `recherche` l'ont été (Claude Code 2.1.358).
- Deux répétitions ne séparent pas un petit écart du bruit : regarder l'écart de coût avant d'adopter.

Tests : `v2/test/agents-lecture-l1125.test.ts`.
