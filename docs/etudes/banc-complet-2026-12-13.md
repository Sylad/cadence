# Banc complet du 13-12 rouge : étude (L1183)

Rapport : `~/bench-cadence/rapports/2026-12-13-2049-59590e222e61.md` (mini-blue). Deux constats au titre du lot :
relecture aveugle à 1/3 avec, au banc 3 (`3-ol-companion-L241`), « attendu : non » pour cadence-run ; et la fiche
d'environnement qui disait le hook `lecture-obligatoire` « chargé dans 1 session sur 3 » du bras cadence-run.

**Pièces.** La section 1 a été faite le 16-12 depuis le code qui a produit la fiche. La section 2 vient du rapport réel
(`2026-12-13-2049-59590e222e61.md` et `.json`, avec les `resultat.json` des bancs), relu le 16-12 par le lead et par
les deux relecteurs de la revue L1183. Le JSON dit le mode de cadence-run banc par banc : L239 léger, L241 et L160 complets.

## 1. « Chargé dans 1 session sur 3 » : ce n'était pas un hook perdu

Le bras `cadence-run` est déclaré `aiguillage: true`. `brasLance` (`v2/src/bench/bras.ts`) appelle `aiguiller`
(`v2/src/run/aiguillage.ts`) **banc par banc**. Le résultat dépend des pièces données et des mots de
`references.run` présents dans la demande :

| Mode | Bras rendu | `--settings` | Hook (nom à la fiche) |
|---|---|---|---|
| complet | `sequence-v2d` | `settings-sequence-v2.json` | `PreToolUse[…] lecture-obligatoire.mjs (réglages du bras)` |
| léger | `A` | `settings-banc.json` (garde minimale, `reglagesAuBanc`) | `PreToolUse[…] lecture-obligatoire.mjs --recherche (réglages du bras)` |

`nomHook` (`scripts/environnement-banc.mjs`) garde les arguments du script, donc les deux hooks ont deux noms. Un
banc court compte 3 bancs, donc 3 sessions. Le 13-12, deux bancs sont partis en mode complet (L241, L160) et un en mode
léger (L239). Le relevé additionné (`ajouterHooks`) donne exactement les deux lignes de la fiche réelle (ligne 7 du rapport) :

- `lecture-obligatoire.mjs --recherche` : `chargees` 1 sur 3 sessions → « ⚠ chargé dans 1 session(s) sur 3 » ;
- `lecture-obligatoire.mjs` : `chargees` 2 sur 3 → « ⚠ chargé dans 2 session(s) sur 3 ».

Le titre du lot prête le « 1 sur 3 » au hook sans `--recherche` : c'est l'inverse.

Ce ⚠ était fait pour un **greffon** absent du `system/init` d'une session. Les hooks des réglages du bras, eux, sont lus
dans les arguments de la session (`hooksDuBras`), avant son lancement. Pour eux, `chargees` compte donc les sessions qui
ont **reçu** ces réglages, et pas un chargement constaté. Avec l'aiguillage, une partie seulement des sessions les
reçoit, et c'est voulu. Le test `v2/test/hooks-aiguillage-l1183.test.ts` rejoue trois bancs aiguillés avec `lancerBras` :
il retrouve les deux noms et des comptes complémentaires (un banc complet et deux légers : 1/3 et 2/3, la même cause que
le 2/3 et 1/3 du 13-12). Il était rouge avant le correctif.

**Correctif.** La fiche écrit maintenant `donné à c session(s) sur N (aiguillage)`, sans ⚠, pour un hook dont la source
est `réglages du bras`, quand **chaque** session du relevé était aiguillée et a reçu des hooks de ses réglages (compte
`aiguillees` du relevé, posé par `lancerBras` pour un bras `aiguillage: true`). Cela vaut aussi pour un nom suivi d'une
empreinte `#xxxxxx`. Le ⚠ reste dans tous les autres cas :

- un greffon absent d'une session garde « ⚠ chargé dans », même quand sa commande contient le texte « (réglages du bras) » ;
- une session qui a reçu le hook, avait à l'appeler et ne l'a pas fait garde « ⚠ jamais appelé » ou « ⚠ appelé dans » ;
- un bras **non aiguillé** (A, par exemple) dont une session n'a pas reçu un hook de ses réglages garde « ⚠ chargé dans » :
  tous ses bancs reçoivent les mêmes réglages, une absence partielle y est une anomalie (un `--settings` illisible au
  moment où `hooksDuBras` le lit ne déclare aucun hook) ;
- une session d'un bras aiguillé qui n'a reçu **aucun** hook de ses réglages (même cause) n'est pas comptée aiguillée :
  le bras garde son « ⚠ chargé dans », et la ligne ajoute « ⚠ aucun hook des réglages du bras dans k session(s) sur N ».
  Cette mention reste quand **toutes** les sessions sont dans ce cas : il n'y a alors plus aucun hook à nommer, et
  « aucun chargé » seul, sans ⚠, cachait l'anomalie (second avis de la revue du 16-12) ;
