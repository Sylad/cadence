# Golden master des commandes documentées et relevé des appels réels (L1032)

**Règle de conception du relevé des appels réels : dans le doute, le relevé COMPTE.** Un surcompte est sans risque ;
un faux zéro ferait retirer une commande utilisée. Tout ce qui suit dans « Relevé des appels réels » en découle.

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

**Chaque cas a son dossier.** Tout ce qu'il touche vit sous `<racine>/cas-<nom>/` : `travail/` (le dossier parent
du projet, d'où jouent `lead tour`, `suivant`…), `travail/projet`, et `env/`. Un `../x` écrit depuis le dossier parent
reste donc au cas : il se voit dans son golden (`dossier du cas/`) et ne change la sortie d'aucun autre cas, dans un
ordre comme dans l'autre (test R15, revue r3). `HOME` (et `CADENCE_HOME` dedans), `TMPDIR` et `CADENCE_SERVICE_ROOT`
sont sous `env/`, copiés depuis ceux de la fixture. `lead hold` n'écrit donc jamais là où `lead tour` lit : le résultat ne dépend
pas de l'ordre des cas. La preuve est rejouée par la suite : tous les cas, joués à l'envers, donnent le même golden
master (test R9 ; avant, trois écarts sur `lead tour` et `suivant`).

