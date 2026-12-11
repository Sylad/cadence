# Passes « porte rouge » sans commit : classement par cause réelle (02-12)

Lot L1019, étape 1. Question de Sylvain (02-12, 16 h 57) : « qu'est-ce qui rend des tests instables si le code ne change pas ? ». Le titre du lot part de
`cadence corrections` : « 121 passes sur 230 (53 %) lancées sur une porte rouge se terminent sans changement de code ».

## 1. Ce que disait vraiment le chiffre

- **230** : toutes les passes de correction des 546 lots faits par `cadence run`. **109** suivent une revue, **121** suivent une porte rouge.
- **121 sans commit** : ce sont les 121 passes « porte rouge ». Toutes étaient comptées sans commit, quel que soit leur travail. Le lecteur des états de
  run (`runPasses`, `src/perf-runs.ts`) leur donnait toujours une liste de commits vide. La ligne du rapport disait donc 121 sur 121 (100 %).
  « 121 sur 230 » rapporte en fait les passes « porte rouge » au total des passes.
- **La réalité, lue passe par passe** : 100 passes sur 121 ont commité du code. 5 ont commité hors code (doc, `.cadence/`), 4 ont fait un commit vide
  et 12 n'ont rien commité. Au total, **21 passes sur 121 (17 %) finissent sans changement de code**, et **12 (10 %) sans aucun commit**.

## 2. Méthode (rejouable)

- **Source** : les états de `cadence run` (`~/projects/developpeur/.cadence-run/*.json`, 929 états, 15 projets). Pour chaque correction après porte rouge,
  l'état garde la sortie rouge de la porte (`rouge`, ses 4 000 derniers caractères) et le dernier mot de la session (`message`). Depuis L842, il garde aussi
  le compte des commits de la passe et leurs fichiers (13 passes seulement).
- **Périmètre** : le même filtre que `cadence corrections` (un run fini qui cite un lot). Cela donne **121 passes**. Les 2 corrections de runs sans lot
  (cluster-sante, claude-code-codex du 30-11) sont classées dans le fichier, mais hors du compte.
- **Classement** : relu à la main, une passe à la fois, d'après la sortie rouge et le diagnostic de la session (rejeu seul, charge relevée par `uptime`,
  diff). La **cause** dit ce qui a rendu la porte rouge. L'**issue** dit ce que la passe a commité : `code`, `hors-code`, `vide` ou `aucun`.
  Le classement est dans [passes-sans-commit-2026-12-02.json](passes-sans-commit-2026-12-02.json), avec la clé de `cadence corrections` (`run:<id>/porte-<n>`).
- **Commande** : `node scripts/passes-sans-commit.mjs --runs ~/projects/developpeur/.cadence-run` (`--json` pour les comptes). Elle refait le tableau,
  liste les passes nouvelles « à classer » et recoupe l'issue classée avec l'état. Le recoupement lit le compte de L842 quand il existe, sinon un sha
  cité par la session et présent dans son dépôt (`git cat-file`). Sans `--runs`, le script lit le `.cadence-run` voisin de son dépôt principal, quel que
  soit le dossier courant ; s'il ne trouve aucun état, il le dit et sort en code 2 (jamais « 0 passes »). Tests : `test/passes-sans-commit-l1019.test.ts`,
  `test/commits-neufs-l1019.test.ts`.
- **Limites** : la cause s'appuie sur le diagnostic écrit par la session, recoupé avec la sortie rouge, sans rejeu (consigne : aucun run rejoué).
  Une seule personne a classé, sans seconde relecture. Le recoupement trouve **4 écarts**, tous expliqués (§ 4).

## 3. Tableau : cause → passes

