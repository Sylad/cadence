# Bras /code-review de la revue mensuelle D-30 (L1091)

Veille #79 : CR-Bench-v2, FineCR et ReviewBench-M mesurent la revue de code par des modèles. ReviewBench-M relève que Fable 5.2
approuve 100 % de ses propres correctifs : un juge note mieux ce qui vient de sa famille. La revue D-30 du 29-12 compare donc
notre agent `code-reviewer` au `/code-review` de Claude Code, avec les mêmes règles, sur des défauts connus. Un juge d'une autre
famille que les relecteurs, et pas plus faible qu'eux, tranche chaque rapport.

## Les deux bras

- `agent` : `agents/code-reviewer.md` du dépôt, lancé seul (`--agents`, `--agent code-reviewer`), avec le brief du banc L968.
- `code-review` : `claude -p "/code-review high main...lot/<lot>"` (cible « plage de révisions » de la commande). Le
  `REVIEW.md` racine est dans le commit de base, hors du diff relu. `/code-review` le suit depuis Claude Code 2.1.333 ; les règles
  sautées sont corrigées en 2.1.337. Le script refuse de jouer sous 2.1.337 (`claude --version`), et revérifie la version avant
  de rejouer une revue. Les niveaux `max` et `ultra` sont refusés : ils ne se lancent que sur demande explicite, et `ultra` est une
  revue cloud facturée à part.

`/code-review` lit le `REVIEW.md` de la branche par défaut du remote `origin`, telle qu'au dernier fetch, pas celui de la copie de
travail. Chaque dépôt monté a donc un `origin` : un dépôt nu voisin (`<depot>.origine.git`), où `main` est poussé puis récupéré,
avec `origin/HEAD` → `origin/main` (`git remote set-head`). Sans lui, `REVIEW.md` serait ignoré sans bruit.

`REVIEW.md` recopie le texte de l'agent : ce qui peut compter contre le code (étape 1), les contrôles de l'étape 6, liste
exigence par exigence de L968 et recherche du scénario qui casse de L1130 comprises (un relevé antérieur à L1130 ne se compare donc
pas à un relevé postérieur), le classement de l'étape 7 et les interdits de jugement. Il donne aussi le but du lot,
que le bras `agent` reçoit dans son brief. Sa dernière consigne demande de finir le rapport par la ligne
`Rules read: REVIEW.md (L1091)` : un rapport `code-review` sans elle compte dans la colonne « REVIEW.md non lu ». Le script refuse
un texte d'agent dont une section manque, plutôt que d'écrire des règles amputées. Voir le fichier d'un cas sans rien lancer :
`node scripts/banc-code-review.mjs --review-md silence-pull`.

Les deux bras relisent le même dépôt : `main` au commit de base, le lot sur sa branche `lot/<lot>`, extraite, le même `origin`.
Même modèle (`--modele`, défaut `opus`). Les outils `Edit`, `Write` et `NotebookEdit` sont interdits, `git push` aussi, en une
seule valeur de `--disallowedTools` : l'option prend plusieurs valeurs, une liste en plusieurs mots avalerait ce qui la suit.

## Les cas

Les huit cas du banc L968 ([revue-exhaustivite-l968.md](revue-exhaustivite-l968.md)) : cinq défauts connus (chemin voisin
laissé, type d'entrée oublié) et trois témoins sans défaut. Chaque défaut a une `description` dans son `cas.json`. Le juge la
lit ; les relecteurs ne la voient jamais (ni dans le brief, ni dans `REVIEW.md`). Un cas planté sans description est refusé.

## Fin d'une session

Le `result` du flux `stream-json` fait foi (règle L1087) : Claude Code 2.1.337 finit en `is_error` avec un code 1 une session
dont un hook ou un outil interdit a refusé une action, `result` rendu. Une session est en échec sans `result`, avec un `result`
vide, un `subtype` autre que `success`, un statut d'API, une erreur d'API (« API Error », « Connection lost »…) ou un message
de limite d'usage en tête du `result`. Ni le code de sortie ni `is_error` seuls ne font l'échec.

Limite d'usage : un arrêt sur quota finit en `subtype success` avec le message pour `result` (« You've hit your weekly limit ·
resets … », « You've hit your Opus limit », « 5-hour limit reached », « Claude AI usage limit reached »). Il est reconnu en tête
d'un `result` de 300 caractères au plus (un message, pas un rapport qui parle d'une limite) : la revue est en échec, jamais
jouée ni jugée, et le passage des revues s'arrête là plutôt que d'échouer sur chacune des suivantes. Le juge, d'une autre
famille, continue ; à sa propre limite son passage s'arrête aussi. La sortie le dit : « Limite d'usage atteinte pendant … ».

## Le juge