**Écrire hors de sa racine est un écart (revue r4).** Tout le dossier du cas est photographié, `env/` compris : un
`../env/cache.json` écrit depuis `travail/` se voit dans son golden (`dossier du cas/env/cache.json`). Le harnais
n'écrit rien dans le dossier du cas entre les deux photographies : rien n'en est exclu. Le reste de la racine commune
(fixture, `HOME`, `TMPDIR` et service de la fixture, `PATH` réduit, racines des autres cas) et le paquet joué sont
comparés avant et après tous les cas, et une racine de cas qui existe avant son cas a été écrite par un autre. Ces
écritures (`../../cache-global.json`) font l'entrée `(écritures hors de la racine des cas)` : un écart au rejeu,
jamais enregistrée (`--enregistrer` rend 1 et n'écrit rien). Les cas tournent en parallèle : l'entrée ne nomme pas le
cas, `--cas <préfixe>` le retrouve. Limite : au-dessus de la racine commune (le `TMPDIR` de la machine, partagé avec
d'autres processus), rien n'est surveillé ; il faudrait un bac à sable.

**Ce qui est figé.** `TZ=UTC`, `LANG`, `RAF_TODAY`, les dates git et l'horloge de Node
(`scripts/golden-master-horloge.mjs`, chargé par `NODE_OPTIONS` sous la forme d'une URL `file://` : le chemin du
dépôt peut contenir une espace, un guillemet, `#` ou `%`). L'horloge rend l'instant figé, à la milliseconde, pendant
tout son premier pas : 10 minutes (`GOLDEN_PAS`), dix fois le délai d'un cas (60 s). Un cas tué à son délai ne l'a
donc jamais vue bouger (revue r3). Passé un pas, elle avance par pas entiers. Les dates git s'écrivent dans un format
explicite, `%Y-%m-%dT%H:%M:%S%z` (`2026-12-01T10:00:00+0000`), le même pour toute version de git : le format ISO
strict écrit `…Z` en git 2.53 et `…+00:00` en 2.43 (revue r3). Aucune variable de l'appelant ne passe. Le `PATH` ne
contient que des liens vers 21 outils, pris dans le `PATH` de l'appelant : `node`, `git`, `sh`, `bash`, `env`, `cat`,
`sed`, `grep`, `ls`, `mkdir`, `rm`, `cp`, `mv`, `date`, `uname`, `head`, `tail`, `tr`, `dirname`, `basename`, `wc`. Ni
claude ni npm. Un outil introuvable arrête le script (code 2, outil nommé) : sans lui, la sortie dépendrait de la
machine.

**Durée du rejeu (L1283).** Aucun cas n'est sauté : chacun lance sa commande dans sa copie de la fixture. Trois
choix raccourcissent R9, qui dépassait 120 s sur le runner GitHub (son délai est depuis L1270 un filet, `delaiDuRejeu`) :

- **le témoin** : une copie de la fixture où aucune commande n'est jouée, relevée une fois par git. Le dossier d'un cas
  est lu en entier (`.git`, objets et index compris) avant et après sa commande. Identique au témoin les deux fois, à
  l'octet et au bit exécutable près, il n'a rien laissé : les relevés du témoin valent pour lui. Sinon tout est relevé
  par git, comme avant (51 cas sur 373 au 30-12). Ces relevés synchrones bloquaient les cas joués en parallèle. La
  relecture attend 30 ms : l'écriture d'un enfant détaché, finie dans ce temps, est vue ; plus tard, elle ne l'est pas ;
- **le cache de compilation de Node** (`NODE_COMPILE_CACHE`), partagé entre les cas d'un rejeu, hors de leur racine,
  retiré à la fin ;
- **un cas par cœur**, 8 au plus (avant : un pour deux cœurs, donc 2 sur les 4 cœurs du runner).

Part de chacun, rejeu complet sur 4 cœurs, un passage ou l'étendue de trois : 50,5 s avant ; 23,2 à 27,7 s avec les trois ;
48,0 s à 2 cas à la fois ; 31,3 s sans le témoin ; 24,7 à 28,5 s sans le cache. Le parallélisme fait donc l'essentiel. Le
cache rend une commande seule 16 à 18 % plus courte, ce qui compte surtout quand les cœurs sont disputés.

Mesures de R9 (tous les cas à l'envers). « 4 cœurs occupés » : `taskset` sur 4 cœurs, avec 3 processus concurrents, à la
place des autres workers de vitest ; la machine portait aussi d'autres travaux, d'où l'écart entre passages.

| Où | Avant | Après |
|---|---|---|
| CI, Node 22, 6 runs du 19-12 | 57,8 à 116,0 s | à mesurer au premier push |
| CI, Node 24, 6 runs du 19-12 | 67,1 s à plus de 120 s (run 50509022886, rouge) | à mesurer au premier push |
| Local, 4 cœurs occupés, Node 22, passages alternés avant / après | 192,9 / 66,1 / 144,3 s | 42,7 / 47,2 / 67,8 s |
| Local, 4 cœurs occupés, Node 22, autre série, après seul | | 63,2 / 83,0 / 52,1 s |
| Local, 4 cœurs occupés, Node 24, autre série, après seul | | 54,7 / 43,7 / 44,4 s |

La charge de la machine a varié de 11 à 62 pendant ces passages : seule la ligne alternée compare. Une première version
du lot, jouée quand la charge dépassait 100, a pris 156 à 177 s sous Node 24 : une machine saturée dépasse encore 120 s,
sans rougir R9 : depuis L1270 son délai est la somme des délais de cas. Tests : `test/golden-master-temoin-l1283.test.ts`.

**Ce qui est normalisé.** Les chemins (`<HOME>`, `<TMP>`, `<SERVICE>` du cas, `<RACINE>`, `<PAQUET>`), les durées et
le numéro de version du paquet : une publication ne rompt pas le golden master. Un sha de commit, entier ou abrégé,
devient `<commit N>`, N étant sa génération dans le dépôt du cas (départagée par le sujet : `<commit N.2>`). Un sha
qui nommerait un autre commit change donc d'étiquette. Un autre objet du dépôt du cas (arbre, blob, tag annoté, lus
par `git cat-file --batch-all-objects`) devient `<sha>`. Tout autre hexadécimal reste tel quel (revue r4) :
`count=1234567` et `count=2345678` ne se confondent plus. Les ids de blob d'en-tête d'un diff sont toujours `<sha>`,
même celui d'un fichier modifié mais non indexé (`index <sha>..<sha>`) : il dépend du contenu brut, que le corps du
diff dit déjà, normalisé (L1043).

**Empreintes sur le contenu normalisé (L1043).** Toute empreinte (`contenu :` d'un commit, fichier de plus de 60
lignes, binaire) porte sur le contenu après la même normalisation que le texte rendu ; un binaire est normalisé sur
ses octets. Un cas qui écrit le chemin du cas ou la version du paquet dans un fichier suivi garde le même golden
d'une racine temporaire, d'une machine ou d'une publication à l'autre. Les chemins sont remplacés avant la version :
un `TMPDIR` qui contient la version (`/scratch/cadence-3.1.1`) reste reconnu (second avis de L1043).

**Diff infidèle (second avis de L1043).** Quand le diff ne dit pas un changement fidèlement, une ligne en donne
l'empreinte du contenu normalisé : un fichier non UTF-8 sans octet nul (le diff rend chaque octet invalide par le
même `�`) s'écrit `--- non UTF-8 : a.txt (binaire, 8 octets, empreinte …)` ; un fichier forcé binaire par
`.gitattributes` et resté texte, `--- binaire : x.dat (texte désormais, 11 octets, empreinte …)`. Un fichier neuf ou
photographié non UTF-8 s'écrit comme un binaire. Tests : `test/golden-master-fidele-l1043.test.ts`.

**Ce que git cache (revue de L1043).** Le diff se lit sans textconv ni pilote externe (`--no-textconv --no-ext-diff`).
Un fichier suivi que git filtre (clean de `.gitattributes`, fins de ligne) s'écrit
`--- sur disque : x.f (filtré par git, N octets, empreinte …)`. L'index s'écrit dans une section `== index` (diff
depuis la base et `contenu : <empreinte>` normalisée) quand il diffère de l'arbre de travail et de `HEAD` ; sinon il
est l'un des deux, et le status dit lequel : aucun golden enregistré ne change. Une cible de lien non UTF-8 s'écrit
`lien, cible non UTF-8 : binaire, N octets, empreinte …`. Un nom de fichier garde son en-tête sur une ligne (`␤`
pour un saut de ligne). Un fichier suivi devenu dossier est retiré ; un dépôt git imbriqué non suivi s'écrit
`--- neuf : sub/ (dépôt git imbriqué, .git non lu)` puis ses fichiers. La version du paquet n'est gardée que dans
les phrases de retrait (`retiré (x.y.z)`, `retirées en x.y.z`, `lu depuis x.y.z`) : `Cadence (3.1.1)` est masqué.
Tests : `test/golden-master-revue-l1043.test.ts`.

**Ce qui n'est ni effacé ni confondu (revues r2 et r3).** Rien d'autre n'est normalisé, et aucun contenu n'est rogné
(sortie, fichier, commits, diff) :

- un instant garde ses secondes et ses millisecondes. Rien n'y dépend plus de l'horloge réelle : l'échéance de
  `lead hold` est `11:00:00.000Z`, une seconde de plus est un écart ;
- un texte garde sa fin. Sans saut de ligne final, la ligne `␄ sans saut de ligne final` le dit ; une ligne vide en
  fin de texte s'écrit `␤`, un texte vide `␄ vide` ;
- un blanc en fin de ligne s'écrit `␠` (espace) ou `␉` (tabulation) : il reste comparé, et `test/golden/` n'a aucun
  blanc en fin de ligne. L'espace final de la dernière ligne d'un diff compte aussi ;
- ces signes, écrits par la commande elle-même, sont échappés par `␛` (`␛␤`, `␛␠`, `␛␄`, `␛␛`) : `a` suivi d'une
  ligne vide et `a` suivi d'une ligne `␤` ne se confondent plus ;
- un binaire (suivi, neuf ou photographié) s'écrit par sa taille et l'empreinte de son contenu (`--- binaire : x.bin
  (binaire, 4 octets, empreinte …)`), jamais par l'id de blob du diff, que la normalisation rend `<sha>`. Un lien
  s'écrit `(lien vers <cible>)` sur sa ligne d'en-tête.

**Ce qui est enregistré.** Pour chaque cas : la commande, le code, stdout, stderr. Pour une écriture :

- les commits créés, chacun avec son étiquette, son parent, l'empreinte du contenu de son arbre (`contenu : …`,
  chemins, modes et contenu normalisé de chaque blob : un fichier ajouté puis retiré ne se confond pas avec un autre contenu), son auteur, son
  committer et leurs deux dates (figées), son sujet et son corps ;
