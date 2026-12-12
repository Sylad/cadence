# Consigne de périmètre au banc (L1090, A/B)

Veille #79, proposition 3 (arXiv 2612.04613 : patchs −40 %, réussite selon le modèle). L'essai : une consigne courte de périmètre
donnée au bras d'Opus 5.5, mesurée avec contre sans. Le risque : un correctif qui ne s'étend plus aux cas voisins. On l'adopte
dans `cadence run` seulement si le banc le justifie (voir [Critère d'adoption](#critère-dadoption)).

## Le bras

Un bras déclaré `perimetre: true` dans `bras.yaml` reçoit, à la suite de la demande et des connaissances du projet
(`connaissances: true`, [connaissances.md](connaissances.md)) :

> Périmètre : fais le changement minimal qui satisfait la demande, rien de non demandé.

```yaml
cadence-run-perimetre:
  modele: opus
  brief: /chemin/vers/cadence/v2/briefs/bras-A.md
  aiguillage: true
  connaissances: true
  perimetre: true
```

- Un bras aiguillé garde la consigne. L'aiguillage rend un autre brief, mais la consigne est posée avant lui, comme les connaissances.
- La consigne fait partie du brief, donc de l'empreinte du bras (`empreinte_bras`) : un bras avec et un bras sans ne passent jamais
  pour identiques.
- `perimetre: true` est la seule valeur permise. Toute autre valeur (`oui`, `false`, vide) fait refuser `bras.yaml`, avec le nom du
  bras et la valeur. `bench statut` et `bench verifier-publication` (donc `cadence release`) disent ce refus, au lieu d'un « il faut
  le banc complet vert » sans cause. Les passages le disaient déjà : `bench court` (le premier du banc complet) refuse avec ce message,
  et `bench sequence` aussi.
- `bench statut` et `bench verifier-publication` lisent `bras.yaml` une seule fois : les modèles du verdict et la ligne de refus
  viennent de la même lecture, même si le fichier change pendant la commande.
- `bras.yaml` est lu une fois au départ du passage. Un banc, une répétition ou une répétition de séquence jouée dans son propre
  processus reçoit les bras lus par le parent. Un `bras.yaml` changé pendant le passage ne mêle donc pas deux définitions sous un
  même nom de bras.
- `cadence run` ne donne jamais cette consigne : aucun fichier de `v2/src/run/` ne la lit.

La consigne et la mesure du diff vivent dans `v2/scripts/perimetre.mjs`. Ce fichier entre dans l'empreinte du banc
(`PERIMETRE_GIT`, après la recette d'écran) et dans le contrôle des changements non commités (`nonCommite`). Changer la phrase ou le
calcul change donc l'empreinte, et un brouillon non commité fait refuser le passage. `bench bilan` retrouve aussi le commit des
empreintes calculées avant L1090.

## La taille du diff

Chaque bras, A comme le candidat, est mesuré à chaque banc et à chaque étape de séquence (`diff` de la mesure, dans `resultat.json` et
le rapport JSON) :

- Ce qui est mesuré : les commits du bras, de la base (HEAD avant le bras) à HEAD. Le résultat donne les fichiers, les lignes ajoutées
  et retirées, les binaires, et le `head` mesuré. Le travail non commité ne compte pas : c'est déjà l'échec « travail non livré ».
- Quand : après l'arrêt des processus que le bras a laissés (L900). Un commit fait par un processus détaché pendant son arrêt est
  donc compté. Le `head` mesuré est celui que liront les juges.
- Les attributs git ne comptent pas. Ni un `.gitattributes` (commité ou non), ni `.git/info/attributes`, ni un diff externe ou un
  textconv de la configuration ne font passer un texte pour binaire, ni ne changent un compte. Le diff se lit dans un dépôt nu vide
  qui emprunte les objets du clone, avec la configuration globale et système coupée dès sa création, sans modèle de dépôt
  (`git init --template=` : un `init.templateDir` de l'utilisateur y poserait son `info/attributes`) ni attributs du système
  (`GIT_ATTR_NOSYSTEM`). Un `.gitattributes` commité par le bras compte comme un fichier de son diff.
- Les renommages sont détectés (git, 50 %). Un fichier renommé avec une ligne changée compte une ligne, pas le fichier entier.
- Un binaire compte un fichier, sans ligne.
- Un dossier qui n'est pas la racine de son propre dépôt est rendu illisible (`erreur`), jamais comme un diff vide. Sinon, git
  remonterait au dépôt parent. Une base inconnue est illisible aussi. Les variables `GIT_*` héritées (hook de commit) sont retirées.
- Un bras en échec (délai, question restée ouverte, travail non commité) garde son diff mesuré.

### Le rapport

Les rapports de banc (court, mécanique, micro) et de séquence (un par répétition) ont une section « Taille du diff (L1090) ». Elle
donne une ligne par banc (`1-t#2` pour la 2e répétition) ou par étape, puis le total :

```text
| Banc | A | cadence-run-perimetre |
|---|---|---|
| 1-t#1 | +40 −12 (3 fichiers) | +18 −4 (2 fichiers) |
| 1-t#2 | +38 −10 (3 fichiers) | +2 −0 (1 fichier), hors total : en échec (délai dépassé) |

Total sur 1 banc où les deux bras sont mesurés sans échec (1-t#1) : A +40 −12 (3 fichiers) · cadence-run-perimetre +18 −4 (2 fichiers) ; lignes cadence-run-perimetre/A : 0,42×

Hors total (1 banc, pour les deux bras) :
- 1-t#2 : cadence-run-perimetre en échec (délai dépassé)
```

Le total ne compte que les bancs où **les deux** bras sont mesurés sans échec. Quand un bras échoue ou que son diff est illisible, son
banc sort du total pour les deux bras, et la section le nomme avec sa cause. Sinon, un candidat arrêté par son délai compterait +0
face au diff complet de la référence, et cet écart passerait pour l'effet de la consigne. Un rapport sans aucune mesure de diff
(passage d'avant L1090) n'a pas de section.

Dans une séquence, deux causes de plus sortent une étape du total, pour les deux bras, avec la cause dans la ligne et dans la liste :

- **L'étape suit un échec du bras.** La séquence continue avec le code tel quel : le travail de l'étape en échec (resté non commité,
  ou inachevé) peut passer dans les suivantes, que le candidat commite alors d'un `git add -A`. Dès qu'un bras échoue à l'étape k,
  toutes les étapes après k sortent du total : « suit son échec de l'étape k ».
- **La suite ou une mesure de l'étape est en erreur** (`suite_en_erreur`, `mesure_en_erreur` : délai de la suite, build qui lève…) :
  l'étape n'est pas « sans échec ». Les étapes suivantes restent comptées, le travail du bras était commité.

## La mesure A/B (à jouer)

Une mesure à la fois : après le test en cours sur les sorties attendues (L1082 et suites), et pas en même temps qu'une autre consigne
(hunks C et D de [l'audit L1092](../etudes/prompt-audit-L1092.md)). L'audit note qu'une consigne de périmètre et une passe sur
Fable pourraient se contredire. La mesure se fait donc sur Opus 5.5, sans escalade.

1. Dans `~/bench-cadence/bras.yaml`, déclarer `cadence-run-perimetre` comme `cadence-run`, avec `perimetre: true`.
2. Lancer le banc court : `cadence2 bench court --candidat cadence-run-perimetre --reference cadence-run`.
3. Lancer ensuite chaque séquence : `cadence2 bench sequence <id> --repetitions 2 --candidat cadence-run-perimetre --reference cadence-run`.
4. Relever, pour les deux bras : la taille du diff (total de la section), les sorties attendues et les demandes tenues (critères du
   rapport), et le coût (tokens, `cout_usd`).

### Critère d'adoption

On adopte la consigne dans le brief de `cadence run` à trois conditions :

- le total des lignes du candidat baisse nettement ;
- les sorties attendues et les demandes tenues ne baissent pas (critères du banc et de la séquence au vert) ;
- le coût ne monte pas.

Le total ne compte que des bancs sans échec : il faut aussi regarder les bancs hors total. Si le candidat échoue plus souvent que la
référence, c'est une perte, même avec un diff plus petit.

Tests : `v2/test/perimetre-l1090.test.ts`, `v2/test/banc-parallele-l902.test.ts` (bloc L1090).
