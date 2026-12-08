# Livraisons intégrées sans retouche (L886)

Seul indicateur que des tiers publient pour les agents de code : la part des PR fusionnées sans retouche (Codex ≈ 82 %,
Cursor ≈ 68 %, Devin 43-63 %, veille outils #77, idée 5). Chez nous, depuis git et le plan, sans modèle : pour chaque lot
livré, les correctifs et les lots de suite qui reviennent sur sa zone dans les 30 jours. Besoin 3 (non-régression),
critère 7 de D-30.

## Commande

```sh
node scripts/livraisons-sans-retouche.mjs                                # ce dépôt, CSV puis résumé sur la sortie
node scripts/livraisons-sans-retouche.mjs ../maritime ../codex --csv livraisons.csv   # plusieurs projets
node scripts/livraisons-sans-retouche.mjs --maintenant 2026-11-29T23:59:59Z           # rejouée à une date passée
node scripts/livraisons-sans-retouche.mjs --json
```

Options : `--runs <dossier>` (états de cadence run ; par défaut `<parent du dépôt>/.cadence-run`), `--jours 30`,
`--depuis` / `--jusqu-a` (date de première intégration), `--plan <fichier>` (un seul dépôt). Seul le plan natif de raf est
lu (`.cadence/raf.yaml` et `.cadence/archive/*.yaml`) ; un projet au plan tenu par un autre outil est refusé (code 2).
Environ 30 s sur les 6 800 commits de cadence (un `git blame` par fichier de chaque fix).

## Ce qui est compté

- **Lot livré** : `status: done` dans le plan, avec au moins un commit de code qui le cite dans sa portée (`fix(L12): …`)
  ou en sous-tâche (`(L12/t1)`). Les commits `plan:` et `registre:`, et ceux qui ne touchent que des fichiers de suivi,
  ne sont pas du code.
- **Première intégration** : le premier commit du lot et ceux intégrés d'un bloc avec lui (date de commit à moins de 5 min
  de la précédente : un run rebase et intègre ses commits ensemble). La fenêtre de 30 jours part de là.
- **Zone** : les fichiers de la première intégration, hors fichiers de suivi (`.cadence/`, `changelog.d/`, `CHANGELOG.md`,
  `docs/nouveautes/`, `qualite-baseline.json`, `package.json`, `package-lock.json`) et hors fichiers communs (touchés par
  plus de 2 % des commits de code).
- **Retouche**, dans les 30 jours (le lot est « sans retouche » s'il n'en a aucune) :
  - `correctifs` : un commit du lot intégré plus tard (correction après revue, porte rouge vue après coup, reprise) ;
  - `commits_suite` : un commit d'un lot de suite (qui cite le lot dans son titre, son but ou ses notes, ou l'a en
    `after`) qui touche la zone ;
  - `fix_lignes` : un commit `fix` ou `revert` d'un autre lot, ou sans lot, qui modifie ou retire des lignes écrites par la
    première intégration (`git blame` du parent sur ses plages modifiées ; un ajout pur n'en est pas une).
- **Mode** : `run-leger` / `run-complet` d'après l'état du run intégré du lot (sinon son premier run) ; `vague-v1` quand la
  revue du plan dit « orchestré (vague …) » ; sinon `autre` (lead, session à la main).
- `revues_non_conformes` (commits de plan qui notent une revue non conforme du lot) est donné à part, hors du critère.
- Le taux ne porte que sur les lots dont la fenêtre est close ; les autres sont comptés « en cours ».

## Premier chiffre — cadence, au 08-12

Sans le dossier des états de run (`--runs` vide) : les lots livrés par cadence run tombent en `autre`. Le lead rejoue la
commande avec les états pour les séparer en léger et complet.

| Date | Mode | Lots | Sans retouche | Sans correctif | Sans correctif ni suite | Sans fix de ses lignes |
|---|---|---:|---:|---:|---:|---:|
| 29-11 (revue D-30) | vague v1 | 283 | 27 % | 67 % | 53 % | 47 % |
| 29-11 (revue D-30) | autre | 143 | 15 % | 41 % | 29 % | 45 % |
| 29-11 (revue D-30) | tous | 426 | 23 % | 58 % | 45 % | 47 % |
| 08-12 | vague v1 | 441 | 32 % | 77 % | 62 % | 48 % |
| 08-12 | autre | 201 | 16 % | 55 % | 37 % | 42 % |
| 08-12 | tous | 642 | 27 % | 70 % | 54 % | 46 % |

Au 08-12, 247 lots sont encore « en cours » (fenêtre ouverte), dont tous ceux de cadence run (dès fin novembre).

## Limites

- Plus strict que les chiffres publiés : une PR « fusionnée sans retouche » ne regarde pas les 30 jours qui suivent. La
  colonne la plus proche est « sans correctif » (70 %) ; le taux complet ajoute les suites et les fix des lignes du lot.
- Un fix de balayage (une règle appliquée à tout `test/`) retouche tous les lots dont il modifie des lignes.
- Un lot de suite n'est reconnu que s'il cite le lot ou l'a en `after` ; un commit sans lot cité n'est vu que par `fix_lignes`.
- Les lots de cadence en sont à des intervalles de quelques heures : 30 jours y couvrent des centaines de commits.

## Suite

Comparer, lot par lot, ce taux aux verdicts du banc (sortie `--json`, colonne `mode`) pour voir si le banc prédit l'usage
réel ; rejouer la commande sur les autres projets au plan natif.
