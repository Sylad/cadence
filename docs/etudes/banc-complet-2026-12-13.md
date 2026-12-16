# Banc complet du 13-12 rouge : étude (L1183)

Rapport : `~/bench-cadence/rapports/2026-12-13-2049-59590e222e61.md` (mini-blue). Deux constats au titre du lot :
relecture aveugle à 1/3 avec, au banc 3 (`3-ol-companion-L241`), « attendu : non » pour cadence-run ; et la fiche
d'environnement qui disait le hook `lecture-obligatoire` « chargé dans 1 session sur 3 » du bras cadence-run.

**Pièces absentes.** L'étude a été faite le 16-12 sur dark-blue. Le rapport et les transcripts n'y sont pas :
`~/bench-cadence` n'existe pas sur cette machine. Ce qui suit vient donc du code qui a produit la fiche, sans relecture
du rapport. La partie « attendu : non » n'a pas pu être étudiée (voir « Reste à faire »).

## 1. « Chargé dans 1 session sur 3 » : ce n'était pas un hook perdu

Le bras `cadence-run` est déclaré `aiguillage: true`. `brasLance` (`v2/src/bench/bras.ts`) appelle `aiguiller`
(`v2/src/run/aiguillage.ts`) **banc par banc**. Le résultat dépend des pièces données et des mots de
`references.run` présents dans la demande :

| Mode | Bras rendu | `--settings` | Hook (nom à la fiche) |
|---|---|---|---|
| complet | `sequence-v2d` | `settings-sequence-v2.json` | `PreToolUse[…] lecture-obligatoire.mjs (réglages du bras)` |
| léger | `A` | `settings-banc.json` (garde minimale, `reglagesAuBanc`) | `PreToolUse[…] lecture-obligatoire.mjs --recherche (réglages du bras)` |

`nomHook` (`scripts/environnement-banc.mjs`) garde les arguments du script, donc les deux hooks ont deux noms. Un
banc court compte 3 bancs, donc 3 sessions. Si un banc part en mode complet et deux en mode léger, le relevé additionné
(`ajouterHooks`) donne exactement :

- `lecture-obligatoire.mjs` : `chargees` 1 sur 3 sessions → « ⚠ chargé dans 1 session(s) sur 3 » ;
- `lecture-obligatoire.mjs --recherche` : `chargees` 2 sur 3 → « ⚠ chargé dans 2 session(s) sur 3 ».

Ce ⚠ était fait pour un **greffon** absent du `system/init` d'une session. Les hooks des réglages du bras, eux, sont lus
dans les arguments de la session (`hooksDuBras`), avant son lancement. Pour eux, `chargees` compte donc les sessions qui
ont **reçu** ces réglages, et pas un chargement constaté. Avec l'aiguillage, une partie seulement des sessions les
reçoit, et c'est voulu. Le test `v2/test/hooks-aiguillage-l1183.test.ts` rejoue trois bancs aiguillés avec `lancerBras` :
il retrouve les deux noms et les comptes 1/3 et 2/3. Il était rouge avant le correctif.

**Correctif.** La fiche écrit maintenant `donné à c session(s) sur N (aiguillage)`, sans ⚠, pour un hook dont la source
est `réglages du bras`. Cela vaut aussi pour un nom suivi d'une empreinte `#xxxxxx`. Rien ne change dans deux cas :

- un greffon absent d'une session garde « ⚠ chargé dans », même quand sa commande contient le texte « (réglages du bras) » ;
- une session qui a reçu le hook, avait à l'appeler et ne l'a pas fait garde « ⚠ jamais appelé » ou « ⚠ appelé dans ».

Les rapports d'avant se relisent de la même façon : le ⚠ disparaît des lignes de réglages du bras.

**Limite.** Un fichier `--settings` illisible au moment où `hooksDuBras` le lit ne déclare aucun hook. La session
paraît alors simplement ne pas l'avoir reçu, sans ⚠. Cette limite existait avant L1183. Dans un bras non aiguillé,
tous les bancs reçoivent les mêmes réglages : une absence partielle n'y peut venir que de ce cas.

**Conséquence pour L1184 (D-68, point 2).** Le contrôle « hooks de chaque bras chargés dans toutes les sessions » ne
peut pas exiger qu'un hook de réglages soit présent dans N sessions sur N pour cadence-run. Il doit exiger que chaque
session ait chargé et appelé **les hooks de ses propres réglages**, ceux du mode choisi par l'aiguillage. Sinon,
« instrument invalide » serait déclaré à chaque banc court qui contient un banc en mode complet.

## 2. L241 « attendu : non » côté cadence-run : non étudié

Sans le rapport ni les transcripts, il n'y a pas de cause établie. Une piste découle de la section 1 et se vérifie en
quelques minutes sur mini-blue : savoir **quel banc** est parti en mode complet. Si c'est `3-ol-companion-L241`, alors
cadence-run n'y jouait pas le brief de A. Il jouait `bras-sequence-v2d.md`, avec le hook de lecture obligatoire. Le
« non » serait alors un écart entre deux briefs différents, pas du bruit entre deux sessions du même brief. Les
séances passées montrent déjà une différence de méthode sur ce banc
([banc-L945-2026-11-29.md](banc-L945-2026-11-29.md) : cadence-run y lançait l'app 6 fois sur 6, A 3 fois sur 6).

### Reste à faire (sur mini-blue, sans relancer de banc)

1. Dans le rapport, repérer la session qui porte `lecture-obligatoire.mjs (réglages du bras)` sans `--recherche` : c'est
   elle qui est partie en mode complet. Relever son banc.
2. Dans le jugement mécanique de L241, relire la justification de « attendu : non » pour cadence-run, et le diff de son
   clone s'il a été gardé.
3. Dans le transcript de la session cadence-run de L241 : y a-t-il eu des refus « Lis d'abord en entier » ? Une question
   posée ? Un arrêt sur échec ? Une fin avant le commit ?
4. Pour la relecture aveugle 1/3 : relever les deux bancs où A a été préféré et le mode de cadence-run sur chacun. En mode
   léger, les deux bras jouent le même brief : une préférence pour A n'y est que de la variance entre deux sessions.
