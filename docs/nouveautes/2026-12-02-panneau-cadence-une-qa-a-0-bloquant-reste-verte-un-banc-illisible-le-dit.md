---
title: "Panneau cadence : une QA « 0 bloquant » reste verte, un banc illisible le dit"
date: 2026-12-02
created: 2026-12-02T18:01+01:00
lots: [L888]
captures:
  - { file: captures/l888-banc-illisible.png, alt: "Panneau Cadence dont la lecture du banc a échoué : sous « Bloquants · 0 », la ligne rouge « ⚠ lecture impossible : banc (code 1 : TimeoutError: historique.jsonl) » à la place de « Rien ne bloque » ; au-dessus « À toi » et « En cours », en dessous « En fond » et « Livré aujourd'hui ». Rendu de l'arbre que dessine le mod, sur des données d'essai." }
---
Dans le panneau Cadence (`/hud panneau`), une note de QA qui dit « conforme, 0 bloquant », « aucun bloquant » ou « 0 non bloquant » compte désormais comme conforme : le lot livré s'affiche « QA conforme » dans **Livré aujourd'hui**, son étape QA est verte et il n'attend plus de correction. Une note qui compte au moins un bloquant (« 2 bloquants »), qui dit « bloquant » sans nombre ou « non conforme » reste rouge.

Quand le banc ne peut pas être lu (lecture trop longue, erreur, fichier illisible), la section **Bloquants** le dit sur une ligne rouge, « lecture impossible : banc (…) », au lieu d'afficher « Rien ne bloque ». La ligne disparaît dès que la lecture suivante réussit.
