---
title: "/hud lots : déplier un projet ne le cache plus, et les barres des projets clos restent à l'écran"
date: 2026-12-17
created: 2026-12-17T12:15+01:00
lots: [L1205]
captures: [captures/l1205-hud-lots-barres.png]
---
Deux corrections dans le panneau `/hud lots` quand il manque de hauteur.

- **Déplier un projet ne le fait plus disparaître.** Avant, déplier deux projets dans un panneau court pouvait faire disparaître le second de l'arbre au profit de l'ordre des projets. Désormais, l'ordre des projets ne s'affiche que si chaque projet que vous avez déplié garde un de ses lots.
- **Les barres des projets clos restent visibles.** Avec quatorze projets clos et un projet aux lots ouverts dans un panneau de 18 lignes, le panneau affichait seulement `Pas la place de montrer un lot`. Il montre maintenant les quinze barres. Les lots qui n'ont pas de place sont comptés en bas : `… +3 lots de plus`. Quand aucun lot ne tient, `Pas la place de montrer un lot` s'affiche sous les barres au lieu de les remplacer.

La capture reconstitue les lignes que le panneau dessine dans ce cas.
