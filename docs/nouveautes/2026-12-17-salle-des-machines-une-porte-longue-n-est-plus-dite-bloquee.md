---
title: "Salle des machines : une porte qui dure n'est plus dite « bloqué »"
date: 2026-12-17
created: 2026-12-17T13:18+01:00
lots: [L1208]
captures:
  - { file: captures/l1208-salle-porte-en-cours.png, alt: "Salle des machines sur des données de démonstration : deux runs sans signe de vie depuis 25 min. Celui en session est rouge, « bloqué depuis 25 min » ; celui dans sa porte vole en ambre, « porte en cours depuis 26 min »." }
---
Un run dont la porte tourne (compilation et suite de tests) ne donne aucun signe de vie tant que ses commandes travaillent : sur une machine chargée, plus de 20 minutes. La salle des machines le disait alors « bloqué depuis 20 min » en rouge, alors que son processus était vivant.

Désormais, un run vivant dans sa porte reste en vol. Au-delà de 20 minutes sans signe de vie, son étiquette dit « porte en cours depuis N min », compté depuis sa dernière entrée dans la porte.

Il passe « bloqué » dans deux cas :

- 90 minutes sans aucun signe de vie, le délai donné aux commandes de la porte ; la raison le dit (« porte sans événement depuis 90 min (délai de ses commandes : 90 min) ») et le fil de bord date le blocage à ce délai ;
- son processus meurt : il est « bloqué » aussitôt, comme avant.

Hors de la porte (session, revue, intégration), rien ne change : 20 minutes sans signe de vie (ou la valeur de `salle.bloqueApres`) et le run est « bloqué ».
