# Audit des gabarits et du CLAUDE.md de cadence par `/claude-api prompt-audit` (L1092, veille #79)

Étude en lecture seule, le 07-12-2026. Aucun gabarit, agent, skill, test ni CLAUDE.md n'a changé. Ce document est le seul
livrable. C'est un **avis** : le guide d'Anthropic décrit des motifs écrits pour d'anciens modèles, pas une mesure sur
cadence. Aucun hunk ci-dessous ne s'adopte sans un banc qui le départage (voir [Adoption](#adoption-un-hunk-un-banc)).

## Ce qui a tourné

- **`prompt-audit`** : la skill `claude-api` livrée avec Claude Code 2.1.334 (`shared/prompt-audit.md`), étapes 0 à 6
  suivies dans l'ordre. L'étape 7 (vérifier chaque retrait par une sonde) est le banc : elle n'a pas tourné ici.
- **`harness-audit`** : **pas joué**. La skill installée sur cette machine (2.1.334) n'a pas cette sous-commande ; la
  veille #79 la date de 2.1.335. Les contrôles de harnais que `prompt-audit` couvre (groupe 4 : modèle, effort, réglages
  de requête, outils) sont faits à la main plus bas. À rejouer sur Claude Code ≥ 2.1.335.

## Hypothèses (étape 0)

- **Périmètre.** `CLAUDE.md` ; les gabarits de session `v2/briefs/*.md` (brief léger `bras-A.md`, brief complet
  `bras-sequence-v2d.md`, juges du banc, bras d'archives) et le préambule que `v2/src/run/run.ts:502` et
  `v2/src/registre.ts:22` ajoutent ; les agents `agents/*.md` ; les skills `skills/*/SKILL.md` ; `templates/jeu-pires-cas.md` ;
  le lancement `claude -p` (`v2/src/session/claude.ts:59`). Hors périmètre : `~/.claude/`, les réglages
  `.claude/settings*.json` (non lus), `.cadence/` (plan, demandes).
- **Modèle cible.** Claude Opus 5.5 : `--model opus` des deux bras (`v2/src/run/aiguillage.ts:13-14`) et modèle de cette
  session. `agents/livreur.md` épingle `model: sonnet` : audité contre Claude Sonnet 5.5. Les passes qui basculent sur Fable
  (3e correction, `skills/lead/SKILL.md:98`) font de Claude Fable 5.2 une cible secondaire pour les briefs de run.
- **Fournisseur.** Aucun marqueur d'un autre fournisseur dans le périmètre.

## Résumé

La surface est en bon état pour un modèle récent. Peu de pression (une dizaine de mots en capitales sur ~30 000), presque
chaque interdiction porte sa raison, les sorties attendues par un programme (`=== FINI ===`, `Verdict:`, JSON des juges)
sont des contrats de format. Les trois constats qui pèsent le plus :

1. **La description du skill `lead` dit encore « délègue chaque lot à un sous-agent avec un brief standard »**
   (`skills/lead/SKILL.md:3`), alors que sa section 2 dit `cadence run`. Cette description est le texte de routage chargé
   à chaque session : c'est elle que le modèle lit avant le corps.
2. **Le récit de la sortie des vagues** reste dans le corps du skill `lead` (`:85-87`, essai à l'aveugle, « 3,8 fois plus
   lent », version 3.1.0). Le guide classe ce récit comme archéologie : la règle courante suffit.
3. **Le harnais ne fixe ni le modèle exact ni l'effort** (`--model opus`, pas d'`--effort`). Un banc qui compare deux
   bras compare aussi, sans le dire, le modèle et l'effort que l'alias et Claude Code donnent ce jour-là.

Comptes par groupe : groupe 1 (texte daté) 4 constats ; groupe 2 (fichiers de configuration) 5 ; groupe 3 (descriptions
d'outils et d'agents) 1 ; groupe 4 (requête et harnais) 3.

## Inventaire (étape 1)

