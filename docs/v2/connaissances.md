# Connaissances par projet (L1016, essai)

Les sessions de `cadence run` tournent sans mémoire (`autoMemoryEnabled: false`, `v2/src/socle.ts`). Les pièges vécus d'un projet
restaient dans la mémoire du lead. L'essai : un fichier court par dépôt, que la revue de chaque lot enrichit et que le run lit.

## Le fichier

`.cadence/connaissances.md`, commité dans le dépôt du projet. Une puce par piège vécu, un fait du projet vérifié dans le code ou
par une commande (« les tests du front veulent `TZ=UTC`, la CI la pose »). Pas une règle déjà écrite dans le CLAUDE.md.

```markdown
# Connaissances du projet

- Les tests du front veulent `TZ=UTC` ; la CI la pose, pas `npm test`.
```

## Qui l'écrit

- Le `code-reviewer` termine son rapport, s'il y a lieu, par une section **Lived pitfall** : une ligne au plus, apprise du lot.
  Sa réponse courte la redonne sur une ligne `Pitfall: …`. Il n'écrit pas le fichier (`agents/code-reviewer.md`).
- Le lead ajoute cette ligne au fichier et la commite avec le plan (`skills/lead/SKILL.md`, section 3, point 3).
  Ce commit suit `raf done` et cite le lot : le fichier compte comme fichier du plan (`isKnowledgeFile`, `src/plan/plan-side.ts`), le
  commit n'est pas du travail du lot et ne rouvre pas sa revue. Avec un autre fichier hors du plan, il en est.
  Arrivé sur la branche de base pendant la porte d'un `cadence run`, seul ou avec le plan, il ne la fait pas rejouer (L1266) ; avec un autre
  fichier, si ([2026-11-09-cadence-run.md](2026-11-09-cadence-run.md#déroulé)).
- Une session de run ne le modifie pas : son brief le lui dit.

## Ce que le run en fait

`cadence run` lit le fichier dans le worktree, donc au commit de départ, et l'ajoute à la suite de la demande
(`scripts/connaissances-run.mjs`). Absent ou vide : rien. Borne : 2 000 jetons estimés (4 caractères par jeton). Au-delà, le fichier
n'est pas donné à la session et le run le dit : `connaissances du projet : .cadence/connaissances.md non donné à la session,
~2 400 jetons au-delà de la borne de 2000 : à raccourcir`. Donné, le run l'écrit aussi (`… donné à la session (~350 jetons)`) et
note le compte dans son état (`connaissances_jetons`) : c'est le coût par session.
Le texte entre tel quel : un `$'` ou un `$&` écrit dans un piège n'est pas lu comme un motif de remplacement.

## La mesure

Au banc séquence `aether-b68` (6 lots d'un même projet), deux bras qui ne diffèrent que par la clé `connaissances: true` de
`bras.yaml` :

```yaml
cadence-run-connaissances:
  modele: opus
  brief: <dépôt de cadence>/v2/briefs/bras-A.md
  aiguillage: true
  connaissances: true   # le bras reçoit .cadence/connaissances.md du clone, à la suite de la demande, comme cadence run
```

`cadence2 bench sequence aether-b68 --candidat cadence-run-connaissances --reference cadence-run`. Le bloc entre dans l'empreinte
du bras. Le clone part du commit de la séquence : le fichier doit y être (graine écrite par le lead depuis sa mémoire du projet,
ou les pièges vus aux étapes d'un premier passage). Critères : régressions, sorties attendues, coût en jetons. Sans gain, le
mécanisme est retiré (ce fichier, `scripts/connaissances-run.mjs`, la clé du banc, les deux consignes).

État au 10-12 : mécanisme en place, mesure non jouée.
