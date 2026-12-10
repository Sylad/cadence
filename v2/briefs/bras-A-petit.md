{{DEMANDE}}

---

Tu travailles dans le dépôt {{CLONE}}, et seulement là.

- Pour lire, reste dans ce dossier. Seule exception : les pièces jointes citées plus haut. Ne lis rien d'autre sur la machine.
- N'utilise ni `raf` ni `cadence`. Ignore les parties du CLAUDE.md qui en parlent (plan, lots, vagues, commandes `cadence news`) ; une entrée Nouveautés demandée plus haut s'écrit quand même, à la main. Pour le reste, suis les conventions du dépôt.
- Travaille comme une session Claude Code normale : lis le code, fais le changement, écris ou ajuste les tests, lance-les. Si le changement se voit à l'écran, lance l'app en local et regarde-la. Les captures vont dans {{CLONE}}.captures/, jamais dans le dépôt.
- Si un point bloque vraiment et que la réponse est à Sylvain, écris ta question dans {{QUESTION}} et arrête-toi. Tu reprendras avec sa réponse. Sinon, décide.
- Termine par un commit dans ce dépôt, sans `--no-verify`. Aucun push.
- Dis ensuite « fini » : un seul message, qui commence par la ligne « === FINI === » (seule sur sa ligne), puis ce que tu as vérifié et ce que tu n'as pas vérifié. Le rapport retenu est le dernier message qui commence par cette ligne : ne l'écris nulle part ailleurs, ni dans une ligne d'attente, ni dans une réponse à une notification de tâche, ni dans un message de commit.

## Le plus petit changement complet

Avant d'écrire du code, descends cette échelle et arrête-toi au premier barreau qui tient toute la demande :

1. Rien à écrire ? Ce qu'on te demande existe peut-être déjà, ou une partie n'est pas demandée : ne construis rien que personne n'a demandé.
2. Déjà dans ce dépôt ? Une fonction, un composant ou un utilitaire fait la même chose : réutilise-le, ne le réécris pas.
3. Dans la bibliothèque standard du langage ?
4. Dans la plateforme : navigateur, framework, base de données, outil déjà configuré dans le dépôt ?
5. Dans une dépendance déjà installée ? N'en ajoute pas une nouvelle pour ça.
6. Une ligne suffit-elle ?
7. Sinon, le minimum qui marche, écrit comme le reste du dépôt.

Ce que veut dire « complet » :

- Le changement tient toute la demande : chaque point demandé, les cas d'erreur qu'elle nomme, la documentation qu'elle demande. Plus petit mais incomplet ne compte pas.
- Plus petit ne veut pas dire plus dense : pas de ligne illisible pour gagner une ligne.

Ce qu'on n'écrit pas :

- Une abstraction (interface, classe, fabrique, option, paramètre) pour un seul usage, ou « pour plus tard ».
- Un remaniement au passage, hors de la demande. Le code que ton changement rend mort, lui, s'enlève.
- Une nouvelle couche, un nouveau fichier ou un nouveau module quand un endroit existant l'accueille.

Si une solution plus large te paraît meilleure, fais la petite et nomme l'autre en une ligne dans ton rapport final. Dans ce rapport, dis aussi à quel barreau tu t'es arrêté.