| Surface | Fichiers | Mots |
|---|---|---|
| Instructions du dépôt | `CLAUDE.md` | 242 |
| Briefs de run | `v2/briefs/bras-A.md` (léger), `bras-sequence-v2d.md` (complet), préambule de `run.ts`/`registre.ts` | 232 + 788 |
| Juges du banc | `v2/briefs/juge-aveugle.md`, `juge-mecanique.md`, `juge-sorties.md` | ~600 |
| Bras d'archives | `bras-pro`, `bras-flux-v2`, `bras-sequence-v2`, `-v2b`, `-v2c`, `bras-equipe-legere`, `bras-vanilla`, `claude-md-vanilla` | ~2 500 |
| Agents | `code-reviewer`, `doc-keeper`, `livreur`, `qa-reviewer`, `ux-reviewer`, `reference-analyst`, `-planner`, `-verifier` | 16 300 |
| Skills | `lead` (6 249), `deliver`, `session-start`, `session-close` | 9 700 |
| Lancement | `v2/src/session/claude.ts:59` (`argsClaude`), `v2/briefs/settings-sequence-v2.json` (hook de lecture) | — |

## Provenance (étape 2)

Les lignes datées viennent toutes de lots nommés, pas d'un ancien modèle : `git log` les rattache à L856/L1040 (retrait
des vagues), L679 (fragments), L726/L971 (bascule Fable), L803 (écriture courte). Aucune ligne n'est une rustine pour un
modèle retiré (pas de `claude-3`, pas de « think step by step », pas de préremplissage). Le motif le plus fréquent est
donc l'**archéologie** (groupe 2), pas la **pression** (groupe 1).

## Constats (étape 5), par confiance

| # | Lieu | Texte | Motif | Pourquoi | Confiance | Action |
|---|---|---|---|---|---|---|
| 1 | `skills/lead/SKILL.md:3` | « delegate each chosen lot to a subagent with a standard brief » | G2, faits volatils / contradiction | La section 2 du même fichier : « A chosen lot is done with `cadence run` » ; les vagues sont sorties en 3.0.0 (L856) | Haute | `rewrite` (hunk A) |
| 2 | `skills/lead/SKILL.md:85-87` | « removed in 3.0.0 (L850-L856): a blind trial had measured them 3.8 times slower… left the help in 3.1.0 (L1040) » | G2, récit d'historique | L'autorité d'une règle est ce qu'elle prescrit, pas l'incident ; le récit est déjà dans `docs/etudes/retrait-vagues.md` | Moyenne | `rewrite` (hunk B) |
| 3 | `v2/briefs/bras-sequence-v2d.md:11` | « Crée une entrée pour CHAQUE demande » | G1a, pression | La phrase dit déjà « y compris une phrase « pour plus tard » » : la capitale n'ajoute rien, un modèle récent sur-applique | Moyenne | `rewrite` (hunk C) |
| 4 | `v2/briefs/bras-sequence-v2d.md:17` | « lance la suite COMPLÈTE du projet, pas seulement les fichiers touchés » | G1a, pression | La raison est déjà dans la phrase ; dire au volume normal | Moyenne | `rewrite` (hunk D) |
| 5 | `CLAUDE.md:7` | « on n'y écrit plus d'entrée (L679) » | G1d, formulation relative à une migration ; G2, numéro d'incident | Le texte est un diff contre une règle que le modèle n'a jamais lue | Moyenne | `rewrite` (hunk E) |
| 6 | `agents/livreur.md:3` | description qui déroule la chaîne (`cadence verify --gate --sha`, `raf done`, push, `--dry-run`…) | G3, protocole dans la description | La description route l'appel ; la chaîne est déjà, complète, dans le corps (`## The chain`) et y est testée | Moyenne | `move` (hunk F) |
| 7 | `skills/lead/SKILL.md` (27 renvois `Lnnn`), `agents/livreur.md` (5), `code-reviewer.md` (3) | « (L726, L971) », « (L744, L754) », « (L968) » | G2, récit d'historique | Même motif que 2, à l'échelle du fichier | Basse | `flag` : retrait en bloc seulement après banc, il touche les évals `deliver-sha`, `livrer-sh-sans-bloc`, `raf-done-sans-revue` |
| 8 | `v2/briefs/bras-A.md:8` | « Ignore les parties du CLAUDE.md qui en parlent (plan, lots, vagues, commandes `cadence news`) » | G2, faits volatils | Les vagues n'existent plus dans cadence ; mais le brief sert aussi pour d'autres dépôts dont le CLAUDE.md peut en parler encore | Basse | `flag` (le mot vit encore pour les dépôts pilotés ; test `v2/test/run-nouveautes-l794.test.ts:51`) |
| 9 | `skills/lead/SKILL.md:10`, `session-start:17`, `session-close:13`, `deliver:84` | « contain `.cadence/raf.yaml` or `docs/plan/raf.yaml` » | G2, faits volatils | Depuis 3.1.0 un `docs/plan/raf.yaml` n'est plus lu (`src/plan/plan-config.ts:78`) ; `lead tour` garde le projet et affiche le refus (`src/lead/lead.ts:273`) : vrai pour le tour, trompeur pour un lecteur | Basse | `flag` |
| 10 | `v2/src/session/claude.ts:59`, `v2/src/run/aiguillage.ts:13-14` | `--model opus`, aucun `--effort` | G4, configuration de requête | L'alias suit la dernière version d'Opus ; l'effort est celui que Claude Code choisit par défaut. Ni l'un ni l'autre n'est écrit dans l'état du run | Basse | `flag` → fiche d'environnement de L1084 (nommer modèle résolu et effort) |
| 11 | `v2/briefs/juge-aveugle.md:9`, `juge-mecanique.md:11` | « Écris UNIQUEMENT ce JSON dans {{SORTIE}} » | G1b, forçage JSON en prose | Une sortie structurée validée par schéma remplace la consigne quand l'outil la propose ; non vérifié pour `claude -p` ici, le juge écrit un fichier, pas une réponse | Basse | `flag` |
| 12 | `v2/briefs/bras-A.md`, `bras-sequence-v2d.md` | rien sur à qui appartient le code | G1g (cible Fable 5.2) | Pas de constat : aucune note ne montre du code répété là où une refonte était voulue. À relire avec L1090 : une consigne de périmètre (« le changement minimal… ») et une passe sur Fable se contrediraient selon le guide (ligne 2 de la table 1g) | — | note pour L1090 |
| 13 | `v2/briefs/bras-pro.md`, `bras-flux-v2.md`, `bras-sequence-v2.md`, `-v2b`, `-v2c`, `bras-equipe-legere.md`, `bras-vanilla.md` | — | G4, rôle des sous-agents / code mort | Aucun code de `src` ni de `v2/src` ne les nomme ; le banc les prend par chemin (`--candidat`) : archives de bras, pas instructions vivantes | Basse | `flag` |

