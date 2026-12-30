# Retraits de la 3.1.0 — liste finale pour le compte pro (L1040)

La 3.1.0 est une version **mineure** qui retire ce qui ne servait plus (décision de Sylvain le 2026-12-03 à 20 h 16 :
3.1.0, pas 4.0.0). Elle suit le relevé du compte perso et la réponse du compte pro du 2026-12-04
(`reponse-usage-cadence-pro-2026-12-04.md`, `releve-cadence-pro-2026-12-04.md`) et le §4 de
[nettoyage-L1029.md](nettoyage-L1029.md). Rien n'est publié par le lot L1040 : la version du paquet ne bouge pas.

Chaque retrait répond par une ligne qui nomme son remplaçant, au lieu de « commande inconnue ». Le CHANGELOG les donne
sous *Removed* (fragment `changelog.d/L1040.md`).

## 1. Ce qui est retiré, et par quoi le remplacer

| Retiré | Ce que dit cadence si on s'en sert | Remplaçant |
|---|---|---|
| `cadence orchestrate` (tous ses modes étaient coupés depuis 3.0.0 ; il reste le message, sorti de l'aide) | `cadence orchestrate est retiré (3.1.0) : …`, code 2 | `cadence run "<demande>" --lot <lot>` pour faire un lot ; `cadence run --liste` pour suivre les runs ; `cadence lead tour` pour les créneaux libres |
| clé `orchestrate:` de `cadence.yaml` (lue avec un avertissement depuis L855) | la porte est **refusée** : `cadence.yaml : orchestrate: (ancien nom de porte:) n'est plus lue depuis 3.1.0 : la porte est refusée plutôt que jouée sans test ni build — cadence migrate la renomme porte:` (`verify --gate`, porte de `cadence run`, pre-push, `config set`) | `porte:` ; `cadence migrate` renomme la clé (il lit encore l'ancienne) |
| `cadence config set orchestrate.<clé>` | projet sauté : `poser porte.<clé>` | `cadence config set porte.<clé>` |
| plan hérité `docs/plan/raf.yaml` | seul : refus de toute commande qui charge le plan, `cadence migrate le déplace vers .cadence/raf.yaml` ; `raf init` refuse à côté ; `lead tour` garde le projet et dit le refus sur sa ligne. À côté de `.cadence/raf.yaml` : ignoré, une ligne sur stderr | `.cadence/raf.yaml` ; `cadence migrate` (ou `raf migrate`) le déplace. Un chemin donné par `--file`, `RAF_FILE` ou `plan:` reste lu tel quel |
| `raf did <lot> ["texte"]` | `raf did est retiré (3.1.0) : …`, code 2 | `raf done <lot>` (depuis L1290) : le lot revient à faire, daté du jour, et le « dû depuis N j » repart ; `raf note <lot> "texte"` pour un texte. Avant L1290, `raf done` arrêtait la récurrence et il fallait poser `last:` à la main |
| `raf quickwins [--by champ] [--max j]` | `raf quickwins est retiré (3.1.0) : …`, code 2 | la section « Gains rapides » de `cadence session start` (mêmes lots : prêts, ≤ 0,25 j ou ⚡, les non estimés à part) ; `raf now` pour les lots prêts |
| alias `docs-ok` / `docs_ok` / `docsOk` | rien : aucun code ne les lisait comme alias | un nom par couche, inchangé : la commande `raf docs-ok`, la clé `docs_ok` du plan, le champ `docsOk` du code. Seule la doc qui annonçait « trois orthographes » change |
| alias `express` / `light` / `small` du seuil de `quickwins` | rien : aucun code ne les lisait | le seuil d'un gain rapide est 0,25 j ; `review.smallLines` (lot « small » de la revue) n'est pas touché |

Selon votre réponse, aucun de vos hooks, scripts ou CI n'appelle ce qui part (`cadence lead tour`, `cadence run --liste`,
`cadence --version` restent), et aucun de vos dépôts n'a encore `orchestrate:` ni `docs/plan/raf.yaml`.
`raf did` et `raf quickwins` n'apparaissaient chez vous qu'en texte. `cadence orchestrate` comptait 783 appels, tous
avant le 27-11, quand il ne faisait déjà plus que renvoyer vers `cadence run`.

## 2. Ce qui est gardé

- `raf public`, `raf title`, `raf uses`, `raf visible` : gardés, aide et comportement inchangés.
- `cadence lead hold` et `cadence lead release` : gardés.
- Tout ce que vous avez demandé de garder : `cadence run --liste`, `raf commits`, `raf show`, `raf note`, `raf ignore`,
  `raf attente`, `raf demande`. `raf plan`, `raf import` et `raf export` ne sont pas retirés non plus.
- Le dossier `~/.cadence/orchestrate/` (`holds/`, `hud-context/`, `hud-quota.json`, `slots/`, `waiters/`) : **il n'est pas
  renommé**. cadence-hud et vos scripts le lisent toujours au même endroit.

## 3. Réponse : faut-il poser `CADENCE_HOME` ?

**Non.** Le dossier garde son nom en 3.1.0, il n'y a donc pas de repli à prévoir et rien à poser. `CADENCE_HOME` reste
ce qu'il était : une option pour mettre tout le dossier ailleurs, pas un prérequis.

## 4. À savoir aussi : les imports profonds de `dist/` (depuis L1037)

Depuis L1037, les sources de `src/` sont rangées par domaine (`plan/`, `deliver/`, `porte/`…), et `dist/` suit. Le paquet
ne déclare pas d'`exports` : seul `dist/cli.js`, que `bin/cadence.js` appelle, garde son chemin. **Tout import profond
de `dist/<fichier>.js` autre que `dist/cli.js` casse** (par exemple `dist/plan.js` est devenu `dist/plan/plan.js`). Ces
chemins n'ont jamais fait partie de la surface garantie ([stabilite.md](../stabilite.md)). Si un de vos outils en importe
un, passez par la ligne de commande (`raf … --json`, `cadence … --json`) ou dites-le-nous avant de monter de version.

## 5. Avant la publication

Cette liste est celle qui sera envoyée dans la boîte du compte pro avant la publication de la 3.1.0, comme promis
dans la question du 04-12. Pour un dépôt pas encore migré, `cadence migrate --dry-run` montre ce qui changerait, puis
`cadence migrate` déplace le plan et renomme la clé.
