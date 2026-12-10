---
title: "La salle des machines : tes runs en vol sur chaque machine, en direct"
date: 2026-12-10
created: 2026-12-10T12:02+01:00
lots: [L1126]
captures:
  - { file: captures/l1126-salle-des-machines.png, alt: "Salle des machines à 1440 px, sur des données d'essai : en tête 3 runs en vol, 2 bloqués, 1 attend une réponse, 1 intégré aujourd'hui ; deux bandeaux rouges « BLOQUÉ » (site-vitrine:T-3 sur portable et atlas-web:L212 sur tour, depuis 38 min, porte rouge, corrections épuisées) ; la carte des routes de trois machines (portable, tour, ci-runner) avec leurs balises Pré-lecture, Lancé, Session, Porte, Revue, Intégré, un appareil par run, un éclair magenta sur Intégré ; dessous la vue « À bord de site-vitrine:T-3 » avec ses cases et son journal horodaté." }
---
`cadence salle` ouvre une page locale, la salle des machines, qui montre en direct ce qui tourne sur chacune de tes machines.

Chaque machine a sa route, jalonnée des étapes des runs : Lancé, Session, Porte, Intégré (sauf pour un run lancé sans intégration), plus Maquette ou Revue quand un run en a. Chaque run est un appareil posé sur la balise de son étape. Il avance quand son étape change, un éclair marque chaque intégration, et une ligne neuve entre au fil de bord. Sans événement, rien ne bouge.

Un run bloqué se voit au premier coup d'œil : un bandeau rouge sous le titre, avec depuis quand et pourquoi, la case « bloqué » en rouge, et un appareil rouge sur la carte. Un run compte comme bloqué sur une porte rouge sans correction restante, un conflit, une intégration refusée, un échec, un processus arrêté, ou 20 minutes sans aucun signe de vie. Un run qui attend ta réponse est en ambre.

Un clic sur un appareil ouvre la vue « À bord » : la chaîne du run en cases, avec l'heure de chaque étape, et son journal. L'échelle des projets les range dans l'ordre `priority:`, avec leurs commits des 30 derniers jours et ce qui vole ou s'est intégré aujourd'hui.

Sans configuration, la salle montre ta machine seule, avec les runs du dossier et des projets du dossier parent. Les autres machines (par ssh, par un fichier ou par une commande) et des journaux en plus se déclarent sous `salle:` dans `cadence.yaml` (docs/salle.md). La page ne charge rien du réseau. Sur téléphone, chaque machine devient une carte avec un run par ligne.