Une session `claude -p` sans outil (`--tools ''`) et sans session gardée. Elle lit le but, le défaut connu (ou « aucun » pour
un témoin) et le rapport, sans le nom du bras ni le modèle. Elle rend `vu` (`oui`, `non`, `incertain`), une citation, le
nombre de défauts que le rapport demande de corriger (`signalements`) et une raison.

Règle du juge, vérifiée deux fois :

- avant de lancer, sur les alias : `--juge` (défaut `fable`) n'est pas de la famille de `--modele` et n'est pas plus faible
  (rang `haiku` < `sonnet` < `opus` < `fable`), puis, pour chaque revue, face aux modèles lus de sa session. Une revue dont aucun
  modèle n'a été lu n'est pas jugée : l'alias demandé ne prouve rien ;
- après l'avis, sur le modèle principal réellement servi au juge (`system/init`) : un repli du juge sur `opus` rend l'avis
  refusé. Ses modèles d'appoint (un `haiku` facturé pour une tâche annexe) ne jugent pas et ne comptent pas. Côté relecteurs,
  tous les modèles facturés comptent : un sous-agent `fable` dans une revue interdit un juge `fable`.

Une revue que le juge demandé ne peut pas juger n'est pas tentée, et la sortie ne la renvoie pas à `--juger`, qui la refuserait
encore. Si une autre famille admet toutes les revues du banc, la sortie donne la commande (`--juger <sortie> --juge <famille>`,
tous les avis sont alors rejugés). Sinon la revue est « sans juge possible » et reste non jugée : c'est le cas d'une revue qui a
facturé un modèle `fable` (la famille la plus forte : aucune n'est à la fois autre et pas plus faible) ou dont aucun modèle n'a
été lu.

Un avis `vu: oui` doit citer le rapport tel quel (blancs et casse près, 12 caractères au moins), sinon il est refusé. Un
témoin ne peut pas avoir `vu: oui`. Un avis refusé, `incertain`, ou une session du juge en échec laisse la revue « non
tranchée » : elle n'est jamais comptée « non vue », et `--juger` la reprend. Les `incertain` ont leur colonne.

Un passage de jugement n'a qu'un modèle juge : le premier avis le fixe, un avis rendu par un autre modèle est refusé, et un avis
gardé d'un autre modèle (l'alias a changé de modèle entre deux passages) est rejugé. L'en-tête du résumé nomme les modèles juges
des avis gardés et les versions de Claude Code des essais ; plus d'un est signalé. Un passage qui garde tous les avis ne lance
aucune session du juge : il ne peut pas savoir quel modèle l'alias sert aujourd'hui, et la sortie le dit. `--juger <sortie>
--verifier-juge` rejuge un avis gardé (une session) pour le lire ; si le modèle a changé, tous les avis sont rejugés.

Un avis gardé porte une empreinte du brief entier que le juge a lu (son texte, le but, le défaut, le rapport) et de l'alias
demandé : un rapport modifié, un brief réécrit ou un autre `--juge` le font rejuger. Le rapport est relu après l'appel au juge :
changé pendant l'appel, l'avis n'est pas gardé. En fin de passage, chaque avis gardé est comparé au rapport sur disque : un
rapport changé pendant le jugement d'une autre revue rend l'avis « périmé », retiré du résumé comme du reste à faire.

Limite : le rang suit la famille, pas la version. Un `fable` ancien pourrait être plus faible qu'un `opus` récent ; les
identifiants exacts sont dans `resultats.json` pour le vérifier.

## Comment le jouer

Chaque revue et chaque avis est une session facturée. Le banc complet, 8 cas × 2 bras, fait 16 revues et 16 avis : ne le
lancer qu'à la demande du lead.

```sh
node scripts/banc-code-review.mjs --liste
node scripts/banc-code-review.mjs --jouer --cas silence-pull,temoin-config-yml           # 4 revues, 4 avis : un essai court
node scripts/banc-code-review.mjs --jouer --repetitions 2                                 # le banc : 32 revues, ordre des bras alterné
node scripts/banc-code-review.mjs --reprendre /tmp/banc-code-review-l1091/<horodatage>    # rejoue les revues en échec, puis juge
node scripts/banc-code-review.mjs --juger /tmp/banc-code-review-l1091/<horodatage>        # juge seulement : avis manquants ou périmés
```

Options de `--jouer` : `--cas a,b`, `--bras agent,code-review`, `--repetitions N`, `--modele m`, `--juge j`, `--niveau
low|medium|high|xhigh` (défaut `high`), `--sortie d` (défaut `$TMPDIR/banc-code-review-l1091/<horodatage>`). Une sortie qui a
déjà un `resultats.json` est refusée : `--reprendre` la continue. `--reprendre` et `--juger` acceptent `--juge j`. Un `--sortie`
relatif est rendu absolu (les dépôts montés et leur `origin` sont nommés par chemin absolu). Un bras cité deux fois est refusé.

