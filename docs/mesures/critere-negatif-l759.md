# Critère négatif : part des défauts échappés qu'il aurait pris (L759, D-27)

Idée de l'article « harness agentique » (12-11) : chaque fiche et chaque jeu de tests d'acceptation dit aussi ce qui ne doit
**pas** arriver. Mesure du lot : la part des lots spec dont un défaut échappé aurait été pris par un critère négatif.

## Comment elle se calcule

```sh
node scripts/critere-negatif.mjs                      # tout le plan et l'archive
node scripts/critere-negatif.mjs --since 2026-12-08   # après L759 : lots spec finis depuis
node scripts/critere-negatif.mjs --json
```

- **Candidats (calculés).** Un lot spec (`spec: true` ou `screen: page`) terminé, et un lot ouvert le jour de sa fin ou après
  qui le cite dans son titre : 45 paires dans `.cadence/raf.yaml` et `.cadence/archive/` au 07-12.
- **Classement (jugé, une fois par paire).** [`critere-negatif-l759.json`](critere-negatif-l759.json) dit pour chaque paire
  `echappe` (un défaut du comportement livré par le lot spec, vu après sa livraison — pas une suite de revue, ni un lot dont
  il n'est que la victime, ni un homonyme d'un autre projet) et `negatif` (une règle « ce qui ne doit PAS arriver » de sa
  fiche, testée, l'aurait pris), avec la raison. Une paire neuve sans classement sort « à classer » et reste hors mesure.
- **Mesure.** Lots spec dont un défaut échappé est pris par un critère négatif, sur les lots spec à défaut échappé.

## Avant L759 (07-12)

**2 lots sur 6, 33 %.**

Base étroite : sur 45 paires candidates, seuls 6 lots spec ont un défaut échappé. Un lot de plus ou de moins pris déplace la part
de 15 à 20 points ; le chiffre est indicatif (une tendance à suivre), pas une preuve. Le test de la mesure porte sur ces 45 paires,
figées au 07-12 dans `test/fixtures/critere-negatif-l759/plan.yaml` ; la commande lit le plan vivant.

| Lot spec | Défaut échappé (lot qui le corrige) | Un critère négatif l'aurait pris ? |
|---|---|---|
| L456 | faux incidents : commit d'une vague lancée après (L458), d'une livraison tolérée (L503) | oui : « jamais d'incident pour un commit toléré » |
| L538 | base du cliquet ancienne gardée sans conflit (L541) | oui : « la base intégrée n'est jamais plus stricte que main » |
| L497 | clé posée avant la mise en service, toute commande cassée (L504) | non : les tests jouent la copie de travail |
| L227 | test qui exige une entrée sous `[Unreleased]`, release bloquée (L235) | non : défaut de test, hors fiche |
| L498 | tests R7 et R11 instables sous charge (L685) | non : instabilité |
| L563 | test R13 au-delà de 30 s sous charge (L812) | non : instabilité |

Les deux défauts pris sont des effets de bord interdits (un incident à tort, une base resserrée) ; les quatre autres sont des
défauts de test ou d'environnement qu'aucune règle de fiche ne vise. À relire avec `--since` sur les lots spec finis après
L759 : la part attendue baisse si les critères négatifs prennent ces défauts avant la livraison.
