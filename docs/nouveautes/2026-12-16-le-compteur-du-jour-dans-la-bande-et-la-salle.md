---
title: "Le compteur du jour dans la bande et dans la salle des machines"
date: 2026-12-16
created: 2026-12-16T15:50+01:00
lots: [L1186]
---
La bande de cadence-hud et l'en-tête de la salle des machines montrent désormais le bilan du jour de ton dossier : `aujourd'hui : livrés 2 · clos 5 · poussés 3 · en correction 1`. Quand des lots conformes attendent encore un push, la ligne ajoute `conformes en attente de push : 2`.

- **Livrés** compte les lots que `cadence deliver` a livrés aujourd'hui.
- **Clos** compte les lots terminés depuis minuit.
- **Poussés** compte les lots clos du jour dont le travail est sur la branche distante. Cadence lit la branche distante telle que ton dernier fetch l'a laissée. Un push fait depuis une autre machine apparaît après ton prochain fetch.
- **En correction** compte les lots ouverts dont la dernière revue est non conforme.

`cadence lead jour` imprime la même ligne, puis le détail de chaque projet. Un projet au plan illisible le dit au lieu de compter zéro.

La salle note aussi chaque ouverture de sa page dans un journal local. `cadence salle --ouvertures` en donne le compte par jour, pour savoir si tu t'en sers.
