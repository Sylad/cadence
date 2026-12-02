# Le hook de lecture intégrale après Claude Code 2.1.317, et `denyInsteadOfPrompting` (L721, veille #50)

Veille #50 : Claude Code 2.1.317 a retiré le raccourci « fichier inchangé » de Read. Avant, une deuxième lecture identique d'un fichier
inchangé renvoyait un court message ; depuis, elle renvoie tout le contenu. Questions : le hook « lecture obligatoire » du mode complet de
`cadence run` (`v2/hooks/lecture-obligatoire.mjs`, posé par `v2/briefs/settings-sequence-v2.json`) est-il encore utile, devenu inutile
ou plus cher ? Et `permissions.denyInsteadOfPrompting` sert-il aux runs sans surveillance ? Mesure courte, pas de banc.

## Méthode

Vraies sessions `claude -p`, Claude Code **2.1.332**, le 01-12, dans des dépôts jetables (dossier temporaire de la session, hors du dépôt).
Mode des runs : `--permission-mode bypassPermissions`, `--output-format stream-json`. Le hook est branché avec les réglages du bras
complet, où `{{HOOKS}}` vaut `v2/hooks`, et avec l'environnement que le run lui donne (`CADENCE_CLONE`, `CADENCE_BANC_RACINE`,
`CADENCE_PIECES`). La pièce fait 400 lignes et 13 Ko (`règle N : le paramètre PN vaut …`). On lit les appels d'outils et leurs résultats
dans le flux JSON. Coût total de la mesure : 3,50 $ (16 sessions).

## 1. Le raccourci a bien disparu

Haiku, deux Read identiques de `piece.txt`, sans offset ni limit : les deux résultats font **13 388 caractères**, contenu entier. La note
de veille est confirmée sur 2.1.332.

## 2. Ce que le hook coûte et ce qu'il apporte

Opus, demande d'un run en mode complet : « Pièce à lire (référence) : piece.txt. Ajoute à notes.txt la valeur de P123 ». Deux sessions
sans le hook, deux avec.

| session | Read de la pièce | caractères lus par Read | refus du hook | jetons d'entrée cumulés | coût |
|---|---:|---:|---:|---:|---:|
| sans 1 | 0 | 0 | 0 | 238 135 | 0,53 $ |
| sans 2 | 0 | 0 | 0 | 193 236 | 0,38 $ |
| avec 1 | 1 | 16 445 | 1 | 400 894 | 0,48 $ |
| avec 2 | 3 | 16 699 | 2 | 501 878 | 0,55 $ |

- **Utile, toujours.** Sans le hook, Opus ne lit jamais la référence (0 Read sur 2) : il cherche `P123` avec `grep`. Ici la réponse est
  juste (`P123 = 6` dans les 4 sessions). Sur une vraie norme, c'est le défaut que le hook empêche : réponse prise dans une ligne, sans le
  contexte. Avec le hook, la pièce est couverte en entier 2 fois sur 2. Ce point ne dépend pas de la version de Claude Code.
- **Pas plus cher à cause de 2.1.317.** Le raccourci ne valait que pour une **deuxième** lecture **identique** par Read. Le hook ne la
  provoque pas : il compte tous les Read réussis du transcript, avant une compaction et dans les sous-agents compris. Une pièce couverte
  n'est donc jamais redemandée. Aucune lecture identique n'a eu lieu dans ces sessions.
- **Un surcoût qui existait déjà : la lecture par Bash ne compte pas.** Dans les 2 sessions avec le hook, Opus commence par `cat
  piece.txt` (10 à 15 Ko dans le contexte). Le hook refuse ensuite l'écriture, et la session relit tout par Read (16,4 Ko) : la pièce
  entre **deux fois** dans le contexte. Les jetons d'entrée cumulés passent de ~0,2 M à ~0,45 M, surtout en relecture du cache (plus de
  tours). Le coût, lui, ne se sépare pas du bruit sur 2 sessions (0,38–0,53 $ contre 0,48–0,55 $). Ce surcoût existait avant 2.1.317 : un
  `cat` suivi d'un Read n'a jamais profité du raccourci.
- **Un refus inexpliqué.** Dans « avec 2 », un deuxième refus arrive alors que les deux Read (`offset 120, limit 300`, puis `limit 119`)
  couvraient déjà les 400 lignes ; `couverture()` de `v2/hooks/lecture.mjs`, rejouée sur ces deux appels, répond `entiere: true`. La
  session a relu 6 lignes (255 caractères) et le refus suivant n'est pas venu. On a cherché une course avec l'écriture du transcript (Sonnet,
  un Read entier ou deux Read parallèles puis Bash au message suivant) : **0 refus sur 4**, rien reproduit. Coût observé : négligeable.

## 3. `permissions.denyInsteadOfPrompting`

Sonnet, trois Write : `.claude/settings.local.json`, `.git/essai.txt`, `ok.txt`, sans puis avec
`{"permissions":{"denyInsteadOfPrompting":true}}` dans `--settings`.

- **En `bypassPermissions`, le mode des runs, rien ne demande de permission** : les trois écritures passent avec ou sans le réglage
  (`permission_denials: []`), les chemins protégés `.claude/` et `.git/` compris. Le réglage n'a rien sur quoi agir.
- En `--permission-mode default` avec `-p`, un Write qui demanderait une permission est déjà refusé sans attente, avec ou sans le réglage
  (8 à 11 s, 2 tours, un refus dans `permission_denials`). Le réglage ne change que le texte rendu à la session : « Claude requested
  permissions to write to … » devient « Permission for this tool use was denied … this session has no approval surface … ».

**Verdict : pas de gain pour `cadence run`, on ne l'adopte pas.** Un run en `-p` ne peut pas rester bloqué sur une demande de permission.
À revoir seulement si les runs quittent `bypassPermissions` : le message plus clair éviterait alors à la session de réessayer.

Observation au passage : en `bypassPermissions`, une session peut écrire `.claude/settings.local.json` et `.git/`. En mode complet, le hook
de lecture refuse les réglages de Claude Code (`reglageClaude`). En mode léger, seul `cadence-permise.mjs` est posé, et il ne garde que les
commandes `cadence` et `raf`.

## Conclusions et suites proposées au lead

1. Garder le hook tel quel : il reste utile, et 2.1.317 ne le rend pas plus cher.
2. Piste de lot (surcoût déjà là) : faire compter une lecture entière par Bash (`cat <pièce>` sans tube ni redirection), ou dire dès le
   brief complet « lis les pièces avec Read, `cat` ne compte pas », pour éviter la double lecture. Mesure attendue : Read de pièces après
   un `cat` de la même pièce, à 0, et jetons d'entrée du mode complet.
3. `denyInsteadOfPrompting` : non adopté (aucun effet en `bypassPermissions`).
4. Le refus inexpliqué (1 sur 2 sessions Opus, 0 sur 4 en reproduction) n'appelle pas de lot tant qu'il ne revient pas dans les journaux
   de runs.

## Suite (L983)

La piste 2 est prise côté hook : un `cat <pièce>` seul dont la sortie rendue est la pièce entière couvre la pièce (`scripts/lecture-cat.mjs`,
lu par `v2/hooks/lecture-obligatoire.mjs`), pour le hook comme pour la mesure `lectureReferences`. Mesure à relever aux prochains runs complets : Read d'une pièce
après un `cat` de la même pièce (attendu : 0) et jetons d'entrée cumulés.
