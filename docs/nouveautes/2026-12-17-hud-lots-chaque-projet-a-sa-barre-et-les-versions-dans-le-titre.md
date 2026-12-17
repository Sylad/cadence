---
title: "/hud lots : chaque projet a sa barre, alignée, et le titre dit les versions"
date: 2026-12-17
created: 2026-12-17T09:27+01:00
lots: [L1171]
nocapture: "le rendu du panneau ne se capture qu'en ouvrant /hud lots dans Claude Code sur un dossier réel, ce que la session du lot ne peut pas faire ; les tests du mod vérifient le dessin sur le terminal, l'app de bureau et le mobile (largeurs des boîtes, lignes de barre, versions)"
---
Dans `/hud lots`, chaque projet du dossier a maintenant sa ligne et sa barre d'avancement, y compris un projet dont tous les lots sont clos. Ce projet affiche une barre pleine et `tous clos`.

- **L'ordre des projets revient** dans un dossier qui compte beaucoup de projets. Il passe après l'arbre des lots. Le détail des livraisons et du banc se replie en une ligne pour lui laisser la place. Il n'apparaît que si l'arbre garde tous ses lots en cours : déplier un projet ne fait plus disparaître ses lots.
- **Sans la place pour l'ordre**, chaque projet a sa ligne dans l'arbre, sur le terminal comme sur mobile. Les barres commencent toutes à la même colonne, quelle que soit la longueur du nom. Un projet fini qui n'a pas tenu est compté : `+2 projets tous clos non affichés`.
- **La ligne de titre dit les versions** : celle du mod, puis celle de `cadence` et le sha court de la version en service, par exemple `cadence-hud 0.9.1 · cadence 3.2.1 (a1b2c3d)`. Elle affiche `(hors service)` quand le `cadence` du `PATH` n'est pas celui en service, et `?` pour ce qui n'a pas pu être lu.
