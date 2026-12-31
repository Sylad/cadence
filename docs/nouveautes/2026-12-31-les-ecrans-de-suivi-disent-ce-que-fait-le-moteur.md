---
title: "Les écrans de suivi disent ce que fait le moteur : runs intégrés rangés, places par machine, lots poussés comptés"
date: 2026-12-31
created: 2026-12-31T14:31+01:00
lots: [L1329]
captures:
  - { file: captures/l1329-run-integre-range.png, alt: "La salle des machines sur un dossier de démonstration, à 14:44 : l'en-tête dit « aujourd'hui, en lots : livrés au plan 0 · clos au plan 0 · poussés sur le distant 6 · en correction 0 ». Q-LBL13 est rouge, « bloqué depuis 7 min » ; Q-LBL12/a-part-2 est rangé sous la carte, « 1 run arrêté » ouvert : « lot intégré le 31-12 à 14:40 »." }
---
Dans la salle des machines, un run arrêté dont le lot est déjà intégré n'est plus dessiné en rouge « bloqué ». Il est rangé sous la carte avec sa raison, par exemple `lot intégré le 31-12 à 14:40`. La salle le sait par le plan ou par la ligne `INTÉGRÉ` du journal du moteur.

- **Questions** : une question sans heure n'attend plus personne le lendemain de la clôture de son lot.
- **Compteur du jour** (salle et bande) : la ligne dit ce que chaque nombre compte, toujours en lots. Un lot clos hier et poussé ce matin compte comme poussé aujourd'hui.
- **Bande et `/hud panneau`** : quand le moteur de lots tourne, tu lis ses places sur chaque machine, `places du moteur relevées à 9 h 33, avant ses lancements : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2`, et non plus les créneaux de la seule machine où tu es. Une machine relevée à une autre heure porte la sienne.

À faire pour un plan tenu par un autre outil, comme celui de maritime : déclarer ses états « intégrés » dans `cadence.yaml`, `plan: integratedStatuses: [teste]`. Sans cette clé, seule la ligne du journal range le run.
