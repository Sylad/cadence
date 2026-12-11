# Écritures après compaction sans relecture des pièces (L1088, veille #79, proposition 1)

Depuis Claude Code 2.1.333, les résultats d'outils ne sont plus rattachés après une compaction : une pièce lue par `Read` avant la compaction
n'est plus dans le contexte de la session qui écrit ensuite. Le hook de lecture intégrale (`v2/hooks/lecture-obligatoire.mjs`) compte pourtant
tous les `Read` du transcript, d'avant la compaction compris. La proposition : ne compter que ceux faits depuis la dernière compaction.

Le lot procède en deux temps. D'abord, sans run, sur les sessions déjà rapatriées par L1084 (`eval/<passage>/transcripts/`) : combien
d'écritures suivent une compaction sans relecture des documents de référence. **Si c'est 0, le lot tombe.** Ensuite seulement, un A/B au banc
sur des lots longs qui compactent. Tant que la mesure n'a pas tranché, le hook ne change pas.

## L'outil : `scripts/relecture-compaction.mjs`

```
node scripts/relecture-compaction.mjs [--pieces <a,b | tableau JSON>] [--json] <transcript.jsonl | dossier>...
```

- **Fil.** Chaque transcript est un fil : la session principale, ou un sous-agent (`<session>/subagents/*.jsonl`). Chacun a son propre contexte
  et ses propres compactions (`compact_boundary`). Un sous-agent porte `isSidechain` sur toutes ses lignes : il est mesuré comme les autres.
  Dans un fil principal de l'ancien format, les lignes `isSidechain` sont celles de ses sous-agents : elles ne comptent pas pour lui.
- **Écriture.** `Edit`, `Write`, `MultiEdit` ou `NotebookEdit` réussi, ou `Bash` qui écrit (`ecritureBash`, la règle du hook) avec un résultat
  qu'un hook n'a pas refusé, dans le dossier de départ du fil. Un appel sans résultat (transcript coupé juste après) n'a pas eu lieu. Seules
  comptent les écritures faites après une compaction.
- **Sans relecture.** Une pièce lue avant la compaction (au moins un `Read` réussi, ou un `cat <pièce>` seul) n'est pas couverte en entier par
  les `Read` (ou les `cat` entiers) faits depuis. Une pièce jamais lue avant ne compte pas : ce n'est pas la compaction qui l'a retirée.
- **Ordre.** Une lecture ne compte que si son résultat est écrit avant l'écriture jugée. Un `Read` et un `Edit` lancés dans le même tour : l'`Edit`
  a été décidé sans le contenu de la pièce. Il en va de même d'une écriture de la pièce : elle ne compte qu'une fois son résultat écrit.
- **Versions de la pièce.** Une écriture de la pièce depuis la compaction sépare deux versions : des lectures partielles faites de part et
  d'autre ne se réunissent pas. Une pièce relue en entier, puis modifiée par un `Edit` ou un `Write` du fil, reste relue : le fil connaît son
  propre changement. Réécrite par `Bash` (redirection, `sed -i`, `git checkout -- <pièce>` : liste fermée ci-dessous) ou par un sous-agent, elle ne l'est
  plus : ce contenu n'a pas été vu. Une écriture douteuse (une de ces commandes en échec, qui a pu s'arrêter avant) est jugée dans les deux
  cas : s'ils diffèrent, l'écriture suivante est **incertaine**.
- **Commande `Bash` et pièce.** Une commande ne compte que si elle nomme la pièce — son chemin, absolu ou relatif au dossier courant connu,
  est un mot de la commande — dans une forme de la liste fermée ci-dessous ; toute autre commande est sans effet sur la mesure.

  | Forme (la pièce est le mot nommé) | Réécrit la pièce |
  |---|---|
  | redirection `>` ou `>>` vers la pièce | oui |
  | `tee <pièce>`, `rm <pièce>`, `sed -i … <pièce>` | oui |
  | `mv … <pièce>`, `cp … <pièce>` (la pièce est la destination) | oui |
  | `git checkout … <pièce>`, `git restore … <pièce>` | oui, sauf `restore --staged` sans `--worktree` (l'index seul) |
  | toute autre commande qui nomme la pièce (`grep`, `sed -n`, `prettier --write`, `git rm`, `node x.mjs <pièce>`…) | non : une lecture |
  | toute commande qui ne la nomme pas (`git stash`, `eslint --fix .`, `rm docs/*.md`, `python -c`, heredoc…) | non : sans effet |

  Le dossier courant connu est celui de l'appel, puis celui des `cd`, `pushd` et `popd` des segments d'avant ; un sous-shell `( … )` rend le
  sien à sa fermeture ; `git -C <dossier>` vaut pour ce git. Après `cd $X`, `cd -`, `cd` seul ou `cd ~`, il n'est plus connu : seul un chemin
  absolu nomme alors la pièce. Le corps d'un heredoc n'est pas lu. Seule une forme de la liste en échec reste douteuse (voir plus haut).

  Pourquoi si étroit : quatre passes ont cherché à deviner ce que font un script, un `--fix` ou un git lancé sur tout un dossier ; chacune a
  créé de faux « incertain » ou de faux « sans relecture » sur les commandes les plus courantes (`cd <clone> && python3 -c …`).

  Limites, assumées : une réécriture qui ne nomme pas la pièce n'est pas vue (`git stash`, `git checkout <branche>`, `eslint --fix .`,
  `rm docs/*.md`, `cp x docs/`, un script qui construit le chemin), ni une réécriture hors de la liste même quand elle la nomme (`prettier
  --write <pièce>`, `git rm`, `git stash push -- <pièce>`, `perl -i`, `truncate`, `writeFileSync('<pièce>')` dans un `node -e`), ni un chemin
  donné par une variable ou par `~`, ni le contenu de `bash -c '…'`. Dans ces cas, la pièce relue avant reste comptée relue : la mesure peut
  sous-compter les écritures sans relecture, elle n'en invente pas.
