---
title: "Le README montre la salle des machines en mouvement"
date: 2026-12-10
created: 2026-12-10T15:48+01:00
lots: [L1126]
captures:
  - { file: captures/l1126-readme-gif-salle.png, alt: "Dernière image du GIF du README : la salle des machines sur deux machines, laptop et workstation ; en tête 0 run en vol, 1 bloqué, 3 intégrés aujourd'hui ; un bandeau rouge « BLOQUÉ » pour docs-site:L4 (porte rouge, corrections épuisées) ; sur la carte, l'appareil rouge de docs-site:L4 sur la balise Porte et les éclairs magenta d'api-gateway:L7 et data-pipeline:L31 sur Intégré." }
---
La page d'accueil de cadence (le README) montre maintenant la salle des machines en mouvement : un GIF de 28 secondes, sous la ligne qui présente `cadence salle`.

On y voit deux machines, laptop et workstation, pendant quatre vrais `cadence run`. Chaque appareil avance de balise en balise quand son run entre dans une étape. Un run dont la porte reste rouge passe au rouge, avec son bandeau « BLOQUÉ ». Chaque intégration fait un éclair magenta sur « Intégré ».

Qui a demandé moins de mouvement à son système voit une image fixe à la place. docs/salle.md dit comment le GIF a été tourné.
