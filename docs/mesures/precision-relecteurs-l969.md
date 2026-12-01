# Précision des relecteurs, avec un bras « filtre indépendant » (L969)

Veille #78 (D-50) : OpenCodeReview mesure une précision de 7 à 16 % pour `/code-review`. Autrement dit, la plupart des
remarques ne pointent pas un défaut réel. Nos relecteurs (`code-reviewer`, `ux-reviewer`) n'ont jamais été mesurés ainsi.
Un constat sans défaut coûte une correction inutile, ou une revue de plus.

Décision du lead du 30-11 : pas de banc séparé. La mesure se joue dans celle du témoin D-46 (revue mensuelle D-30). Elle prend
les mêmes lots, alternés témoin / `cadence run` sur les projets loisir du 30-11 au 13-12, et le même relevé par lot.

## Ce qui est mesuré

Pour chaque revue d'un lot du témoin, chaque constat reçoit deux statuts :

- **la vérité**, tranchée par le lead, qui lit le code : `fonde` (un défaut réel que le lot a apporté), `sans-defaut` (rien
  de faux), `preexistant` (un défaut réel, déjà là avant le lot ; lien L891) ;
- **le filtre**, posé par une session neuve qui ne voit ni le verdict du relecteur ni la vérité. Son brief est
  `docs/mesures/precision-relecteurs-l969/filtre-constats.md` : revérifier chaque constat dans le code, aux mêmes trois statuts,
  sans en ajouter.

Chiffres par relecteur et par bras du témoin (`temoin`, `cadence`) :

- constats, fondés, sans défaut ;
- préexistants signalés `blocking` ou `major` : ils renvoient le lot à tort ;
- **précision** : fondés / constats tranchés ;
- **précision filtrée** : parmi les constats que le filtre garde (`fonde`), la part de fondés ;
- **fondés perdus** : fondés que le filtre écarte, dont les graves (`blocking`, `major`) ;
- **coût** : celui des revues (quand le run le donne) et celui du filtre (`total_cost_usd` de sa session).

## Comment le relever

Un relevé par période, un fichier JSON hors du dépôt, à côté du relevé du témoin. Après chaque revue d'un lot du témoin :

```sh
R=../revues-cadence/precision-l969.json
node scripts/precision-relecteurs.mjs --ajouter $R rapport-L12-code.md --lot L12 --relecteur code-reviewer --bras cadence --projet aether --cout 1.40 --duree 420
node scripts/precision-relecteurs.mjs --trancher $R --revue 3 C1=fonde C2=sans-defaut C3=preexistant
node scripts/precision-relecteurs.mjs --filtrer $R --revue 3 --depot ~/projets/aether      # session facturée (Sonnet par défaut, --modele)
node scripts/precision-relecteurs.mjs --resumer $R
```

`--ajouter` lit la section « Findings » du rapport et numérote ses constats (`C1`, `C2`…), avec la gravité et le premier
`fichier:ligne`. Il rend le numéro de la revue et la liste : la vérifier, un rapport mal formé peut fusionner deux constats.
`--trancher` n'affiche jamais le statut du filtre. Trancher avant de filtrer, ou sans lire `filtre` dans le fichier : sinon la
vérité suit le filtre. `--filtrer` joue la session dans le clone du projet au commit relu. Il refuse une réponse qui oublie
un constat, et laisse alors le relevé tel quel. `--a-blanc` donne la commande sans la lancer.

## Règle de décision

À la revue de fin décembre, chiffres en main :

- précision brute ≥ 60 % pour un relecteur : le bruit est faible, pas de filtre pour lui ;
- le filtre relève la précision d'au moins 20 points, ne perd aucun fondé grave, et coûte au plus le quart des revues :
  proposer de l'ajouter à la boucle de revue (après le relecteur, avant le verdict) ;
- sinon, ou s'il perd un fondé grave : pas de filtre. Le bruit se corrige alors dans le brief du relecteur.

Les préexistants signalés graves se comptent à part. S'ils restent au-dessus de zéro, la règle L891 (constat du lot ou
préexistant) doit s'étendre au `code-reviewer`.

## Résultats

Pas encore relevé : la mesure commence avec les lots du témoin D-46.
