---
title: "La salle des machines montre où est chaque lot, du reste à faire à l'entrée"
date: 2027-01-02
created: 2027-01-02T11:46+01:00
lots: [L1349]
captures:
  - { file: captures/l1349-salle-neuve.png, alt: "La page neuve de la salle sur un jeu de démonstration, à 18 h 00 : « Ça coince, 1 machine muette, le reste avance », 6 entrées à regarder, 13 lots à faire. Trois rivières, une par machine (nord, sud, est en rouge, muette depuis 12 h 58), portent les lots en Code et en Tests ; elles se jettent dans Relecture, Correction et Entrée, où B35 est raté et le barrage fermé." }
---
Une page neuve s'ouvre à côté de l'ancienne, à l'adresse de `cadence salle` suivie de `neuve/` : `http://127.0.0.1:4317/neuve/`. Elle répond à une question : où en est chaque lot ?

- **Le trajet** : « À faire » alimente une rivière par machine. Chaque lot y a sa carte, dans Code puis dans Tests, et passe ensuite en Relecture, en Correction ou à l'Entrée.
- **À regarder** : ce qui attend un geste est écrit sur place, avec le texte de chaque question. Ce qui ne tient pas est compté : « et 2 autres », ou « Tout lire » pour une longue question, ouvre tout en entier.
- **Une machine muette** passe en rouge, avec l'heure de sa dernière réponse.
- **Page coupée** : après 20 s sans nouvelles du serveur, elle dit « Coupé depuis 13 h 03 », garde les dernières données et se rebranche seule.
- **Mouvement** : un bouton l'arrête, et la page s'en souvient.

Elle tient sans défiler à partir de 1920 × 900 et se lit jusqu'à 320 px de large. Il manque encore l'histoire d'un lot, la journée des machines et les chiffres du jour : leur place reste vide sur un grand écran, et l'ancienne page, toujours à la même adresse, les donne. Les barres de durée apparaîtront quand le serveur saura calculer la moyenne de chaque étape.
