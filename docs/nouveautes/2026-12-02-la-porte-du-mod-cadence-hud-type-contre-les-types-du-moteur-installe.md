---
title: "La porte du mod cadence-hud vérifie le typage contre les types du Claude Code installé"
date: 2026-12-02
created: 2026-12-02T19:12+01:00
lots: [L888]
captures: []
nocapture: rien ne change à l'écran ; le changement porte sur la vérification du mod (porte), lue en sortie de commande
---
La porte du mod `cadence-hud` (`node scripts/porte-mod.mjs`, jouée par la suite de tests) ne rend plus de faux rouges de typage quand le dossier du mod garde des types écrits par une version plus ancienne de Claude Code : elle les remplace par ceux de la copie que Claude Code a chargée, quand ceux-ci sont plus récents. Des types locaux de même version ou plus récents restent en place.

Sa sortie dit désormais avec quels types elle a vérifié, par exemple `types du mod (copiés) : écrits par Claude Code 2.1.332`, pour qu'une erreur de typage se lise contre le bon moteur.

Le panneau Cadence (`/hud panneau`) ne change pas : le détail d'une décision reste coupé à deux lignes, et la forme réduite du panneau dans l'application reste une ligne de comptes.
