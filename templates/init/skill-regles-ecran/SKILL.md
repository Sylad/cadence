---
name: regles-ecran
description: Interface rules to load BEFORE coding or changing a screen (page, component, journey) — layout on phone and large screen, states (loading, empty, error), keyboard and contrast, text and numbers — and the checks to run before saying a screen is done. Triggers — writing or changing UI code, "nouvel écran", "page", "composant", before saying « fini » on a visible lot.
---

# Règles d'écran — avant de coder, et avant de dire « fini »

Charge ces règles avant d'écrire le code d'un écran ; joue leurs contrôles avant de le dire fini. Un contrôle qui ne passe pas
se corrige ou se nomme dans le rapport (« non vérifié : … »), jamais en silence.

## Avant de coder

- **Deux largeurs.** L'écran se pense à 390 px (téléphone) et à 1440 px (grand écran) : aucune barre de défilement horizontale,
  aucune cible tactile sous 44 × 44 px, aucune colonne écrasée sous 280 px.
- **Les états.** Chargement, vide, erreur et rempli sont prévus avant le code ; un état vide dit pourquoi et quoi faire,
  une erreur dit ce qui a échoué et comment réessayer.
- **Ce que l'utilisateur doit trouver.** Une phrase par écran : la tâche principale, visible sans défiler à 390 px.
- **Texte et nombres.** Une unité à chaque valeur ; les nombres alignés à droite dans une table ; dates au format du public.

## Contrôles avant « fini »

1. Capture à 390 px et à 1440 px, regardée : rien ne déborde, rien ne se chevauche.
2. Les quatre états affichés au moins une fois (données simulées si besoin), capturés.
3. Clavier : chaque action se fait au clavier, le focus se voit, l'ordre de tabulation suit la lecture.
4. Contraste : texte ≥ 4,5:1 (3:1 pour un grand texte) ; aucune information portée par la seule couleur.
5. Console du navigateur sans erreur ; aucun appel réseau en échec sur le chemin principal.
6. Libellés : chaque champ a son étiquette, chaque icône seule a un nom accessible.
