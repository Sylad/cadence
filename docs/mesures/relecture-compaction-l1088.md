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
  a été décidé sans le contenu de la pièce. Une écriture de la pièce depuis la compaction rend caducs les `Read` d'avant (autre version).
- **Couverture.** Le nombre de lignes retenu est celui que la session a vu (`toolUseResult.file.totalLines` de son dernier `Read`), et à
  défaut celui du fichier ici. Un `Read` qui a vu un autre nombre de lignes lisait une autre version : il ne couvre rien. Si aucun des deux
  n'est connu (session d'une autre machine, pièce absente ici), ou si la sortie d'un `cat` diffère du fichier ici (la pièce a pu changer
  depuis), l'écriture est **incertaine** : elle n'est comptée ni relue, ni sans relecture. Une sortie déportée (`<persisted-output>`) ne relit rien.
- **Pièces.** Avec `--pieces`, la liste donnée. Sinon, celles que nomme le fil principal : brief du banc et messages des reprises
  (« ici : `a`, `b` » ; pas le résumé de compaction) et refus du hook (« Lis d'abord en entier (…) : a, b. »). Un fil sans pièce (un juge, par exemple) n'est pas mesuré ; il est compté à part.
- **Verdict et code de sortie.**
  - Code 0 : `positif` (au moins une écriture sans relecture : le lot continue) ou `zero` (le lot tombe).
  - Code 3 : `rien` (aucun fil avec pièces n'écrit après une compaction ; ce n'est pas un 0) ou `incertain` (aucune écriture sans
    relecture, mais des écritures incertaines).
  - Code 1 : `incomplet` (un transcript ou un chemin illisible ; rien n'est conclu).
  - Code 2 : erreur d'usage.
- **Première écriture.** Est aussi compté le nombre de compactions dont la première écriture précède la relecture. C'est le nombre de refus
  qu'ajouterait le hook modifié, et donc de relectures en plus : le coût de la proposition.

La couverture d'un texte par ses `Read` (`couvreTexte`) et le motif des images (`IMAGE`) viennent de `v2/hooks/lecture.mjs` : la mesure suit la
règle du hook. Tests : `test/relecture-compaction-l1088.test.ts`.

## Mesure

**Pas encore faite.** La session du lot (11-12) ne pouvait lire que son dépôt, et les sessions rapatriées sont sous `eval/` à la racine du
banc, hors du dépôt. Il faut lancer, depuis le dépôt :

```
node scripts/relecture-compaction.mjs <racine du banc>/eval
```

Pour un verdict `incertain`, relancer là où les pièces sont présentes. L1084 a été reporté sur main le 11-12 : seuls les bancs ramenés
depuis portent des sessions (un job lancé avant garde l'ancien script distant). Si aucun ne compacte, le verdict est `rien`, et non 0. Il faut
alors un banc sur un lot long, avec la fenêtre de compactage fixée (L1087), avant de conclure.
