# Golden master des commandes documentées et relevé des appels réels (L1032)

Sous-lot **a** du nettoyage L1029 ([étude](../etudes/nettoyage-L1029.md#32-les-sous-lots-dans-lordre)). Il ne change
aucun comportement. Il donne aux sous-lots b à h la preuve qu'ils ne changent rien non plus.

## Golden master

Commandes, depuis la racine du dépôt :

```sh
node scripts/golden-master.mjs --rejouer          # code 0 sans écart, 1 avec un bloc par cas qui diffère
node scripts/golden-master.mjs --rejouer --cas ecriture--   # seulement les cas dont le nom commence ainsi
node scripts/golden-master.mjs --enregistrer      # réécrit test/golden/ : à relire au diff, puis commiter
```

La suite le rejoue : `test/golden-master-l1032.test.ts` (R1). Un écart voulu se réenregistre, et le diff de
`test/golden/` montre ce que voit l'utilisateur.

**Ce que joue un cas.** Une commande de `cadence` ou de `raf` du paquet jetable. Le script compile `src/` et `v2/src`
hors du dépôt et copie les `files` de `package.json`. La commande tourne dans une copie neuve d'un dépôt-fixture : six
lots, des commits de lot, une fiche d'écran, un inventaire, une entrée Nouveautés et un fragment de changelog.

**Ce qui est figé.** `HOME`, `TZ=UTC`, `LANG`, `RAF_TODAY`, les dates git et l'horloge de Node
(`scripts/golden-master-horloge.mjs`, chargé par `NODE_OPTIONS`). Le `PATH` est réduit à node, git et sh, sans
claude ni npm. Aucune variable de l'appelant ne passe.

**Ce qui est normalisé.** Les chemins, les sha, les durées et le numéro de version du paquet : une publication ne
rompt pas le golden master.

**Ce qui est enregistré.** Pour chaque cas : la commande, le code, stdout, stderr. Pour une écriture : les commits
créés, le diff depuis la base et les fichiers neufs. Un fichier neuf de plus de 60 lignes n'est gardé que par son
nombre de lignes et son empreinte. Une sortie égale à l'aide générale renvoie à `lecture--aide.txt`.

| Famille | Cas | Contenu |
|---|---|---|
| `aide--*`, `refus--*` | 109 + 109 | `--help` et une option inconnue pour chacune des 109 commandes citées par `README.md` et `docs/*.md` |
| `lecture--*` | 56 | `show`, `list`, `check`, `now`, `gantt`, `export`, `events`, `commits`, `quickwins`, `news list/check`, `spec check/qa`, `ref check/coverage`, `lead tour`, `suivant`, `perf`, `inspect`, `session`, `run --liste`… |
| `ecriture--*` | 53 | `add`, `start`, `done`, `drop`, `todo`, `note`, `move`, `archive`, `ignore`, `docs-ok`, `estimate`, `title`, `public`, `visible`, `screen`, `spec on/off`, `apres`, `plan`, `did`, `review`, `ux`, `demande new`, `hook install`, `migrate` (dont plan hérité et clé `orchestrate:`), `config set`, `news new/stamp/build`, `skills install`… |
| `dry-run--*` | 6 | `release patch --dry-run`, `release stable`, `import --from-config/--to-config --dry-run`, `deliver --dry-run`, `eval --dry-run` |

Les cas vivent dans `scripts/golden-master-cas.mjs`. Les 109 commandes ne sont pas recopiées : elles sont relues dans
la doc à chaque jeu, par le grep de l'étude. Une commande ajoutée à la doc ajoute donc ses deux cas, et le rejeu les
signale « joué, jamais enregistré » jusqu'au réenregistrement.

`run`, `deliver`, `verify --gate`, `vitesse`, `sondes`, `eval` et `ref corpus` ont besoin de Claude, du réseau, d'un
navigateur ou d'une CI. Ils n'ont ici que leur aide, leur refus d'usage et leur refus sans configuration. Leurs tests
couvrent le reste.

**Avant / après.** Avant : 0 commande couverte (sonde de l'étude : 44 commandes). Après : 333 cas, dont les
109 commandes documentées. Durée : 9,8 s pour un rejeu, compilation comprise, sur 12 cœurs à charge 5,6. Le test de la
suite dure environ 12 s. Preuve : deux enregistrements successifs identiques (`diff -r` vide), puis trois rejeux sans
écart.

Les fichiers du golden master citent l'ancien chemin du plan (cas de `cadence migrate`, aide). Ils sont déclarés sous
`migrate.keep` de `cadence.yaml`, comme les autres fichiers qui le citent sans le lire.

**Limites.** Un message qui vient de git peut changer avec la version de git. Une sortie qui comparerait la date de
modification d'un fichier à l'horloge figée dériverait avec le temps : aucun cas n'en montre aujourd'hui.

## Relevé des appels réels

L'étude n'avait que des mentions (§2.3). Ce lot ne peut pas lire les journaux, qui sont hors du dépôt. Le relevé se
joue donc sur la machine du lead, un dossier `projects` par compte :

```sh
node scripts/appels-reels.mjs ~/.claude/projects <dossier projects du compte pro> > /tmp/appels.md
```

Le script lit les `*.jsonl`, sous-agents compris, et garde les commandes de l'outil Bash. Il les coupe en segments
(`&&`, `||`, `;`, `|`, saut de ligne, `$(`) et compte chaque segment qui lance `cadence` ou `raf`, rapporté à sa
commande documentée. Les textes cités et les corps de heredoc sont retirés avant, pour qu'un message de commit ne
compte pas. Il rend une ligne par commande : appels (total, puis par compte), sessions, projets, dernier appel. Il
liste ensuite les commandes documentées jamais appelées. `--json` donne les mêmes chiffres. Test :
`test/appels-reels-l1032.test.ts`.

Limite : un appel fait par un hook, un skill hors Bash ou un script ne passe pas par l'outil Bash et n'est pas compté.
La colonne « appelants » de l'étude (§2.3) reste à lire avec ce relevé.

**Résultat : à coller ici par le lead**, avant toute décision de retrait (L1040 retire une commande peu mentionnée
seulement si ce relevé montre 0 appel réel).