| cause | passes | part | sans changement de code | exemples (run, test) |
|---|---:|---:|---:|---|
| charge : délai ou durée dépassés sous la charge de la suite complète et des autres runs (cf. L691, L812) | 31 | 26 % | 9 | `20261116111559-2552150` (L745) `banc-niveaux-l689`, 10 s pour 1,5 × 6 s ; `20261202104758-1905240` (L906) `service-version-l984`, 6 601 ms > 5 000 ; `20261123101430-3083373` (L808) `orchestrate-add-lot-rendu-l563` R13 > 30 s et `Timeout calling onTaskUpdate` ; maritime `20261123153116-2915538` (UXW-25) `caches-probe.service.spec.ts:306` |
| défaut du lot : vrai défaut du travail (code, test, doc, budget de lignes, analyse statique, Nouveautés non régénérées) | 54 | 45 % | 5 | `20261125122029-2834739` (L839) `run-verifications-l792`, outil absent d'`OUTILS_CADENCE` ; `20261129115819-2133074` (L864) `budget.test`, 1 546 lignes pour 1 540 ; claude-code-codex `20261127081532-1648394` (L33) `sonarjs/super-linear-regex` |
| copie jetable : fichier ignoré absent ou périmé dans le worktree (cf. L789) | 14 | 12 % | 5 | ol-companion `20261125161528-981075` (L121) : `node_modules` sans `eslint-plugin-sonarjs` ; avatar-pandora `20261117095029-406066` (L59) : `frontend/dist` absent ; expertise-gis `20261117130403-2351189` (L11) : `.termes-prives` absent |
| défaut du dépôt, hors du lot : course, fichier généré périmé par un autre commit | 9 | 7 % | 0 | `20261123091218-2343586` (L807) `run-fond-journal-l773` : écriture d'état non atomique ; warhammer40k `20261125093416-1979810` (L254) : `plan.json` non régénéré par un commit de plan |
| plantage natif : node ou un outil tué (V8, SIGSEGV), non reproduit | 6 | 5 % | 2 | `20261126074325-1475678` (L872) : `Trace/breakpoint trap` de V8, 12 verts pour 1 rouge ; `20261127142029-1816045` (L921) : `Segmentation fault` de tsc sous charge |
| machine : outil ou ressource de la machine | 5 | 4 % | 0 | Node 22.22.3 refusé par Astro (avatar-pandora L59, evatosorus L51, claude-code-codex L70) ; SDK .NET absent (fonds-ecran L9) ; `pids.max` atteint (L826) |
| non reproduit, cause non trouvée | 2 | 2 % | 0 | `20261129105003-3862015` (L865) `sondes-interaction-l778` ; evatosorus `20261120110522-676051` (L52) |
| port ou processus déjà pris ; date ou heure ; réseau | 0 | 0 % | 0 | Le plafond de processus de L826 est classé « machine ». L'horloge murale de WSL qui saute sous charge (L1013) est classée « charge ». Les 504 du B55 de maritime-atlas sont des avertissements, pas l'échec. |
| **total** | **121** | | **21** | |

**Les 21 passes sans changement de code** : charge 9 (43 %), copie jetable 5 (24 %), défaut du lot 5 (24 %), plantage natif 2 (10 %).
Les 5 « défaut du lot » sont de vraies corrections faites sans code : une adresse privée retirée d'une doc, une phrase de doc, le registre rendu, et la
déclaration d'adoption de l'analyse (un commit vide, puis les lignes de base). **Les 12 passes sans aucun commit** : charge 9, plantage natif 2, copie jetable 1.

**Session qui s'arrête sans corriger un vrai bug** : aucune passe sur un vrai défaut ne s'est arrêtée sans le corriger. Deux sessions se sont arrêtées
sur une porte rouge « charge » : L765 rend « la suite tourne encore en arrière-plan », sans rapport, et L1001 (3ᵉ passe) pose une question.

## 4. Écarts du recoupement (4)

- `run:20261123101430-3083373/porte-2` et `/porte-4` (L808) : la session cite ses commits rebasés et intégrés, pas un commit neuf.
- `run:20261202104758-1905240/porte-2` (L906) : L842 compte **6 commits**, mais la session n'en a fait aucun. Ce sont les commits du lot réécrits par le
  rebase (`rev-list avant..HEAD` après un rebase). La mesure de L842 surcompte donc après un rebase. Corrigé à la revue de L1019 pour les corrections
  à venir (patch-id, § 6, lot 5). L'état déjà écrit de L906 garde son 6 : sur les états du 02-12, `cadence corrections` dit encore 2 sur 13 mesurées,
  le classement en compte 3 (23 %).
- `run:20261125155118-637991/porte-1` (L262) : la session cite le dernier commit du lot, déjà fait.

## 5. Pourquoi le rejeu seul de L842 n'a pas évité les passes « charge »

Le remède du titre de L1019 (« rejouer les seuls rouges avant de relancer une passe ») existe depuis L842 (25-11). Les états n'en portent aucune trace
avant le 02-12 : aucune ligne de rejeu dans les sorties rouges, et aucun `sensibles_charge` dans les 929 états. Aucun test n'a donc jamais été excusé.
Depuis le 02-12, il a été tenté 9 fois sans éviter la passe :

- 3 fois (L1001) : `Timeout calling onTaskUpdate`, une erreur que vitest ne rattache à aucun test, donc rien à rejouer seul.
- 4 fois : le test rejoué seul juste après est encore rouge. 3 fois c'est `service-version-l984`, sur une machine qui fige environ 3 s sous la même
  charge. La 4ᵉ fois (L787), c'était un vrai défaut.
- 2 fois : lanceur non reconnu, `bash scripts/porte-tests.sh` (maritime-atlas) et une commande enchaînée (claude-code-codex). Sans `testReplay` déclaré.

## 6. Étape 2 : seuil, mécanisme posé, lots proposés

