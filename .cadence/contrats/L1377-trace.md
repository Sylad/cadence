# L1377 : trace du run

Relevé par la session elle-même, le 01-01-2027. Il prouve les points de méthode du contrat, qu'aucun fichier de code ne montre.

## Lu et contrôlé

- Le lot L1377 dans `.cadence/raf.yaml`, en entier : un titre, ni note ni précision.
- `docs/cadence-yaml` n'existe pas dans le dépôt : la doc de la clé est dans `docs/config.md` et `docs/remote-gate.md`, toutes deux à jour, avec `docs/porte.md`, `docs/deliver.md`, `docs/overview.md`, la page de `cadence run` et la fiche porte-deportee.
- Chemins voisins cherchés par grep : la porte d'un run, la porte rejouée après rebase, `verify --gate`, `--tests`, le repli local d'un hôte muet, la porte en place (jamais d'installation).
- Décision du lead : le critère 2 (« sans la clé, rien ne change ») est suivi à la lettre, un 127 sans `porte.gate.install` ouvre donc encore une correction. La question est au dernier commit.
- Données de test : le cas vécu vient du titre du lot au plan (UXW-58). Les suites et l'outil sont des scripts jetables, le code 127 est celui du vrai shell, et deux tests jouent le vrai `npm ci`.

## Vu rouge puis vert

- Commit `0b696eb3f` : avec l'ancien code de `src` et `v2/src`, 9 rouges et 88 verts, dont le cas vécu ; tous verts après.
- Correction de relecture, `e1b893872` : 17 rouges sur les 41 tests du module avant, dont 2 dus au test lui-même (YAML mal écrit, projet sans `--sans-porte` utile), repris ; tous verts après. Le test de `verify --gate` a été vu rouge en remettant l'ancien code.
- Dix comportements retirés un par un (marque de `npm ci`, liens `file:`, secrets, plafond mémoire, refus du registre, etc.) : au moins un test rouge à chaque fois.

## Tests joués : des fichiers choisis, jamais la suite entière

Les tests des fichiers touchés et de ceux qui les lisent : 54 fichiers et 734 verts au dernier passage large, puis 6 fichiers et 113 verts après la dernière retouche de `rejeu.ts`.
`npx tsc --noEmit` et `node scripts/qualite.mjs --contre main` : propres.

## Relecture

Une seule, par un sous-agent neuf (general-purpose), une fois les tests verts. Il a reçu la demande et le diff à lire, sans résumé, avec l'interdiction de jouer la suite entière.
Il a rendu 12 défauts, chacun avec une preuve rejouable, tous écrits par ce run. Les 12 sont corrigés ; 11 ont leur test, le douzième est une phrase de `docs/porte.md`.
Trois soupçons non montrés sont laissés : une installation en échec suivie d'une porte verte sur les anciennes dépendances (documenté), un second `npm ci` si la commande déclarée n'est pas exactement `npm ci`, et une régénération (`run.regenerate`) en 127, qui ouvre encore une correction.

## Passe de correction de la porte rapide

Trois rouges réels : C3 (`rendrePorte`, nom compté comme une porte jouée alors qu'elle n'en joue aucune : `excuserSansOutil`), E19 (rouge depuis L1373 : la CI nomme des fichiers de la suite que la porte joue entière) et le run à blanc de L1346 (il lisait un `v2/dist` compilé en cours de lot : il compile maintenant son paquet).
Le quatrième (lead-salon) n'était rouge que sous charge. `vitest related` sur les fichiers retouchés a ramené 572 fichiers, 9 669 tests verts.
