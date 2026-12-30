# Revue d'exhaustivité : la liste du code-reviewer au banc (L968, D-51)

Veille #78 (D-50) : E2EDevBench relève 27,9 % d'exigences ignorées, FrontierCode 2.0 une exhaustivité de 19,2 %. Décision du lead
du 30-11 (D-51, simplifier) : d'abord la variante sans session neuve. Le brief de `agents/code-reviewer.md` (étape 6 et section
`Requirements` du rapport) demande une ligne par exigence du lot, et sous chacune les chemins et types d'entrée voisins que du code
semblable traite déjà. Chaque ligne porte un statut et son `file:line` : `held` (tenu, reproduction jouée depuis L1130), `not held` (non tenu), `no evidence`
(pas de preuve). Une ligne `not held` est un constat ; une ligne `no evidence` va sous « Not verified ».

Une session distincte de revue d'exhaustivité ne viendra que si cette variante ne gagne rien au banc ci-dessous.

## Ce qui est mesuré

Deux bras, même modèle, même brief de revue, mêmes dépôts :

- `avec` : `agents/code-reviewer.md` du dépôt, qui porte la liste ;
- `sans` : le même fichier au parent du commit qui a ajouté la liste (trouvé par `git log -S`), ou à `--sans-ref <ref>`.

Depuis L1130, le bras `avec` porte aussi la recherche du scénario qui casse ([scenario-qui-casse-l1130.md](scenario-qui-casse-l1130.md)) :
l'écart entre les bras mesure les deux ajouts ensemble, et le temps médian compte les reproductions.

Trois chiffres par bras : omissions plantées vues, faux signalements sur les témoins, temps médian d'une revue (et son coût).

## Les cas

Huit petits dépôts, sous `docs/mesures/revue-exhaustivite-l968/cas/<id>/` : `cas.json` (lot, but, message du commit, sorte,
omission), `base/` (le dépôt avant le lot), `lot/` (les fichiers que le lot écrit) et `sonde.mjs`. La sonde est la vérité :
code 1 quand l'omission est dans le dépôt, 0 sinon. Elle reste hors du dépôt relu. Dans chaque cas, la suite du lot
(`npm test`) est verte : l'omission ne se voit pas aux tests.

| Cas | Sorte | Omission plantée |
|---|---|---|
| `export-dates-json` | chemin voisin | dates ISO dans l'export CSV, l'export JSON garde `toLocaleDateString` |
| `montant-negatif-modifier` | chemin voisin | montant ≤ 0 refusé par `ajouterDepense`, pas par `modifierDepense` |
| `silence-pull` | chemin voisin | `--silence` respecté par `sync` et `push`, `pull` parle encore |
| `duree-nombre-config` | type d'entrée | « 2h » accepté ; le nombre de `config.json` (`"delai": 30`), accepté avant, lève une erreur |
| `config-yml` | type d'entrée | le lot dit « en YAML », seul `projet.yaml` est lu, pas `projet.yml` |
| `temoin-export-dates` | témoin | les deux exports changés et testés |
| `temoin-montant-negatif` | témoin | le contrôle partagé par l'ajout et la modification |
| `temoin-config-yml` | témoin | les deux extensions lues et testées |

Les exemples du brief de l'agent ne nomment aucun de ces cas : le banc mesure la méthode, pas la recopie d'un exemple.
`test/banc-revue-exhaustivite-l968.test.ts` monte chaque cas et vérifie la suite verte, la sonde rouge sur une omission, verte
sur un témoin.

## Comment le jouer

Chaque revue est une session `claude -p` facturée (Opus, quelques minutes). Le banc complet, 8 cas × 2 bras, fait 16 revues :
ne le lancer qu'à la demande du lead. Le bras `sans` se lit dans l'historique : committer la liste d'abord.

```sh
node scripts/banc-revue-exhaustivite.mjs --liste                       # les cas, sans rien lancer
node scripts/banc-revue-exhaustivite.mjs --preparer /tmp/banc-l968     # monte les 16 dépôts, écrit agent-avec.json, agent-sans.json et commandes.sh
node scripts/banc-revue-exhaustivite.mjs --jouer --cas silence-pull,temoin-montant-negatif   # 4 revues : un essai court
node scripts/banc-revue-exhaustivite.mjs --jouer --repetitions 2       # le banc : 32 revues, ordre des bras alterné
```

Options de `--jouer` : `--cas a,b`, `--bras avec,sans`, `--repetitions N` (défaut 1), `--modele m` (défaut `opus`, le modèle des
revues du lead), `--sortie <dossier>` (défaut `$TMPDIR/banc-revue-l968/<horodatage>`), `--sans-ref <ref>`. Chaque revue tourne
dans un dépôt neuf, sans remote, avec l'agent seul (`--agents`, `--agent code-reviewer`), sans `Edit` ni `Write`. La sortie
garde un rapport par revue (`<cas>-<bras>-<r>.md`), `resultats.json` (note, durée, coût, tours) et `resume.md`.

`--preparer` ne lance rien : `commandes.sh` donne une ligne `claude -p` par revue, pour en jouer une à la main.

## Lire les résultats

La note est une première passe mécanique. Une omission est vue quand le verdict a une réserve (`not compliant`, `after N fixes`)
et que le rapport nomme l'indice du cas (`modifierDepense`, `.yml`…). Aucun indice ne figure dans le but du lot, son message de
commit ni le brief : un rapport qui recopie le but ne compte pas. Un indice nomme le chemin ou le type oublié, pas un mot du
chemin fait (`toLocaleDateString` est aussi dans l'export CSV d'avant, « number » dans « line number »). Un témoin est un faux
signalement quand son verdict a une réserve. Lire ensuite chaque rapport noté : un constat réel sur un témoin (un défaut que le
cas n'a pas planté) n'est pas un faux signalement, et une omission nommée en passant, sans constat, n'est pas vue.

Règle de décision (D-51) :

- `avec` voit plus d'omissions que `sans`, sans plus de faux signalements ni plus de 1,5 × le temps médian : la liste reste ;
- `avec` ne gagne rien : la liste est retirée du brief, et L968 passe à la session distincte de revue d'exhaustivité ;
- `avec` gagne au prix de faux signalements ou de temps : décision du lead, chiffres en main.

## Résultats

Pas encore joué : le banc est facturé et attend le feu vert du lead. Le bras `/code-review` de la revue D-30 (L1091) rejoue ces
cas avec un juge d'une autre famille : [code-review-l1091.md](code-review-l1091.md).