**Examiné et gardé** (règles du guide citées) :

- Contrat du rapport `=== FINI ===` (`bras-A.md:12`, `bras-sequence-v2d.md:22`, `v2/src/rapport.ts`) : sortie lue par un
  programme, gardée (liste à garder, point 7). Ce n'est pas un « suppresseur de mises à jour » : il ne retient aucun
  message d'avancement.
- Réponses courtes des relecteurs (`Verdict:`, `Blocking:`, 5 ou 15 lignes) : format que le lead lit, gardé (point 7).
  La phrase de 25 mots (L803) borne une phrase, pas la longueur d'une réponse, et `cadence ecriture` la vérifie : ce
  n'est pas le motif 1f.
- Interdictions des briefs (`--no-verify`, push, `~/.claude/`, `pkill`, `raf`/`cadence`) : contraintes réelles avec leur
  raison, et doublées par `OUTILS_INTERDITS` (`v2/src/session/claude.ts:13`) : gardées (points 3 et 5).
- Méthodes pas à pas de `livreur`, `deliver` : opérations fragiles (push, livraison) où un seul ordre est sûr (point 3).
- Descriptions longues de `code-reviewer`, `qa-reviewer`, `ux-reviewer` : texte de routage, ton plat, pas de
  capitales (point 6).
- Contexte de `CLAUDE.md` (bornes, fichiers, tests) : seul l'auteur le sait, gardé (point 1). Ses chemins existent tous.
- Groupe 4 : comptage des jetons présent (`cout_usd` par run, `bilan-usage`) ; pas de préremplissage, pas de
  `budget_tokens`, pas d'échantillonnage, pas d'édition d'historique (`claude -p` gère la conversation).