- deux commandes **différentes** de même nom (le même script dans deux dossiers), données chacune à une session ou à un
  banc, gardent deux comptes « nom #empreinte ». Avant, l'empreinte n'était posée que pour deux homonymes d'une même
  session : d'une session à l'autre, les deux commandes s'additionnaient sous un seul nom, « chargé partout ». Le
  relevé garde maintenant l'empreinte de la commande de chaque nom (`commandes`), `compterHooks` et `ajouterHooks`
  séparent dès qu'une seconde commande paraît.

Un rapport d'avant ce correctif n'a pas le compte `aiguillees` : on ne peut plus y savoir quelles sessions étaient
aiguillées, il garde son « ⚠ chargé dans ». C'est le cas du rapport du 13-12, que cette étude explique.

**Conséquence pour L1184 (D-68, point 2).** Le contrôle « hooks de chaque bras chargés dans toutes les sessions » ne
peut pas exiger qu'un hook de réglages soit présent dans N sessions sur N pour cadence-run. Il doit exiger que chaque
session ait chargé et appelé **les hooks de ses propres réglages**, ceux du mode choisi par l'aiguillage. Sinon,
« instrument invalide » serait déclaré à chaque banc court qui contient un banc en mode complet.

## 2. Relecture aveugle à 1/3 : la cause, banc par banc

Relevé dans le rapport réel du 13-12 (`.json`, `meca` et raisons des juges de chaque banc) par le lead le 16-12 et par
les deux relecteurs de la revue L1183. Cette étude ne l'a pas relu elle-même : le rapport est hors du dépôt.

| Banc | Mode de cadence-run | Brief de cadence-run | Préféré à l'aveugle | Lecture |
|---|---|---|---|---|
| L239 | léger | celui de A (`bras-A.md`) | A | même brief des deux côtés : variance entre deux sessions |
| L241 | complet | `bras-sequence-v2d.md` | A | défaut réel du mode complet sur ce banc (ci-dessous) |
| L160 | complet | `bras-sequence-v2d.md` | cadence-run | |

**L241 « attendu : non ».** `meca.attendu` vaut `"non"` pour cadence-run. Son correctif est plus étroit que celui de A :
il garde une photo du classement en direct, mais réécrit encore le classement d'une journée close (J7) quand l'OL est en
retard sur la ligue, c'est-à-dire quand J8 commence sans la majorité des clubs (`standings.service.ts:120`). Il ne
corrige pas les entrées d'historique déjà fausses, ni l'info-bulle. Bilan des juges : 1 bloquant contre 0 ; les deux
juges disent préférer A pour ce défaut. Ce n'est donc pas du bruit : sur ce banc, le brief v2d a rendu un correctif
incomplet.

Les **tests cachés** disent autre chose, et ne sont pas un avis des juges : `caches_passes` de `meca` compte les tests
cachés **réussis**, mesurés par la machine. cadence-run en réussit 3 sur 25, A 2 sur 25 (JSON du 13-12, lignes 686-687
et 756-757, relues par les deux relecteurs de la revue du 16-12). Cette mesure est donc en faveur de cadence-run, d'un
test, et les raisons des juges ne citent pas ces tests. Aucun des deux bras n'en réussit plus de 3 sur 25 : sur ce
banc, la mesure mécanique ne départage presque pas, et elle ne va pas dans le sens de la préférence aveugle.

**Bilan.** Le 1/3 se décompose en un banc complet perdu sur un défaut réel vu par les juges (L241, où les tests cachés
penchent d'un test pour cadence-run), un banc complet gagné (L160) et un banc léger perdu par variance (L239). Chaque cas n'a qu'un banc (n = 1) : rien n'est tranché sur le mode complet, ni
dans un sens ni dans l'autre. Le chiffre à mesurer avant la 3.3.0 est la préférence par mode, sur des répétitions :
c'est le banc éclair de L1184 (D-68). L1184 doit aussi tenir compte de la section 1 : le contrôle « hooks chargés dans
toutes les sessions » se fait sur les hooks des réglages que chaque session a reçus.

**Non étudié.** Le transcript de la session cadence-run de L241 n'a pas été relu : on ne sait pas si le correctif étroit
vient d'une lecture bornée par le hook (refus « Lis d'abord en entier »), d'un arrêt avant la fin ou d'un choix de la
session. Les séances passées montrent déjà une différence de méthode sur ce banc
([banc-L945-2026-11-29.md](banc-L945-2026-11-29.md) : cadence-run y lançait l'app 6 fois sur 6, A 3 fois sur 6).
