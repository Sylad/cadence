# L1280 : trace du run

Relevé par la session elle-même, le 31-12-2026, depuis son journal et ses sorties gardées. Il prouve les points de méthode du contrat, qu'aucun fichier de code ne montre.

## Commits du run

- `77e0c8aad` `fix(L1280): …` : L1280 et L1271, même besoin, un seul commit qui cite les deux.
- `8c85da7ff` `fix(L1286): …` : L1286 et son voisin L1185.
- `a02cac0cd` `chore(L1280): …` : contrat rempli. Un seul run, une seule fournée, d'après la fiche `tmp/fiches/cadence-L1280.md` (non versionnée).

## Lu avant de coder

- 12:21:34 : la fiche entière. 12:21:40 : L1280, L1271 et L1286 dans `.cadence/raf.yaml`, notes comprises. 12:24:58 : le voisin L1185.
- 12:21:50 : documentation officielle des hooks, https://code.claude.com/docs/en/hooks.md (`onFailure`, `updatedInput`, codes de sortie, délai), avant tout code de L1286.

## Le défaut montré avant la correction

- 12:27:04, code de départ, entrée `npx vitest run | tail -5` donnée au hook `pipe` : `"permissionDecision":"deny"`.
- 12:27:47, L1280 : `Tests  67 failed | 32 passed (99)`. 12:28:13, corrigé : `Tests  99 passed (99)`.
- 12:36, L1286 : `Tests  18 failed | 6 passed (24)`.

## Tests joués : toujours des fichiers liés au code touché

Le dépôt compte 889 fichiers de test ; aucun lancement ne les joue tous, et aucune porte n'a été jouée dans la session.

| Heure | Choix des fichiers | Résultat |
|---|---|---|
| 12:29 | `vitest related src/hook/claude-hook.ts` (ceux qui importent le fichier touché) | 320 fichiers, 5 414 verts, 8 sautés |
| 12:43 | fichiers citant le code et les docs touchés par L1286 | 127 fichiers, 2 417 verts, 1 sauté |
| 12:52 | après le délai du rappel `attente` dans `hooks/hooks.json` | 32 fichiers, 721 verts |
| 13:12 | défaut D1 : ancien code, puis corrigé | 10 rouges sur 41, puis 113 verts (3 fichiers) |
| 13:15 | fichiers citant le hook ou ses docs, après la relecture | 91 fichiers, 1 815 verts, 1 sauté |
| 13:20 | après la réécriture mot à mot de `src/hook/claude-hook.ts` | 6 fichiers, 195 verts |

Chaque nouveau lancement suit une modification du code. `test/hook-pipe-corrige-l1280.test.ts` a été rejoué en entier à 13:12 et à 13:20.

## Essais dans le vrai Claude Code 2.1.358

Dossier d'essai, `hooks/hooks.json` du lot, faux programme `cadence`, `npm test` qui sort en code 3. Commande demandée : `npm test | tail -1`.

| Cas | Résultat reçu par Claude |
|---|---|
| hook qui répond la correction (réponse recopiée du vrai code) | `Exit code 3`, `rouge` |
| garde plantée | `PreToolUse:Bash hook error: […]: faux cadence plante` |
| garde figée | `timed out; blocking because onFailure is "block"` |
| `cadence` absent | la commande passe, `rouge` |

Écart : un premier essai lançait le vrai `bin/cadence.js` par les hooks, ce que la consigne interdit ; refait avec le faux programme.

## Leçons des derniers refus, contrôlées sur le diff

| Leçon | Constat |
|---|---|
| a, vraie entrée | essais ci-dessus |
| b, appelants et doublons | gardes de `v2/src/socle.ts` et des réglages du banc traitées ; `v2/hooks/agents-lecture.mjs` laissé |
| c, docs | `docs/lead.md`, `docs/gardes.md`, `.cadence/carte.md`, aide de la CLI |
| d, source qui change ; i, pièce Markdown ; j, note datée | sans objet, raisons aux points 35, 45 et 46 du contrat |
| e, échec réel | `test/gardes-panne-l1286.test.ts` |
| f, reformulations | `test/hook-pipe-corrige-l1280.test.ts` |
| g, remèdes joués | en partie, raison aux points 41 et 42 |
| h, geste nominal | premier cas des essais ci-dessus |