La charge dépasse 40 % des passes sans changement de code (43 %, et 9 des 12 sans aucun commit). Son remède existe déjà (L842, L812). Les trous du § 5
demandent un choix (rejouer une suite de 30 min, excuser une erreur non rattachée), ils ne sont pas sûrs sans décision : ils sont proposés en lots.

**Mécanisme posé ici, sûr** : le chiffre de départ (100 % sans commit) venait du lecteur, pas des sessions. `cadence corrections` lit maintenant le compte
de commits de L842 et dit non mesurées les passes d'avant L842. Sur les mêmes états, la ligne devient : « 121 passes lancées sur des tests, 2 terminées
sans changement de code sur 13 mesurées (15 %, passes sans commit) ; 108 non mesurées ». La cible de L1019 (< 10 %) se lit désormais sur les seules
passes mesurées.

Lots proposés, du plus au moins de passes servies :

1. **Copie du run à jour des dépendances** (9 passes sur `node_modules`, 2 sur `dist/`, 2 sur `.termes-prives`) : `npm ci` dans le worktree quand le
   verrou diffère de celui de l'installation, et les fichiers ignorés nommés de L789. Mesure : zéro porte rouge « rapport JSON illisible » ou fichier absent.
2. **Rejeu après une erreur non rattachée** (`onTaskUpdate`, 3 passes depuis le 02-12 et 4 avant) : rejouer une fois les fichiers en cours au moment de
   l'erreur, à workers réduits. Mesure : passes L1001-like.
3. **Rejeu seul différé quand la charge est haute** (`service-version-l984`, 3 passes) : attendre que la charge redescende sous un seuil, ou rejouer deux fois.
4. **Commande de porte tuée par un signal relancée une fois** (6 plantages natifs) : au niveau de la porte du run. L851 l'avait posé dans `scripts/qualite.mjs` (d3758f92), puis l'a retiré (299fea53) : la raison de ce retrait est à relire avant le lot.
5. **Compte de commits de L842 sans les commits rebasés** (§ 4, L906) : compter les patch-id neufs, pas `avant..HEAD`. **Fait à la revue de L1019** :
   un commit neuf est dans HEAD, ni dans la tête d'avant la session ni dans une autre branche (la cible), et son patch-id (pour un commit vide : auteur,
   date, sujet) n'est celui d'aucun commit sorti de la branche (`avecMesure`, `scripts/passes-porte-rouge.mjs`).
6. **`testReplay` déclaré dans maritime-atlas et claude-code-codex** (2 lanceurs non reconnus) : de la configuration propre à chaque projet.
   **L1027 (10-12)**, côté cadence : la porte du run conseillait `porte.testReplay` pour une commande enchaînée par `&&`, clé que la lecture de
   `cadence.yaml` y refuse ; elle conseille maintenant une porte en parties, et joue un `testReplay` déclaré partout où la lecture l'accepte (un `;`
   ou un tube compris, comme `verify --gate`). À porter dans le plan de chaque projet, après relecture de sa commande `porte.test` :
   - maritime-atlas (`bash scripts/porte-tests.sh`) : ses rouges sont nommés `FAILED porte::<suite>` ; `{files}` ne reçoit rien pour un tel nom
     (pas de fichier de test avant `::`, vérifié par `v2/test/run-rejeu-seul-l842.test.ts`), donc `testReplay: "bash scripts/porte-tests.sh {files}"`
     seul ne rejouerait aucun rouge. Il faut d'abord que la porte nomme le fichier du test rouge (le script laisse passer la sortie du lanceur, ou
     `porte.test` en parties, une par lanceur, chacune avec son `replay`), puis que le script transmette ses arguments au lanceur ;
   - claude-code-codex (commande enchaînée) : avec `&&`, `||` ou un sous-shell, `porte.test` en parties `[{ dir, run, replay }]`, un `replay` avec
     `{files}` par lanceur ; avec un `;` ou un tube seulement, `testReplay` suffit. Une partie sans `replay` ni lanceur reconnu se voit conseiller le
     `replay` de la partie, jamais `porte.testReplay`, refusé en mode parties (revue de L1027).
   Mesure : plus aucune ligne « rouges non rejoués seuls (L842) — … lanceur non reconnu » ni « enchaîne plusieurs commandes » dans leurs états.
   **Porté hors de ce dépôt le 11-12** par le lead, avec les recettes ci-dessus : lot L140 de claude-code-codex (`porte.test` en parties, un
   `replay` par lanceur) et lot Q-REPLAY1 de maritime-atlas (la porte nomme d'abord le fichier du test rouge, puis le script transmet ses
   arguments). Une session de cadence ne lit ni n'écrit hors de son dépôt : la suite de ces deux lots revient à leurs projets.
