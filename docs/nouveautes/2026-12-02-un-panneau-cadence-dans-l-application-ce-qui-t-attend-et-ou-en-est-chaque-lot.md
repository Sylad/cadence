---
title: "Un panneau cadence dans l'application : ce qui t'attend et où en est chaque lot"
date: 2026-12-02
created: 2026-12-02T16:42+01:00
lots: [L888]
captures:
  - { file: captures/l888-panneau-cadence.png, alt: "Panneau Cadence : en tête « 11 h 25 · 2 créneaux pris sur 3 », puis « À toi · 3 » avec trois cartes encadrées (répondre à la question du run de L888, poser le verdict UX de UXW-41, décider de L122) et leurs boutons ; « En cours · 2 lots » avec la chaîne Run, Porte, Code, UX, Livraison, QA de chaque lot et « Attend : 2 revues (passe 2) depuis 11 h 05 · livrable 7108df7 » ; le banc en cours qui retient 2.0.19 et 15 lots ; les sources en fond ; les lots livrés aujourd'hui avec leur QA. Rendu de l'arbre que dessine le mod, sur des données d'essai." }
---
`/hud panneau` ouvre un panneau Cadence à côté de la conversation, dans l'application de bureau (le terminal l'affiche aussi). La même commande le ferme.

En tête, l'heure de la dernière lecture et les créneaux pris sur le plafond.

**À toi** vient en premier : chaque décision qui t'attend, encadrée et marquée d'une main, avec son projet, son lot et depuis quand. On y trouve la question posée par un run, un run rendu (échec, conflit, porte rouge…), le verdict UX d'un lot visible une fois son run intégré, une livraison en échec et un lot « à décider ». Les boutons (Répondre, Valider, Commenter, Décider) écrivent un brouillon dans la saisie ; rien n'est envoyé sans toi. Quand rien n'attend, une seule ligne : « Rien ne t'attend ».

**En cours** montre chaque lot qu'un `cadence run` a joué et qui n'est pas encore livré : son coût, sa durée, puis sa chaîne sur six étapes (Run, Porte, Code, UX, Livraison, QA). Chaque étape a une icône et un mot : fait, en cours (sur fond d'accent), à venir, rouge ou sans objet (barré). Sous la chaîne, ce que le lot attend, depuis quand, et le sha à livrer.

**Bloquants** montre le banc en cours, ou le dernier banc rouge, avec ce qu'il retient (la version et les lots non publiés) et son heure de début. **En fond** montre les sources déclarées sous `hud.fond` dans `cadence.yaml` (veille, boîte…), avec leur dernière ligne. **Livré aujourd'hui** montre les lots livrés dans la journée et l'état de leur QA : conforme, non conforme ou à faire. La QA se lit dans la dernière note du lot qui commence par « QA ».

Le panneau se relit toutes les 5 secondes tant qu'il est ouvert, et ne lit rien une fois fermé. Une source illisible le dit sur sa section (« lecture impossible : … ») au lieu de laisser une section vide.
