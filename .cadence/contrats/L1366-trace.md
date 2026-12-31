# L1366 : trace du run

Relevé par la session elle-même, le 31-12-2026. Il prouve les points de méthode du contrat, qu'aucun fichier de code ne montre.

## Lu et contrôlé

- La revue de L1280 (pièce jointe `cadence-L1280.md`) en entier, et le lot L1366 dans `.cadence/raf.yaml` avec sa note.
- Critères retirés de la note du lot : aucun, tous sont gardés. Décision du lead manquante : aucune.
- Le défaut 4 de la revue (`asksHelp`, `-t -h`), mineur, n'est pas touché.
- Appelants de `pipelines` et `maskedGates` : aucun autre dans `src` ni `v2/src`.

## Vu rouge puis vert

- Commit `38d48a0504`, les 3 défauts : 38 rouges et 10 verts sur 48 avant, tous verts après.
- Commit `7bc6a30899`, la relecture : 22 rouges et 48 verts sur 70 avant, tous verts après.

## Tests joués : des fichiers choisis, jamais la suite entière

- `test/hook-pipe*` et les fichiers qui citent le hook, son aide ou ses docs : 22 fichiers, 514 verts (319, 144 et 51).
- Commande corrigée, jouée avec le vrai git et le vrai vitest : `git log | head -2 && (set -o pipefail; npx vitest run test/hook-pipe-l502.test.ts | tail -4)`, code 0, 36 verts.

## Relecture

Une seule, par un sous-agent neuf (general-purpose), une fois les tests verts. Il a reçu la demande et le commit à lire, avec l'interdiction de jouer la suite entière.
Il a rendu 8 défauts, chacun avec sa commande : 6 du run (D1 à D6), 2 anciens (D7, D8). Les 8 sont corrigés, chacun avec un test : `test/hook-pipe-suite-l1366.test.ts`, bloc « L1366, relecture ».
D7 et D8 sont anciens mais pas mineurs : D7 rendait faux le remède du nouveau refus, D8 laissait le défaut 2 ouvert sous `set -e`.

Trois formes que la première écriture refusait (sous-shell, commentaire de fin, heredoc placé avant) sont maintenant corrigées : leurs cas ont changé de liste dans le test, vers celle qui joue la commande.
