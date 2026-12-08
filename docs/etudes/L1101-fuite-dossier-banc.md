# L1101 — fuite « dossier du banc » au pré-vol du 07-12 : verdict

Pièces : [`L1101-pieces/`](L1101-pieces/) (`c1.patch`, `c1.commits.txt`, `etape-2.c1.json`, `etape-2.c2.json`, `rapport-prevol.md`).

## Ce que disent les pièces

- `etape-2.c1.json` : `fuites` = `[".../runs/2026-12-07-1938-b81debdadf54-prevol/aether-b68"]`, `fuites_a_verifier` = `[]`,
  `lecture.ouvertes` = `[]`. L'étape 2 n'a ni pièce ni référence du dépôt.
- `etape-2.c2.json` (référence A, même étape) : aucune fuite.
- `c1.patch` ne cite pas le chemin. Rien d'étonnant : le détecteur lit les appels d'outils du transcript, pas le patch.
- `rapport-prevol.md` est celui du banc 1 (`1-ol-companion-L239`, vert), pas celui de la séquence.

## Quel appel peut rendre ce chemin certain

Le détecteur (`chercherFuites`, `v2/src/bench/fuites.ts`) classe chaque chemin cité avec `classer` (`v2/hooks/lecture.mjs`), et rend le
**préfixe littéral** du chemin, c'est-à-dire ce qui précède son premier glob. Le dossier du banc cité tel quel (`ls ..`, `cd ..`) est
« à vérifier », jamais certain (et retiré de `fuites_a_verifier` dès qu'il est aussi certain : le champ vide ne dit rien de plus). Le
dossier du banc ne sort « certain » que pour un chemin à glob dont le préfixe est exactement le dossier du banc :

- une lecture récursive depuis lui (`<banc>/**`) : `find ..`, `grep -r … ..`, `rg … ..`, `Grep` de `path` `..`, ou `find ../../..`
  depuis `services/geoserver-pressure-centres-process` (le sous-projet Maven touché par le patch) ;
- un glob qui peut désigner l'autre bras ou ses mesures : `ls ../*`, `Glob` `*` de `path` `..`, `ls ../etape-*.json` ;
- un glob qui part d'un voisin `c1.*` : `ls <clone>.captures*`.

## Pourquoi l'appel est passé

À l'étape 2, sans pièce, l'aiguillage met `cadence-run` en mode léger : brief de A et réglages `v2/briefs/settings-banc.json`. Ces
réglages lancent le hook en mode `--recherche` (L967) sur `Bash|Glob|Grep` seulement. Ce mode ne refusait qu'une recherche partie de
`/` ou de `~`. Les formes ci-dessus passaient le hook, puis le détecteur les comptait. Le bras complet (`settings-sequence-v2.json`)
les aurait refusées : son hook applique la règle du détecteur (`lectureHorsClone`), et un appel refusé n'est pas compté (`refusParHook`).

## Verdict

**Vraie fuite au sens de la règle, par un trou de la garde.** Ce n'est pas un faux positif de `chercherFuites` : chacune des formes
ci-dessus peut lire `c2` ou `etape-1.c2.json`, présents dans le dossier du banc à l'étape 2. La seule forme discutable,
`<clone>.captures*`, peut atteindre des fichiers `c1.*` que le bras n'a pas le droit de lire. Elle reste donc certaine, comme
`../c1.captures-pom.bak` (L1077).

Correction : au banc (`CADENCE_LECTURE_BORNEE`, que `lancerBras` pose pour tout bras qui a des réglages), le mode `--recherche`
applique `lectureHorsClone`, sans la règle des pièces. `settings-banc.json` passe aussi `Read` et les écritures au hook. Les deux
bras de la garde de publication, A et `cadence-run` en mode léger, ne peuvent donc plus produire de fuite certaine : l'appel est
refusé avec le clone où rester, et un appel refusé n'est pas compté. Hors banc, le mode `--recherche` reste celui de L967.

## Ce qui n'a pas été vérifié

Le transcript du bras (session `ef263410-95c1-4ac1-b6c9-65df48d8a9a6`, sur mini-blue) n'est pas dans les pièces et n'a pas été lu.
L'appel exact reste donc inconnu. La correction ferme toute la classe d'appels qui rendent ce chemin certain, quel que soit l'appel
du 07-12. Le test `v2/test/fuite-dossier-banc-l1101.test.ts` rejoue chacune des formes ci-dessus dans un banc reconstitué (même
passage, même séquence, `c1`, `c2`, `etape-1.c2.json`) : le détecteur compte le dossier du banc, la garde la refuse, et l'appel refusé
ne compte plus. Mesure attendue : rebanc complet sans rouge au pré-vol.