- **Couverture.** Le nombre de lignes retenu est celui que la session a vu (`toolUseResult.file.totalLines` de son dernier `Read`), et à
  défaut celui du fichier ici. Un `Read` qui a vu un autre nombre de lignes lisait une autre version : il ne couvre rien. Si aucun des deux
  n'est connu (session d'une autre machine, pièce absente ici), ou si la sortie d'un `cat` diffère du fichier ici (la pièce a pu changer
  depuis), l'écriture est **incertaine** : elle n'est comptée ni relue, ni sans relecture. Une sortie déportée (elle commence par
  `<persisted-output>`) ne relit rien ; un `cat` identique au fichier relit toujours, même si la pièce cite cette balise. Dès qu'un `Read` voit un
  autre nombre de lignes, les `Read` d'avant lui ne couvrent plus rien (10, 12 puis 10 lignes : trois versions). Limite : deux versions de même
  longueur, changées hors du fil, ne se distinguent pas.
- **Pièces.** Avec `--pieces`, la liste donnée. Sinon, celles que nomme le fil principal : brief du banc et messages des reprises
  (« ici : `a`, `b` » ; pas le résumé de compaction) et refus du hook (« Lis d'abord en entier (…) : a, b. »). Une pièce ne compte qu'à partir
  de la ligne qui la désigne (pour un sous-agent, de l'horodatage de cette ligne) : désignée après une écriture, elle ne change pas son bilan.
  Un fil sans pièce (un juge, par exemple) n'est pas mesuré ; il est compté à part. Le fil principal illisible d'un sous-agent rend la mesure incomplète.
- **Verdict et code de sortie.**
  - Code 0 : `positif` (au moins une écriture sans relecture : le lot continue) ou `zero` (le lot tombe).
  - Code 3 : `rien` (aucun fil avec pièces n'écrit après une compaction ; ce n'est pas un 0) ou `incertain` (aucune écriture sans
    relecture, mais des écritures incertaines).
  - Code 1 : `incomplet` (un transcript ou un chemin illisible ; rien n'est conclu).
  - Code 2 : erreur d'usage.
- **Première écriture.** Est aussi compté le nombre de compactions dont la première écriture précède la relecture (`refus_hook` de chaque
  fenêtre). C'est le nombre de refus qu'ajouterait le hook modifié, et donc de relectures en plus : le coût de la proposition. Ce compte suit la
  règle du hook, qui ne sépare pas les versions de la pièce : une pièce relue en entier depuis la compaction n'y compte pas, même réécrite ensuite.
- **Transcript en cours d'écriture.** Une dernière ligne coupée est écartée : un résultat à moitié écrit ne confirme rien.

La couverture d'un texte par ses `Read` (`couvreTexte`) et le motif des images (`IMAGE`) viennent de `v2/hooks/lecture.mjs` : la mesure suit la
règle du hook. Pour « écrit dans le clone », elle garde aussi la règle large du hook (`ecritureBash` : dans le doute, oui) ; la règle
étroite ci-dessus ne vaut que pour la pièce, et il est dans le script : `v2/hooks/` n'est pas modifié (l'empreinte du banc ne change pas).
Tests : `test/relecture-compaction-l1088.test.ts`.

## Mesure

**Pas encore faite.** La session du lot (11-12) ne pouvait lire que son dépôt, et les sessions rapatriées sont sous `eval/` à la racine du
banc, hors du dépôt. Il faut lancer, depuis le dépôt :

```
node scripts/relecture-compaction.mjs <racine du banc>/eval
```

Pour un verdict `incertain`, relancer là où les pièces sont présentes. L1084 a été reporté sur main le 11-12 : seuls les bancs ramenés
depuis portent des sessions (un job lancé avant garde l'ancien script distant). Si aucun ne compacte, le verdict est `rien`, et non 0. Il faut
alors un banc sur un lot long, avec la fenêtre de compactage fixée (L1087), avant de conclure.
