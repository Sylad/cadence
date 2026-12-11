---
title: "Salle des machines : une ligne de journal écrite en retard ne fait plus disparaître les autres"
date: 2026-12-11
created: 2026-12-11T19:27+01:00
lots: [L1126]
nocapture: "la correction se voit à ce qui ne disparaît plus (lignes du fil, compteurs, projets de l'océan) ; l'écran lui-même ne change pas"
---
Dans un journal lu par la salle des machines, une ligne `HH:MM` écrite en retard ou dans le désordre (« 14:15 » après « 14:30 », par une machine dont l'horloge retarde) ne change plus le jour des lignes voisines. Avant, elle pouvait les faire passer pour des lignes d'hier ou de demain : elles sortaient du fil, de « Lancés aujourd'hui » et des étapes du run.

Chaque ligne est maintenant datée seule :

- sous une ligne de date (`2026-12-11`, seule sur sa ligne), elle est de ce jour, jusqu'à la ligne de date suivante ;
- sans ligne de date, elle est du jour où le fichier a été modifié pour la dernière fois si son heure n'est pas après cette modification (à dix minutes près), sinon de la veille.

Deux limites restent. Sans ligne de date, dans un journal gardé plusieurs jours, une ligne d'un jour passé dont l'heure n'est pas après celle du fichier est lue comme du jour du fichier. Avec des lignes de date, une ligne écrite après minuit sous la date de la veille reste de la veille. Dans un journal que tu gardes plus d'un jour, écris une ligne de date au début de chaque journée.

Autre correction : quand le `cadence.yaml` du dossier des projets est lu pendant qu'on l'écrit, les projets ne sortent plus de l'océan ni de « N projets » pendant dix secondes. Un projet créé apparaît toujours en une dizaine de secondes ; un projet retiré, ou un ordre changé, est pris à la relecture suivante, une vingtaine de secondes après.