## Rapport, une ligne par lot

| Lot | Statut | Commit | Test |
|---|---|---|---|
| L1280 + L1271 | corrigé, sauf le critère 4 (3 commandes du 29-12 absentes du dépôt) | `77e0c8aad` | `test/hook-pipe-corrige-l1280.test.ts` |
| L1286 | corrigé | `8c85da7ff` | `test/gardes-panne-l1286.test.ts`, `v2/test/gardes-panne-l1286.test.ts` |
| L1185 (voisin) | corrigé ; laissé : la ligne de `lead tour` pour un dossier sans `gardes:`, contraire à l'activation sur demande | `8c85da7ff` | les mêmes |

## Vu en passant, non traité (hors périmètre)

- `timeout 60 npx vitest run | tail` n'est pas reconnu comme une porte.
- Le mot `PIPESTATUS` dans un commentaire désactive le hook.

## Lignes portées par le dernier commit du run

- RELECTURE : 6 défaut(s) trouvé(s), 4 corrigé(s)
- DÉCISION-LEAD : les 3 commandes refusées du 29-12 ne sont pas dans le dépôt, faut-il les fournir pour le critère 4 de L1280 ? Recommandation : oui, les ajouter au test dans un petit lot, sans retenir la livraison.

## La relecture

Une seule, à 13:05, tests verts, par un sous-agent neuf (outil Agent, `general-purpose`). Extrait de sa consigne :

> Demande : champ `demande` et liste `points` de `.cadence/contrats/L1280.json`, et la fiche […]. Diff à lire toi-même : `git diff 72ecce15d..HEAD` […].
> Juger chaque commit séparément. Si l'un rend l'outil pire qu'avant en usage normal, nommer le lot et le sha. […] Contrôler chaque critère de la demande et de la fiche […].
> Jamais la suite de tests entière : seulement des fichiers ciblés.

Suites données : D1, D3, D5 et D6 corrigés ; D2 (ordre de retrait) et D4 (refus voulu par L1286) laissés. Aucun défaut antérieur au run n'a été corrigé.
Les sha du rapport sont ceux d'avant la refonte des commits : `61bca4626` est devenu `77e0c8aad`, `dbbe28cf5` est devenu `8c85da7ff`.
Son rapport, sans retouche hors niveaux de titre :

### Rapport : Verdicts

| Lot | sha | Pire qu'avant | Verdict |
|---|---|---|---|
| L1280 + L1271 | 61bca4626 | **Oui, pour une forme** : `porte \| grep -q … && … \|\| …` | À corriger avant livraison (D1). Le cas courant `\| tail` est bon. |
| L1286 + L1185 | dbbe28cf5 | Non | Livrable après correction de la doc (D3). |

Attention : 61bca4626 ne se retire pas seul (D2). Mieux vaut le corriger que le retirer.

### Rapport : Défauts

Les scripts sont restés dans `/tmp/revue-l1280-sem-xjF9` et `/tmp/revue-l1286-4h9j`. Ils se lancent depuis le dépôt.

**D1 : la correction inverse le résultat d'un test par `grep`. Bloquant.**
- **Où :** `src/hook/claude-hook.ts`, `pipeAnswer` (vers la l. 236).
- **Introduit par :** 61bca4626. Usage normal : oui.
- **Scénario :** des tests rouges, dont la sortie contient « FAIL ». Avec `pipefail`, le pipe échoue même si `grep` a trouvé le mot : la branche « rien trouvé » est jouée.
- **Avant (72ecce15d) :** les trois commandes ci-dessous étaient refusées.
- **Commande :** `npx tsx /tmp/revue-l1280-sem-xjF9/hook.ts /tmp/revue-l1280-sem-xjF9/c.json`, puis les commandes d'origine et corrigées jouées dans bash avec de faux `npx` et `tsc` en échec.