`--jouer` écrit d'abord le plan entier dans `resultats.json`, puis joue chaque revue. La sortie garde :

- `<cas>-<bras>-<r>.essai-<n>.jsonl` : la sortie brute de chaque essai, écrite dès la fin de la session, avant tout le reste,
  par renommage (entière ou absente), et finie par une ligne `banc-arret` (code, signal, durée, version) ;
- `<cas>-<bras>-<r>.md` : le rapport du dernier essai ;
- `resultats.json` : le plan, les essais, les jugements, réécrit par renommage après chaque revue et chaque avis ;
- `resume.md` ; `depots/` : les dépôts montés ; `verrous/` : un fichier par prise du verrou.

Une revue coupée (réseau, quota, arrêt) est marquée « revue en échec (…) : relancer --reprendre », et la sortie du script le
redit avec la commande. `--reprendre` rejoue chaque revue sans rapport valable dans un dépôt remonté à neuf ; un essai dont la
sortie brute est sur disque mais que `resultats.json` n'a pas enregistré (arrêt entre les deux) est relu, pas relancé ; un essai
qui ne finit pas par sa ligne `banc-arret` (fichier tronqué) est rejoué dans la même commande. `--reprendre` et `--juger`
refusent une sortie dont `agents/code-reviewer.md` a changé depuis le début du banc (les deux bras ne relisent plus avec les
mêmes règles), ou dont un cas a changé (`resultats.json` garde l'empreinte de chaque dossier de cas, patch compris : un bras
relirait un autre lot que l'autre, sous le même nom).

Le verrou tient la sortie pendant `--jouer`, `--reprendre` et `--juger` : un second processus est refusé et nomme le détenteur.
C'est une suite de fichiers numérotés, `verrous/<rang>` ; le détenteur est celui du plus haut rang. Prendre le verrou, c'est
créer le rang suivant, d'un coup (lien d'un fichier déjà écrit), quand le plus haut rang est libéré ou que son processus est
mort. Personne ne retire, ne renomme ni ne réécrit le fichier d'un autre, et un rang ne sert qu'une fois : deux reprises du même
orphelin n'en gardent qu'une, et aucune ne peut déplacer le verrou neuf d'un vivant ni laisser la place à un troisième. Avant
chaque écriture le processus vérifie que le plus haut rang est toujours le sien, sinon il s'arrête sans rien écrire.

## Lire les résultats

Par bras : défauts connus vus et faux signalements sur les témoins (`signalements` > 0), sur les seuls avis tranchés ; non
jugés ; incertains ; rapports qui ne nomment aucun fichier de code du lot ; rapports `code-review` sans la ligne témoin ; temps
médian ; coût des revues, tous les essais compris ; coût du juge, avis remplacés compris (« +n non lu » : coût absent d'une
session coupée) ; essais en échec ; revues encore à rejouer. Une colonne « sans fichier du lot » ou « REVIEW.md non lu » non
nulle sur `code-review` dit peut-être que la cible ou les règles ont été mal lues : lire ces rapports d'abord. Puis lire chaque
rapport noté, comme pour L968 : un constat réel sur un témoin n'est pas un faux signalement.

Règle de décision, à la revue du 29-12 :

- `code-review` voit au moins autant de défauts connus que `agent`, sans plus de faux signalements, pour un coût au plus égal :
  proposer `/code-review` avec `REVIEW.md` à la place de l'agent dans la boucle de revue ;
- `code-review` voit moins : l'agent reste ;
- `code-review` gagne au prix de faux signalements ou de coût : décision du lead, chiffres en main.

Plus d'un avis sur cinq non tranché, pour un bras : rejouer `--juger` avant de conclure.

## Non vérifié

- Aucun banc facturé n'a tourné. La forme `/code-review high main...lot/<lot>`, la lecture de `REVIEW.md` sur `origin` et la
  ligne témoin n'ont été jouées qu'avec un faux `claude`. Le premier essai court le dira (colonnes « sans fichier du lot » et
  « REVIEW.md non lu », rapports).
- Que la ligne témoin soit recopiée prouve que `REVIEW.md` a été lu, pas que chaque règle a été suivie.
- La forme d'un vrai arrêt sur quota en `stream-json` (subtype, `is_error`, `api_error_status`) n'a pas été relevée sur une
  session facturée : les messages testés sont ceux que le projet reconnaît déjà (`isQuotaMessage`).
- Les modèles internes de `/code-review` ne sont pas connus : s'il facture un sous-agent `fable`, ses revues seront « sans juge
  possible » ; le premier essai court le dira.

## Résultats

Pas encore joué : le banc est facturé et attend le feu vert du lead.