- l'état de l'index et de l'arbre (`== status`, `git status --porcelain`, fichiers suivis) : `MM a.txt` dit un
  contenu indexé que l'arbre a rétabli, que le diff depuis la base ne montre pas (revue r4) ;
- le diff depuis la base et les fichiers neufs non suivis ;
- ce que le cas écrit hors de l'arbre suivi, par différence entre une photographie d'avant et une d'après. Les refs
  ajoutées, retirées ou déplacées (branches, tags, `refs/cadence/…`). Le contenu de chaque tag annoté : cible,
  tagger, date, message. Les fichiers neufs, modifiés ou retirés de `.git` (hooks avec leur bit exécutable,
  `.git/cadence/`, config ; ni objets, ni index, ni journaux), de `HOME`, de la racine de service, du `TMPDIR` du
  cas (`TMP/`), du dossier parent du projet (`dossier parent/` : `lead tour`, `suivant`, `perf`, `inspect`,
  `corrections` et `config set --all` y jouent), du dossier du cas au-dessus (`dossier du cas/`), et les fichiers du
  projet ignorés par `.gitignore`.

Git rend les noms de fichiers sans échappement (`-z` pour les listes, `core.quotePath=false` pour le diff) : un
fichier `cache/é.txt` ou `a"b.txt` est photographié sous son nom.

