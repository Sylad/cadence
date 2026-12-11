---
title: "Salle des machines : la page s'arrête quand le serveur est perdu, et cinq corrections"
date: 2026-12-11
created: 2026-12-11T18:36+01:00
lots: [L1126]
captures:
  - { file: captures/l1126-salle-connexion-perdue.png, alt: "Salle des machines à 1440 px, sur des données de démonstration, serveur arrêté : le ciel, « À bord », le fil et l'océan montrent le dernier état reçu ; en bas à droite, un bandeau ambre en pointillés dit « Connexion au serveur perdue à 18:49:00 (cadence salle arrêté ?) : la page reste à cet instant, les avions et les durées n'avancent plus. Nouvel essai en cours… »." }
---
Quand la salle des machines perd son serveur alors qu'elle est déjà affichée (`cadence salle` arrêté, machine en veille), la page s'arrête à cet instant. Les avions ne glissent plus et les durées ne montent plus ; les compteurs sont ceux de la dernière vue reçue. Un bandeau ambre, en bas à droite, donne l'heure de la coupure à la seconde. Tu peux toujours choisir un run ou trier l'océan. Quand le serveur revient, le bandeau part et la page reprend seule, à l'heure du serveur.

Cinq autres corrections :

- Une étape déclarée par un journal (« Pré-lecture ») lu à la fois ici et par une autre machine apparaît une fois dans le fil et une fois sur le run, avec « (source) » une seule fois.
- Une ligne `HH:MM` d'un journal qu'on ne vide pas chaque jour n'est plus prise pour une ligne d'aujourd'hui quand elle date d'hier : passé 24 h, elle sort du fil, des compteurs du jour et des étapes. Une ligne de date (`2026-12-10`, seule sur sa ligne) donne le jour des lignes qui la suivent. Sans ligne de date ni heure complète, deux jours dont les heures ne font que monter ne se distinguent pas : mets une ligne de date par jour dans un journal que tu gardes.
- Un projet créé pendant que la salle tourne apparaît dans l'océan et dans « N projets » en une dizaine de secondes, sans relancer `cadence salle`.
- « Intégrés seuls » compte chaque intégration : un lot intégré deux fois compte deux.
- La salle ne répond qu'à `127.0.0.1:<port>` et `localhost:<port>` : une page web ne peut plus lire tes runs en se faisant passer pour elle. Par un tunnel ssh, garde le même port des deux côtés.