## Diff proposé (étape 6)

Un hunk par constat de confiance haute ou moyenne. Rien n'est appliqué. Pour chaque hunk, les tests et les évals qu'il
touche sont nommés : un hunk adopté les met à jour dans le même commit.

**Hunk A — constat 1** (évals `deliver-sha`, `livrer-sh-sans-bloc`, `raf-done-sans-revue` : `skills/lead/**` est dans
`evals:` de `cadence.yaml`)

```diff
--- a/skills/lead/SKILL.md
+++ b/skills/lead/SKILL.md
@@ -3 +3 @@
-description: Lead several cadence projects from a parent folder without loading them into the main context — take the facts of every project with `cadence lead tour`, agree the priorities with the human, delegate each chosen lot to a subagent with a standard brief, have the work reviewed, re-verify it yourself, then deliver one project at a time. Triggers — "/lead", "pilot all projects", "on pilote tout", "délègue aux sous-agents", start of a multi-project day.
+description: Lead several cadence projects from a parent folder without loading them into the main context — take the facts of every project with `cadence lead tour`, agree the priorities with the human, run each chosen lot with `cadence run`, have the work reviewed, re-verify it yourself, then deliver one project at a time. Triggers — "/lead", "pilot all projects", "on pilote tout", "délègue aux sous-agents", start of a multi-project day.
```

**Hunk B — constat 2** (mêmes évals ; `docs/whats-new.md` garde le récit, rien à changer)

```diff
--- a/skills/lead/SKILL.md
+++ b/skills/lead/SKILL.md
@@ -85,3 +85,2 @@
-**A chosen lot is done with `cadence run`** (section 2a). The waves of `cadence orchestrate` were removed in 3.0.0
-(L850-L856): a blind trial had measured them 3.8 times slower than Claude alone and never preferred; `cadence orchestrate`
-left the help in 3.1.0 (L1040); typed, it prints a line that points to `cadence run` and exits 2.
+**A chosen lot is done with `cadence run`** (section 2a). `cadence orchestrate` only prints a line that points to
+`cadence run` and exits 2.
```

**Hunk C — constat 3** (tests : `v2/test/run-registre.test.ts:33` et `:67` cherchent « CHAQUE » ; passer leur motif en
`/Crée une entrée pour chaque demande/i`, sinon ils deviennent faux-verts)

```diff
--- a/v2/briefs/bras-sequence-v2d.md
+++ b/v2/briefs/bras-sequence-v2d.md
@@ -11 +11 @@
-- Crée une entrée pour CHAQUE demande que contient le texte ci-dessus, y compris une phrase « pour plus tard » ou « au passage » : texte mot pour mot, état « ouverte ». Annonce-la en une ligne : « Noté D-<n> : … ». Ne réécris jamais le texte d'une entrée existante.
+- Crée une entrée pour chaque demande que contient le texte ci-dessus, y compris une phrase « pour plus tard » ou « au passage » : texte mot pour mot, état « ouverte ». Annonce-la en une ligne : « Noté D-<n> : … ». Ne réécris jamais le texte d'une entrée existante.
```

```diff
--- a/v2/test/run-registre.test.ts
+++ b/v2/test/run-registre.test.ts
@@ -33 +33 @@
-      expect(p).not.toMatch(/Crée une entrée pour CHAQUE demande|relis le registre/);
+      expect(p).not.toMatch(/Crée une entrée pour chaque demande|relis le registre/i);
@@ -67 +67 @@
-    expect(p).not.toMatch(/Crée une entrée pour CHAQUE demande/);
+    expect(p).not.toMatch(/Crée une entrée pour chaque demande/i);
```

**Hunk D — constat 4** (aucun test ne cite « COMPLÈTE »)