Un fichier de plus de 60 lignes n'est gardé que par son nombre de lignes et son empreinte. Une sortie égale à l'aide
générale renvoie à `lecture--aide.txt`. Un rejeu filtré (`--cas aide--`) qui joue un tel renvoi rejoue aussi
`lecture--aide` et le compare : un changement du texte de l'aide reste un écart.

Les 373 cas au 30-12 (`CAS` de `scripts/golden-master-cas.mjs`, comptés par famille) :

| Famille | Cas | Contenu |
|---|---|---|
| `aide--*`, `refus--*` | 127 + 127 | `--help` et une option inconnue pour chacune des 127 commandes citées par `README.md` et `docs/*.md` |
| `lecture--*` | 58 | `show`, `list`, `check`, `now`, `gantt`, `export`, `events`, `commits`, `quickwins`, `news list/check`, `spec check/qa`, `ref check/coverage`, `lead tour`, `suivant`, `perf`, `inspect`, `session`, `run --liste`… |
| `ecriture--*` | 53 | `add`, `start`, `done`, `drop`, `todo`, `note`, `move`, `archive`, `ignore`, `docs-ok`, `estimate`, `title`, `public`, `visible`, `screen`, `spec on/off`, `apres`, `plan`, `did`, `review`, `ux`, `demande new`, `hook install`, `migrate` (dont plan hérité et clé `orchestrate:`), `config set`, `news new/stamp/build`, `skills install`… |
| `dry-run--*` | 8 | `release patch --dry-run`, `release stable`, `deliver --dry-run`, `eval --dry-run`, `import --dry-run` sans plan externe, puis trois fois sur un projet configuré |

Les cas vivent dans `scripts/golden-master-cas.mjs`. Les commandes documentées ne sont pas recopiées : elles sont relues
dans la doc à chaque jeu, par le grep de l'étude. Une commande ajoutée à la doc ajoute donc ses deux cas, et le rejeu les
signale « joué, jamais enregistré » jusqu'au réenregistrement.

`run`, `deliver`, `verify --gate`, `vitesse`, `sondes`, `eval` et `ref corpus` ont besoin de Claude, du réseau, d'un
navigateur ou d'une CI. Ils n'ont ici que leur aide, leur refus d'usage et leur refus sans configuration. Leurs tests
couvrent le reste.

Les trois cas `import --dry-run` sur un projet configuré (plan tenu par un autre outil, journal déclaré) atteignent
les gardes d'écriture : `--from-config` vers un fichier absent, `--from-config --force` sur le plan natif existant,
`--to-config --force` avec son journal. Un `--dry-run` qui écrirait quand même fait un écart.

