# Le jeu figé de la salle

Une salle inventée (projets `alpha` et `beta`, machines `nord`, `sud` et `est`), le 30-12-2026 à 18 h 00, heure de Paris. Les formes sont
celles des vrais fichiers figés dans `test/fixtures/salle-11-12/` (`etats.json`, `moteur.log`) ; aucun nom ne vient d'un vrai projet.

- `etats.json` : les états de run de chaque machine ; `est` répond à 12 h 58, puis plus.
- `moteur.log` : les lignes de la source ; `complement.json` : ce qu'imprime la commande de complément ; `plans.json` : les lots des plans.
- `histoires.json` : ce que la route `/histoire` du vrai serveur répond, par clé de lot (type `HistoireLot`).
- `vue.json` : la vue que le vrai serveur compose de tout cela. Ces deux fichiers sont écrits par `test/salle-parcours.test.ts` : après un changement voulu,
  `npx vitest run test/salle-parcours.test.ts -u`, puis relire la différence.