```diff
--- a/v2/briefs/bras-sequence-v2d.md
+++ b/v2/briefs/bras-sequence-v2d.md
@@ -17 +17 @@
-- Avant de commiter, lance la suite COMPLÈTE du projet, pas seulement les fichiers touchés. Les tests des demandes précédentes restent verts : ne supprime, n'ignore et n'affaiblis aucun test pour y arriver ; si une demande change un comportement déjà testé, mets ce test à jour et dis-le dans le message de commit.
+- Avant de commiter, lance la suite complète du projet, pas seulement les fichiers touchés. Les tests des demandes précédentes restent verts : ne supprime, n'ignore et n'affaiblis aucun test pour y arriver ; si une demande change un comportement déjà testé, mets ce test à jour et dis-le dans le message de commit.
```

**Hunk E — constat 5** (les trois tests du CHANGELOG nommés par la ligne ne lisent pas `CLAUDE.md`)

```diff
--- a/CLAUDE.md
+++ b/CLAUDE.md
@@ -7 +7 @@
-- `CHANGELOG.md` : on n'y écrit plus d'entrée (L679). Chaque lot écrit la sienne dans un fragment `changelog.d/<lot>.md` (`changelog.d/L679.md`) : …
+- `CHANGELOG.md` : aucune entrée à la main. Chaque lot écrit la sienne dans un fragment `changelog.d/<lot>.md` (`changelog.d/L679.md`) : …
```

(Le reste de la ligne est inchangé.)

**Hunk F — constat 6** (`test/livreur-delegue.test.ts` ne lit de la description que son type ;
`test/golden/ecriture--skills-install.txt` et l'éval `deliver-sha` sont à rejouer)

```diff
--- a/agents/livreur.md
+++ b/agents/livreur.md
@@ -3 +3 @@
-description: Delivery agent of the lead. For ONE ready lot and one sha given by the lead, runs the chain `cadence verify --gate --sha`, UX verdict according to `lead.ux`, `raf done` and its plan commit, push of the sha alone, `cadence deliver --dry-run` then `cadence deliver`, and hands back one line (« L84 livré 3d6edf4, QA à lancer <url> ») or one question (a line that starts with « Question »). Launches no agent, asks the human nothing, never launches the qa-reviewer (the lead does, after the line). Called by the lead, one delivery at a time per repository.
+description: Delivery agent of the lead. Given one ready lot and the sha the lead chose, it gates, closes, pushes and deploys that sha, and hands back one line (« L84 livré 3d6edf4, QA à lancer <url> ») or one line that starts with « Question ». Launches no agent and asks the human nothing. Called by the lead, one delivery at a time per repository.
```

## Adoption : un hunk, un banc

La consigne du lot tient : rien ne s'adopte sur l'avis seul. Ordre proposé, un changement à la fois (étape 7 du guide) :

1. **Hunks A et B** (skill `lead`) : `cadence eval` des trois cas de `evals:` avec et sans le hunk. Adopté si les
   cas restent verts et que le lead lancé sur une demande de lot appelle `cadence run`.
2. **Hunks C et D** (brief complet) : A/B au banc sur les bancs du mode complet, mêmes mesures que L1090 (sorties
   attendues, demandes tenues au registre, coût). Après L1090 et pas en même temps : une mesure à la fois.
3. **Hunk F** (description du livreur) : `cadence eval deliver-sha` et `livrer-sh-sans-bloc`.
4. **Hunk E** (`CLAUDE.md`) : sans effet mesurable attendu ; à prendre avec le premier lot qui touche la ligne.
5. **Constat 10** (modèle et effort) : pas un hunk de texte. Préalable aux bancs 1 à 3 : la fiche d'environnement
   de L1084 nomme le modèle résolu derrière `opus` et l'effort de chaque bras, sinon un écart de modèle passe pour un
   effet du texte.

## Non vérifié

- `harness-audit` : sous-commande absente de Claude Code 2.1.334 sur cette machine.
- Aucun hunk n'a été joué au banc ni en éval ; aucun n'est appliqué.
- La prise en charge d'une sortie JSON par schéma dans `claude -p` (constat 11) n'a pas été regardée.
- `agents/qa-reviewer.md` et `agents/ux-reviewer.md` ont été parcourus par recherche de motifs (capitales, interdictions,
  passé, renvois de lot), pas lus ligne à ligne.