**Avant / après, à la livraison de L1032.** Avant : 0 commande couverte (sonde de l'étude : 44 commandes). Après :
335 cas, dont l'aide et le refus des 109 commandes documentées alors. Durée : 10 s pour un rejeu, compilation comprise
(depuis : « Durée du rejeu »). Preuve : deux enregistrements successifs
identiques (`diff -r` vide), puis le rejeu à l'envers sans écart.

**Mutations rejouées (revue r4).** Chacune fait tomber son test : `suivant` qui écrit `../env/cache.json`,
`../../cache-global.json` et dans la racine d'un autre cas, dans les deux ordres (R16) ; un fichier de contenu `A` ou
`B` ajouté puis retiré ; `b` indexé puis `a` rétabli dans l'arbre ; `count=1234567` contre `count=2345678`.
Écartés à la revue r4 : `$(command -v r'af')` (forme fabriquée, jamais produite par une session ; le relevé propose, le
lead décide des retraits), binaires `-diff` et fichiers non UTF-8 (aucune commande de cadence n'en écrit), `TMPDIR`
par lien symbolique vers un dossier sous `.git` vide (environnement artificiel), mémoire du relevé sur 96 Mio
synthétiques (journaux réels bien plus petits ; à revoir si le relevé échoue en vrai).

**Mutations rejouées (revue r3).** Chacune fait tomber son test : un dossier parent commun aux cas (R15) ; `rendu`
sans échappement des signes ; le diff rogné ; un binaire du diff sans taille ni empreinte ; une date de tag ou de
commit hors du format explicite ; un pas d'horloge égal au délai d'un cas.

**Mutations rejouées (revue r2).** Chacune fait un écart (test R13, et le test « hors de l'arbre, revue r2 ») :
`suivant` qui écrit un cache dans le dossier courant, un reste dans `TMPDIR` et un fichier au nom accentué dans le
projet ; `lead hold` dont l'échéance gagne une seconde ; `session next` qui perd son saut de ligne final ; un commit
de `config set` daté une seconde plus tard ; deux tags annotés du même nom, sur le même commit, au message ou à la
date différents.

**Mutations rejouées (revue r1).** Sur une copie du paquet, chacune fait un écart dans son cas (test R11) :
`raf hook install` sans pre-push, `writeNext` muet, `lead hold` qui n'écrit plus, `raf events --json` qui donne le
sha d'un autre commit, un commit de `config set` sous un autre auteur, `import --from-config --dry-run` qui écrit.

Les fichiers du golden master citent l'ancien chemin du plan (cas de `cadence migrate`, aide). Ils sont déclarés sous
`migrate.keep` de `cadence.yaml`, comme les autres fichiers qui le citent sans le lire. Effet : sur ce dépôt,
`cadence migrate --dry-run` liste ces fichiers sous « laissés tels quels (migrate.keep) ». Décision : ne pas les
exclure de ce bilan. Le bilan dit vrai (ils citent l'ancien chemin et migrate les laisse), le code du CLI ne change
pas, et les retirer de `migrate.keep` ferait réécrire par `cadence migrate` les sorties enregistrées.

**Limites.** Un message qui vient de git peut changer avec la version de git. Une sortie qui comparerait la date de
modification d'un fichier à l'horloge figée dériverait avec le temps : aucun cas n'en montre aujourd'hui. Une
commande qui attendrait en boucle que l'horloge avance tournerait une minute, jusqu'au délai du cas : son code
`SIGKILL` serait un écart. Un fichier écrit ailleurs que dans les zones photographiées (un chemin absolu hors du
projet, du dossier du cas, de `HOME`, de `TMPDIR` et de la racine de service) n'est pas vu. Le format explicite
des dates est vérifié ici sur git 2.43 ; sur git 2.53 (dark-blue), non vérifié par la revue r3 (ssh refusé au run).

## Relevé des appels réels

L'étude n'avait que des mentions (§2.3). Ce lot ne peut pas lire les journaux, qui sont hors du dépôt. Le relevé se
joue donc sur la machine du lead, un dossier `projects` par compte :

```sh
node scripts/appels-reels.mjs ~/.claude/projects <dossier projects du compte pro> > /tmp/appels.md
```

Le script lit les `*.jsonl`, sous-agents compris, et garde le champ `command` de chaque appel d'outil : Bash, mais
aussi Monitor (78 vrais `cadence orchestrate` n'étaient lancés que par lui, revue r4) et tout outil qui en porte un.
Un appel sans ce champ (Read, Grep) ne compte rien. Il lit chaque commande
comme bash (`scripts/appels-reels-bash.mjs`), de gauche à droite : textes cités (`'…'`, `"…"`, `$'…'`),
échappements, commentaires, séparateurs `&&`, `||`, `;`, `|`, `|&`, `&`, saut de ligne, `( … )`, `{ …; }`.

**Dans le doute, il compte** (revue r2) :

- aucune branche n'est sautée : `true || X`, `false && X`, `false && { …; X; }` comptent X. Bash peut lancer X
  (`true </introuvable || X`), et le script ne devine pas ;
- toute substitution `$(…)` ou `` `…` `` est jouée, où qu'elle soit : dans un mot, entre guillemets, dans un calcul
  `$(( … ))` ou `(( … ))`, dans la cible d'une redirection (`<"$(…)"`, `> "$(…)"`), dans un `<<<`, dans le corps
  d'un heredoc non cité. Un heredoc au délimiteur cité (`<<'EOF'`) n'en joue aucune, comme bash ;
- `cadence raf X` compte deux fois : `cadence raf` (l'alias, commande documentée) et `raf X` ;
- une commande dont une sous-commande est appelée (`cadence spec` par `cadence spec check`) n'est pas listée
  « jamais appelée » ;
- un heredoc jamais fermé est aussi lu comme des commandes.

**Ce qui lance cadence ou raf.** D'abord le cas sûr : la commande simple, derrière ses mots-clés (`do`, `then`,
`if`, `!`, `eval`…) et ses lanceurs, options comprises : `timeout N`, `xargs`, `sudo`, `env`, `nice`, `nohup`,
`setsid`, `exec`, `command`, `npx`, `npm exec`, `node`, `time -p`, `watch`, `ssh hôte`, `flock verrou`, `parallel`,
et chaque `-exec` de `find`. Puis le doute, pour une commande qui n'est ni cadence ni raf :

- une chaîne de commande lisible parmi ses arguments (elle contient une espace, ou suit `-c`) : `bash -c '…'`,
  `ssh hôte 'cd x && cadence run L1'`, `su -c`, `flock verrou -c`, `watch '…'`, `tmux new '…'` ;
- le corps du heredoc ou le texte du `<<<` qu'elle reçoit, lu comme un script (`bash <<EOF`, `ssh hôte <<EOF`) ;
- la valeur d'une variable (`CMD="cadence run L1"`), et une variable seule en place de commande : sa valeur affectée
  plus tôt dans le même texte (`RAF=./bin/raf.js; $RAF add`), sinon l'outil que son nom dit (`$CADENCE`, `$RAF_BIN`) ;
- un mot `cadence` ou `raf` après un lanceur inconnu (`docker exec c raf now`), et le CLI lancé par son fichier
  (`node dist/cli.js`, `vite-node src/cli.ts`).

Deux garde-fous gardent le relevé lisible. Les commandes connues pour ne prendre que du texte ne sont pas lues ainsi
(`git`, `gh`, `echo`, `printf`, `cat`, `tee`, `grep`, `rg`, `sed`, `awk`, `jq`, `test`, `[`, `read`, `curl`, `ps`,
`pgrep`, `pkill`, `python`, `vitest`, `jest`), ni les arguments de cadence et de raf eux-mêmes : un message de
commit ou la demande de `cadence run "…"` ne comptent pas. Une commande absente de cette liste est lue : un oubli
surcompte. Et hors du script d'un shell, le doute ne compte que les commandes documentées : `cd cadence` ou
`ls bin/raf.js` ne comptent rien.

**Filet textuel (revue r3).** La lecture bash ne suivra jamais toute la grammaire (`raf --json export`,
`function f { raf now; }`, `$(which raf) now`, `X=$(which raf); $X now`, une variable réaffectée, un `case` dans une
substitution, un commentaire dans un heredoc). Sous elle, un filet : une commande documentée sans appel analysé (ni
sous-commande appelée) n'est « jamais appelée » que si AUCUNE commande Bash du journal qui contient `raf` ou
`cadence` en mot entier ne contient aussi le dernier mot de sa sous-commande (`export`, `now`, `pre-push`) en mot
entier. Sinon elle est comptée, une fois par commande Bash qui la cite, et marquée `textuel` dans la colonne `appel`
(`analysé` : vue par la lecture bash dans au moins un compte). Le filet surcompte beaucoup (`cadence ref diff` : toute
commande qui cite cadence et `diff`) : c'est voulu, il ne sert qu'à interdire un faux zéro.

Chaque appel est rapporté à sa commande documentée. Le script rend une ligne par commande : appels (total, puis par
compte), sessions, projets, dernier appel, documentée, appel (`analysé`, puis les `textuel` en fin de tableau). Il
liste ensuite les commandes documentées jamais appelées. `--json`
donne les mêmes chiffres. Test : `test/appels-reels-l1032.test.ts`, une forme par ligne, dont chaque forme citée par
les deux relectures.

**Surcomptes connus, voulus.** Une branche que bash ne lance pas ; une chaîne de texte passée à une commande
inconnue (`claude -p "raf add …"`) ; une variable comptée à son affectation puis à son usage.

**Ce qui reste volontairement hors du relevé.** Pour ces formes, zéro au relevé ne prouve rien :

- les commandes tapées par Sylvain dans un terminal : seuls les journaux des sessions Claude Code sont lus ;
- un appel fait hors d'un outil de la session : un hook de Claude Code ou de git (`raf hook pre-commit`, `post-commit`,
  `pre-push`, `cadence claude-hook …` ne sont lancés que comme cela), un skill, la CI, un script (`npm run`,
  fichier `.sh`, Makefile) ;
- un texte fabriqué puis donné à un shell : `echo "raf now" | bash`, un script écrit dans un fichier puis lancé ;
- une variable qui n'est ni affectée dans le même texte ni nommée d'après l'outil (`$BIN spec check`), un tableau
  (`"${cmd[@]}"`), les mots d'un `for c in "raf now"; do $c; done` ;
- un alias ou une fonction de shell (`alias c=cadence`) ;
- le CLI lancé par un autre fichier que `bin/cadence.js`, `bin/raf.js`, `dist/cli.js` ou `src/cli.ts` ;
- les arguments des commandes de texte de la liste ci-dessus (`python -c "subprocess.run(['raf', …])"`).

La colonne « appelants » de l'étude (§2.3) reste à lire avec ce relevé.

**Mesure.** Découpe d'origine → revue r1 → revue r3 (lecture r2 et filet textuel), sur le journal perso :

| Journal | appels analysés | appels textuels | `cadence spec check` | `cadence vitesse` | `cadence ref analyse` | `cadence raf` | jamais appelées |
|---|---|---|---|---|---|---|---|
| perso (14 Go, 2 068 projets, le 03-12 à 11 h 50) | 37 445 → 41 054 → 42 161 | — → — → 24 099 | 639 → 1 040 → 1 082 | 0 → 1 → 5 | 0 → 2 → 2 | 0 → 0 → 78 | — → 18 → 0 |

Relevé r3 complet : `tmp/lead/appels-reels-perso-r3.md` du dossier parent (le précédent : `appels-reels-perso-r2.md`,
18 commandes jamais appelées). Sur les 18, sept sont désormais vues par la lecture bash (`cadence raf`, `raf export`,
`raf events`, `raf hook pre-push`, `cadence lead plafond`, `cadence ref coverage`, `cadence claude-hook pipe`) et
onze par le seul filet (`cadence ref diff`, `raf deliver`, `cadence news list`, `cadence claude-hook attente`,
`raf apres`, `cadence orchestrate alpha`, `cadence orchestrate queue`, `raf review enable`, `raf ux enable`,
`raf hook pre-commit`, `cadence news stamp`). Pour ces onze, le compte textuel ne dit pas qu'elles sont tapées : il dit
seulement que le relevé ne peut pas prouver le contraire. Le journal perso est lisible depuis la machine des runs
depuis le 03-12 (relevé en 77 s). La note de L1040 du 03-12 (10 h 10) range `cadence vitesse` et
`cadence ref analyse` parmi les commandes jamais tapées : ce relevé les voit appelées (5 et 2).

**Résultat : à coller ici par le lead**, avant toute décision de retrait (L1040 retire une commande peu mentionnée
seulement si ce relevé montre 0 appel réel, et si elle n'est pas dans la liste « hors du relevé »).
