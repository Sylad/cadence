---
title: "Salle des machines : les chiffres et les runs affichés sont ceux du moment"
date: 2026-12-30
created: 2026-12-30T16:15+01:00
lots: [L1297]
captures:
  - { file: captures/l1297-affichages-salle.png, alt: "La salle d'un dossier de démonstration : 2 runs en vol, 2 intégrés seuls, aucune icône de question ; sur la carte, deux avions, atlas-web:L144 (vert) et warhammer40k:L77 (orange, à la porte), leurs noms entiers ; dessous, la ligne « 10 runs arrêtés »." }
---
Cinq affichages de la salle des machines étaient faux. Ils sont corrigés, sans changement de mise en page.

- **Runs bloqués.** Un run arrêté depuis plus de 12 h, sans processus, n'est plus en rouge sur la carte. Il est dans la ligne « runs arrêtés ».
- **Questions.** L'icône « ? N » ne compte plus une question dont le lot a été relancé ou clos depuis (clos le jour même de la question : à partir du lendemain), ni une question de plus de 14 jours, même quand sa machine est éteinte ou n'est plus lue. Sous le ciel, la commande proposée pour un run est une commande que `cadence run` accepte.
- **Intégrés seuls.** Le compteur ne prend que les intégrations sur la branche principale. Un run reporté sur la branche de son lot n'y est plus.
- **Places.** Le nombre de places d'une machine est celui que le moteur utilise, lu dans son relevé : 4 pour dark-blue et 2 pour mini-blue le 30-12, au lieu de 2 et 1.
- **Noms.** Un nom de lot coupé par un avion voisin (« wa… ») est affiché en entier quand la place existe à côté.