| Commande | Telle quelle | Corrigée par le hook |
|---|---|---|
| `npx vitest run 2>&1 \| grep -q FAIL && echo ROUGE \|\| echo VERT` | ROUGE | **VERT**, code 0 |
| `if npx vitest run 2>&1 \| grep -q FAIL; then echo ROUGE; else echo VERT; fi` | ROUGE | **VERT**, code 0 |
| `tsc --noEmit \| grep src/foo \|\| echo 'aucune erreur dans foo'` | l'erreur | l'erreur, **puis « aucune erreur dans foo »** |

- `git push 2>&1 | grep -q rejected && echo REFUSE || echo POUSSE` reçoit la même réécriture (non jouée dans bash).
- La ligne « corrigé : pipefail ajouté » ne prévient pas de cette inversion.
- Aucun test ne couvre cette forme.
- **Correction conseillée :** garder le refus quand le résultat d'un pipe finissant par `grep` sert de condition (`&&`, `||`, `if`, `while`, `!`), et tester ces trois commandes.

**D2 : le premier commit ne se retire pas seul. Gênant.**
- **Où :** `docs/lead.md`, `src/cli.ts`, `src/hook/claude-hook.ts`, `test/golden/lecture--aide.txt`.
- **Introduit par :** dbbe28cf5, qui modifie les mêmes endroits. Usage normal : seulement en cas de retrait.
- **Commande :** dans un clone neuf, `git revert --no-edit 61bca4626` donne « could not revert », avec ces 4 fichiers en conflit.
- `git revert --no-edit dbbe28cf5` passe sans conflit. Retirer les deux dans l'ordre inverse est la voie probable, non essayée jusqu'au bout.

**D3 : la doc promet plus que le code quand `cadence.yaml` est cassé. Gênant.**
- **Où :** `docs/gardes.md` (tableau « A guard that breaks down »), `changelog.d/L1286.md`, `src/gardes/tour-gardes.ts` (`lignesGardes`).
- **Introduit par :** dbbe28cf5 pour les phrases ; le code de `tour-gardes.ts` est préexistant. Usage normal : non.
- **Commande :** `npx tsx /tmp/revue-l1286-4h9j/g.mts`, cas « yaml casse + arret ».
- **Faute non nommée par `lead tour` :** `tourGardesLines` rend `[]`, alors que la doc dit que `cadence lead tour` nomme la faute. `verifierGardes` la nomme bien. Avec une simple valeur refusée, les deux la nomment.
- **`arret` ne garde plus rien :** `cadence run "x"` à 22 h, avec `arret: on`, passe (code 0, aucun refus). La doc dit « every guard stays on ». Le message de commit déclare cette limite, pas la doc.

**D4 : un `cadence` qui plante refuse tous les appels Bash, même sans clé `gardes:`. Mineur.**
- **Où :** `hooks/hooks.json`, et `bin/cadence.js` l. 6 (`process.cwd()` au chargement).
- **Introduit par :** dbbe28cf5. Usage normal : non.
- **Commande :** `node /tmp/revue-l1286-4h9j/h.mjs /tmp/revue-l1286-4h9j`, avec un faux `cadence` en code 1. Avant : code 0 partout. Après : code 2 pour `processus`, `pipe` et `arret`.
- C'est voulu et documenté pour une panne. Reste un cas possible, un dossier courant supprimé (worktree retiré) : `process.cwd()` simulé en erreur lève une exception dans `processus` et `arret`.

**D5 : le premier remède du refus `set +o pipefail` échoue si on l'ajoute devant la commande entière. Mineur.**
- **Où :** `pipeReason`, `src/hook/claude-hook.ts` l. 217. Introduit par 61bca4626. Usage normal : rare.
- **Commande :** `npx tsx /tmp/revue-l1280-sem-xjF9/hook.ts /tmp/revue-l1286-4h9j/c2.json`. `set -o pipefail; set +o pipefail; npm test | tail` est de nouveau refusé.
- Le message devrait dire de retirer `set +o pipefail`.

