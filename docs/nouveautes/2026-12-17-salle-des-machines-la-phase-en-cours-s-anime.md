---
title: "Salle des machines : la phase en cours s'anime dans « À bord »"
date: 2026-12-17
created: 2026-12-17T14:49+01:00
lots: [L1210]
captures:
  - { file: captures/l1210-salle-rayures-phase-en-cours.png, alt: "« À bord » sur des données de démonstration : Moteur fait (barre pleine), Session en cours (barre rayée verte, « en cours · 34 min »), les autres phases en attente (barre vide)." }
---
Dans « À bord », la barre rayée de la phase en cours défile désormais lentement vers la droite, un motif toutes les 1,5 seconde, en boucle continue : la relecture de la page toutes les 5 secondes ne la fait pas repartir de zéro.

Seule la phase en cours bouge : une phase faite (barre pleine), rouge ou en attente reste immobile.

Les rayures restent immobiles :

- quand le système demande de réduire les animations (`prefers-reduced-motion`) ;
- quand la machine du run n'est plus lue : la case dit « en cours à la dernière lecture », rien ne court.
