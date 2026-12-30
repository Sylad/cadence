# Connaissances du projet
- Les refus du hook pre-push sont préfixés « raf: » (src/cli/gates.ts:275) : un faux hook de test sans ce préfixe masque toute lecture ancrée en début de ligne (revue L1149, 12-12).
- Le plan complet de L1275 figure dans `main:.cadence/raf.yaml:8324`, alors que `raf show L1275` échoue dans la branche du lot. (L1275, 2026-12-30)
- `rebaserDisjoint` compte les commits avec `rev-list`, mais détermine `plan_seul` sur le diff net entre les deux têtes (run.ts:339-343). (L1266, 2026-12-30)
- après un rebase disjoint, `etapeApresAvance` peut activer la sélection ciblée même sans `run.fastGate` déclaré. (L1265, 2026-12-30)
- `tagPousse` (src/repo/tenue.ts:41) est vrai dès que la branche est poussée, même si l'étiquette est restée locale ; seul `tagPublie` (src/repo/gel-release.ts:109) interroge le remote. (L1269, 2026-12-30)
- `cadence moteur passe` ne lit les machines à commande `etat` qu'en début de passage et après une intégration (moteur.ts:462 et :474) ; seul le registre local est relu avant chaque lancement. (L1250, 2026-12-30)
- `isTestFile` reconnaît les fichiers `.spec.ts`, mais `docSyncSet` applique exclusivement les motifs configurés. (L1124, 2026-12-30)
- Le banc écarte les sorties invalidées par `temoinsEnDefaut` dans `v2/src/sequence/verdict.ts:95`, même si leur verdict individuel est « oui » ou « non ». (L1125, 2026-12-30)
- `vitest related --run` qui ne reçoit que des pages (.md, .yaml) sort en code 0 avec « No test files found », et `jouer` (scripts/porte-rapide.mjs:287-290) rejoue alors toute la suite. (L1244, 2026-12-30)