**D6 : coquille. Mineur.**
- **Où :** `docs/lead.md:105`, « `tee` a pipe quoted in a string » : il manque une virgule après `tee`. Introduit par 61bca4626.
- **Commande :** `grep -o ".\\{120\\}a pipe quoted.\\{60\\}" docs/lead.md`.

**Vu en passant, préexistant pour les deux premiers (d'après la lecture du code) :**
- `timeout 60 npx vitest run | tail -3` n'est pas reconnu comme une porte.
- Le mot `PIPESTATUS` dans un simple commentaire désactive le hook.
- `npx vitest run -t -h | tail` passe pour une demande d'aide (61bca4626, très rare).

### Rapport : Critères

| Critère | État | Preuve |
|---|---|---|
| L1280-1, pipefail posé et code réel | Tenu, sauf effet de bord D1 | `test/hook-pipe-corrige-l1280.test.ts`, 11 formes jouées dans bash |
| L1280-2, pipefail ou PIPESTATUS déjà là | Tenu | mêmes tests ; `#!/bin/bash` + `set -euo pipefail` non touché |
| L1280-3, ligne visible | Tenu | `systemMessage` et `additionalContext` testés |
| L1280-4, les 3 commandes du 29-12 | **Non tenu**, déclaré dans le commit et le test | commandes absentes du dépôt, remplacées par d'autres commandes réelles |
| L1280-5, doc à jour | Tenu, à la coquille près | `docs/lead.md:105` |
| L1271, réécrire et le dire en une ligne | Tenu | mêmes tests |
| L1271, refuser seulement si impossible | Tenu à la lettre ; D1 montre qu'il faut aussi refuser quand la réécriture change le sens | `pipeAnswer` |
| L1271, `--help` n'est pas une porte | Tenu | 6 formes testées |
| L1286, garde plantée, figée ou sans entrée | Tenu | `h.mjs` : code 2 ; entrée vide ou tronquée de `pipe` : code 2 avec la cause |
| L1286, garde introuvable | **Partiel**, choix documenté | `cadence` absent du PATH : averti, rien n'est bloqué |
| L1286, 4 hooks et lecture des pièces | Tenu | `hooks/hooks.json`, `v2/briefs/settings-*.json` |
| L1286, `onFailure: block` | Tenu | idem ; conforme à `/tmp/doc/hooks.md` l. 1022-1080 |
| L1185, réglage illisible | Partiel | D3 |
| Un commit par lot, L1280 et L1271 ensemble | Tenu | `git log` |
| Chaque commit retirable seul | **Non tenu** pour 61bca4626 | D2 |
| Remèdes joués | Partiel | D5 |
| Ligne « RELECTURE : » du dernier commit | Absente | à ajouter après cette relecture |

**Tests ciblés :** 192 verts sur 7 fichiers à la racine, 2 verts dans `v2/test/gardes-panne-l1286.test.ts`. Dans le clone, 61bca4626 seul donne 99 verts sur les 3 fichiers du hook pipe. Les tests dont l'attendu a changé suivent le comportement demandé ; je n'en ai pas vu d'affaibli.

### Rapport : Non vérifié

- Le comportement dans une vraie session Claude Code : `updatedInput` en mode auto (la doc dit qu'il peut être refusé dans certaines sessions), délai de 30 s, dossier courant supprimé.
- `claude plugin disable cadence@cadence`, qui toucherait `~/.claude`.
- La sortie complète de `cadence lead tour` : seule la fonction qui produit les lignes de gardes a été jouée.
- Les autres tests v2 modifiés (5 fichiers), non rejoués.
- Les points de méthode du run (durées, ordre des essais), invisibles dans le diff.

Une de mes commandes a été bloquée par la vérification de sécurité, car elle contenait une suppression de dossier. Je l'ai refaite sans suppression. Aucun fichier du dépôt n'est modifié.
