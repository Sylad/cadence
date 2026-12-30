# Revue : chercher le scénario qui casse (L1130)

Constat du 10-12 (lot L1130 du plan) : sur 6 lots revus en double, le `code-reviewer` a dit conforme 5 fois là où un second relecteur a
reproduit 2 défauts majeurs par lot. Trois familles : concurrence, données périmées, cas limites. La revue durait environ 60 s,
sans reproduction écrite.

## Ce qui change dans la méthode

`agents/code-reviewer.md`, étape 6 et section `Scenarios tried` du rapport :

- pour chaque écriture : la séquence concurrente et la donnée périmée ;
- pour chaque comparaison, clé ou empreinte : deux entrées distinctes qui donnent le même résultat, puis l'inverse ;
- une reproduction dans un dossier temporaire avant de dire une exigence tenue (`held`). Non jouée : `no evidence`, avec la raison.

## Ce qui est mesuré

Sur les 10 lots suivants revus en double : le nombre de lots où le second relecteur est seul à voir un défaut majeur réel.
**Cible : moins de 2 lots sur 10.**

- *Revu en double* : le fichier de revue `<dossier parent>/.cadence/revues/<dépôt>-<lot>.md` porte la revue du `code-reviewer`
  et un second avis sur le même sha. On prend les 10 premiers lots dans l'ordre des dates, sans en choisir.
- La 1re passe seule compte : dès la 2e, le périmètre est fermé (D-92). **Relever la ligne dès la fin de la 1re passe** : le dossier ne
  garde que la dernière revue et la précédente (`.prec.md`), la 1re disparaît à la 3e. L'en-tête du fichier ne donne ni le modèle, ni
  l'effort, ni la durée : les noter au même moment, depuis le lancement de la revue.
- *Réel* : le lead a rejoué la preuve et elle montre le défaut. Une preuve fausse, ou un défaut déjà là avant le lot, ne compte pas.
- *Majeur* : introduit par le lot, en usage normal, prouvé par une commande et sa sortie (la règle de `cadence.revue/1`).
- *Vu par le second seul* : absent des constats de l'agent, ou présent mais classé mineur sous un verdict conforme : le lot serait passé
  quand même, ce qui est le constat de départ. Noter lequel des deux. Une ligne `Scenarios tried` ou `no evidence` qui le
  nomme sans en faire un constat ne le fait pas compter comme vu.
- Une revue indécise ou tuée au délai est écartée, et le lot suivant la remplace.

Deux lanceurs écrivent dans ce dossier. `scripts/revue-auto.sh` du dossier parent passe `--effort xhigh` depuis le 10-12 (note du plan) ;
la revue du moteur (`src/lead/moteur-revues.ts`) ne passe aucun effort, donc prend celui de la session.
Écrire l'effort de chaque revue : un gain ne revient à la méthode que si l'effort n'a pas changé.

## Relevé

| # | Lot | Sha relu | Modèle, effort | Durée de la revue | Majeurs réels vus par le second seul | Famille |
|---|---|---|---|---|---|---|

Aucun lot relevé : la mesure commence aux revues qui suivent la mise en service de L1130.

## Essai avant mise en service (30-12, hors relevé)

L'agent, avec ce texte, a relu deux lots déjà clos dont le second relecteur avait seul vu un défaut. Le défaut ne lui a pas été donné.

| Lot | Sha relu | Durée | Défaut connu | Rendu par l'agent |
|---|---|---|---|---|
| L1216 | f01a3ee393c | 7 min 37 s | le worktree d'un second run masque le dépôt du premier (`registry.ts:254`) | retrouvé, majeur, rejoué avant et après le lot |
| L1220 | 22eea69d1b4 | 7 min 46 s | `?view=login-history` pris pour une connexion (`sondes-rapport.mjs:149`) | retrouvé, mais classé mineur sous un verdict conforme : compterait comme manqué si le lead le juge majeur |

Deux lots, choisis parce que le défaut était connu, et sans bras témoin (l'ancien texte n'a pas été rejoué) : cela montre que la
méthode se joue, pas qu'elle atteint la cible. La revue passe d'environ 60 s à près de 8 min.

## Règle de décision

- 0 ou 1 lot sur 10 : la méthode reste.
- 2 lots ou plus : lire la famille des défauts manqués et les lignes `Scenarios tried` de ces revues. Scénario absent de la liste :
  compléter la méthode. Scénario listé mais `not played` : le frein est l'environnement de la revue, pas le texte.
