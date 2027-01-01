[← cadence](../README.md)

# spec

`cadence spec check <fiche.yaml>` checks a **sheet** (`fiche.yaml`, the machine-readable output of the spec step): a **screen sheet** (a lot with `screen:`), a **back-end sheet** (a lot that changes a behaviour without a screen) or a **mixed sheet** with both parts. The screen part is designed in
[docs/etudes/superpowers/specs/2026-10-10-etape-spec-design.md](etudes/superpowers/specs/2026-10-10-etape-spec-design.md)). Start from the template
[`templates/fiche.yaml`](../templates/fiche.yaml) (it passes the check as is), a worked example sits next to the design. It prints one
`✗ …` line per violation and exits **0** when the sheet is valid, **1** with violations, **2** when the file is missing, is not YAML or the usage is wrong. 
**Language of the sheet** (`language:` of `cadence.yaml`, L791, [docs/config.md](config.md#language-of-the-project-files-language)). Without the key, or with
`fr`, the states are the French names below (`vide`, `chargement`, `erreur`, `charge`). With `language: en`, start from
[`templates/fiche.en.yaml`](../templates/fiche.en.yaml) and [`templates/fiche-back.en.yaml`](../templates/fiche-back.en.yaml): the required
states are `empty`, `loading`, `error` (and `loaded` when the screen has data), so wherever this page says `vide`, `chargement`, `erreur`
or `charge`, read `empty`, `loading`, `error` or `loaded` — the required `etats`, the state of a rule that carries `masque`, the mockup
sections `#etat-empty`… and captures `maquette-empty-1440.png`, and the states `spec qa` derives from. A sheet with the French states
is then refused (« empty », « loading », « error » manquant(s)), and an English one is refused without the key. The texts of the rules,
labels and planned test names are in English; the keys (`ecran`, `etats`, `regles`, `enonce`…) do not change, nor do the messages of the
command.

The invariants:

- `ecran` has `id`, `titre`, `route` (starts with `/`), `lot`, `maquette`, and `largeurs: [1440, 390]`; `etats` holds at least `vide`, `chargement`, `erreur` (`empty`, `loading`, `error` with `language: en`), none twice;
- `ecran.maquette_ecran` (optional, L573) is the path of the page that draws the states when it is not the index `ecran.maquette`. The spec step checks the index: each field of the sheet is an entry `<p data-testid="<id>">…</p>` of `maquette.html` and each state a `<section id="etat-<état>">…</section>`, with the captures `maquette-<état>-<largeur>.png` beside it. With `maquette_ecran`, the program first adds to the index what that page draws and the index lacks (an entry per field, a section per state, never twice) and copies into the folder of the sheet the captures held beside the page (never over an existing one), then commits them with the `plan.commit` template (default `docs(<lot>): index de la maquette complété depuis maquette_ecran (orchestrate <wave>)`, which `--dry-run` also runs through the `commit-msg` hook). A refused commit puts the index and the captures back as they were (neither modified nor staged), so the session sees no dirty tree and the finding stays. What the page does not draw is not invented: the finding stays, and reads « présent dans maquette_ecran, absent de l'index » when only the index misses it. A path outside the repository, a missing page or the index itself is ignored;
- `champs[]`: a unique kebab-case `id` (it is also the mockup's `data-testid`), `libelle`, `type`, `source`, and a boolean `obligatoire`;
- `regles[]` are numbered `R1`, `R2`… in order with no gap; each has an `etat` that is one of `etats`, an `enonce`, a `message` (the exact text on screen, or `null`),
  a `statut` — `sourcee` with the `source` it comes from, or `hypothese` with the `si_faux` that says what would change — and at least one planned test, named `Rn — …`;
- **at least one negative criterion** (D-27, L759): a rule marked `negatif: true` states what must **not** happen (« the list is never shown empty », « nothing is written », « never an incident ») and its test checks that it does not. A new sheet without one gets `✗ regles : aucun critère négatif …`; a sheet first committed before 2026-12-07 without one gets a `⚠` warning instead (the upgrade path); `negatif` is `true` or `false` (anything else is reported). This holds for every kind of sheet (screen, back-end, mixed); the four templates and the examples carry one. See [Negative criteria](#negative-criteria-l759) below;
- `masque` (optional, only on a rule of state `vide`, `empty` with `language: en`) lists the fields the rule makes disappear: every id must be a field of the sheet and none may be one the rule shows in `champs`;
- **no question left to the coder** (L1327): the four keys below are required on the screen part. A value that does not apply is written `sans objet : <raison>` (`not applicable: <reason>` in English), never left out:
  - `interactions[]`: `geste`, `souris`, `clavier`, `tactile`, `effet`, `retour` (the visible feedback), and optionally `champ`;
  - `donnees[]`: one entry per field of `champs`, with `champ`, `source` (exact), `unite`, `format`, `absente` (what is shown without a value), or `champ` and `sans_objet`;
  - `etats_donnees`: `perimee` (stale), `panne` (source down), `partielle`, `changement_de_jour`;
  - `hors_perimetre`: what the lot does not do;
- **no doubtful wording** (L1327): « etc. », « si besoin », « adapté », « approprié », « à voir », « TODO » and their English forms anywhere in the sheet, « par exemple » / « for example » in the statement of a rule, are refused with their line. Exact texts (`message`, `libelle`, `titre`), code spans and paths are not judged. The list lives in `src/spec-formulations.ts`; `spec.formulations` of `cadence.yaml` replaces it ([config](config.md#spec-reviewers-and-refused-wordings-spec)). For these two rules, a sheet first committed before 2027-01-01 gets `⚠` warnings instead of a refusal;
- `actions[]` are numbered `A1`… in order, their `declencheur` is a field id (or `null` for the page load), their `appel` reads `VERB /path`, and the `regles` they carry exist.

**Back-end sheet** (L187; design: [docs/etudes/superpowers/specs/2026-10-11-etape-spec-back-design.md](etudes/superpowers/specs/2026-10-11-etape-spec-back-design.md)). Start from [`templates/fiche-back.yaml`](../templates/fiche-back.yaml) (it passes the check as is); a worked example, a real lot of ol-companion, sits next to the design. The sheet has `sujet` instead of `ecran` (no `etats`, `champs`, mockup), and the same `regles`. The back-end invariants, one `✗ …` line each:

- `sujet` has `id` (kebab-case, the folder name `docs/specs/<id>/`), `titre`, `lot`, and a `perimetre` with `modules`, `endpoints` and `jobs` (lists of texts, at least one entry in the three) and an optional `hors_perimetre`;
- `cas[]` are numbered `C1`, `C2`… with no gap, each with `titre`, `acteur`, `declencheur`, `preconditions`, `nominal` (a non-empty list of steps), `resultat`, and `alternatives` — a list of `{ si, alors, regles }`, each citing at least one existing rule — or `alternatives: []` with its reason in `sans_alternative`; every case is cited by at least one rule;
- a back-end rule has `cas` (at least one existing case id) instead of `etat`, plus the screen rule's `enonce`, `statut` (`sourcee` + `source`, or `hypothese` + `si_faux`) and tests named `Rn — …`; `message`, `champs` and `masque` only make sense on a rule attached to a state;
- `contrats[]` are numbered `A1`… with no gap, each with an `appel` (`VERB /path`, `job <name>` or `commande <name>`), `entree`, `sortie`, `erreurs` — a list of `{ code, message }` where `code` is `HTTP <n>` or `log debug|log|warn|warning|error|info|critical|fatal|verbose` and `message` the exact text — or `erreurs: []` with its reason in `sans_erreur`, and the `regles` it carries exist;
- `donnees[]` are numbered `D1`…, each with `objet`, `note`, a boolean `existant` and a `modification` (`aucune`, `ajout` or `changement`); an existing object that is modified carries the `decision` of the lead (the answer to the targeted question). The list may be empty (`[]`: the lot touches no data).

**Mixed sheet** (a lot with `screen:` and a back-end part): `sujet` **and** `ecran` side by side, with the same `id` (the folder name) and the same `lot`. A rule is attached to a state (`etat`, a screen rule) or to cases (`cas`), at least one of the two. The `A` ids are shared: the actions of the screen and the `contrats` are numbered `A1…An` with no gap over the whole, and an action that calls an API already listed in `contrats` points to it with `contrat: Ax` instead of repeating its `appel`. An action that has its own `appel` equal to the `appel` of a contract is reported (it must point to the contract). A sheet without `ecran` refuses `actions`, `etats` and `champs` (they only make sense with a screen part), and a rule with `etat` there gets that single report. A sheet that only has `ecran` stays valid as it is (no migration); `sujet` is required as soon as the lot is back-end or mixed.

`cadence spec check` prints the same summary line for each kind (`N cas, N règles (N hypothèses), N contrats, N données` for a back-end sheet) and keeps its exit codes: 0 valid, 1 violations, 2 usage.

`cadence spec reseal <lot> <test>… --reason texte` is the lead's way to correct one or several sealed acceptance tests (all or nothing, one commit whose subject is short and fixed, `test(<lot>): acceptation rescellée`, paths and reason in the body, L546, issue #23) of the lot in progress that contradicts its sheet (unchanged, or amended by commits of the lot, L217; of a delivered lot, also by commits of a lot finished or dropped, L229 and L713, each such commit recorded in `resceaux` under `amendements`, while a commit of another lot in progress still refuses with an error that names that lot and the way out) (of a delivered lot: add `--porteur <lot in progress>`); refused from a session (`CADENCE_ORCHESTRATED`) and while a local task of the lead holds the repository (the refusals tied to a wave, L238, L239, left with the waves in 3.0.0), see [acceptation](acceptation.md#green-sealed-closed).

`cadence spec green <lot>` (L366, GitHub issue #18) is the lead's way to put back to green a lot driven and closed by hand (`raf done`) whose `acceptation-<lot>.json` stayed at `vert: false`: closed like that, its tests stay out of the ordinary run and the CI, and `spec reseal` does not cover it (it takes a lot `doing`, or a delivered lot at `vert: true` with `--porteur`). The program runs the lot's acceptance command (`porte.accept`, [acceptation](acceptation.md)) and, green, sets `vert: true`, reseals the listed tests refined since the red commit (one `resceaux` entry each) and commits the file alone, citing the lot (`chore(<lot>): acceptation verte, vert: true posé par cadence spec green`, or the project's `plan.commit` template when it has one; the subject stays short and fixed, the tests resealed are listed in the commit body, one `- <path>` line each, so a `header-max-length` hook accepts it); red, the tail of the output goes to stderr, exit 1, nothing changed; already green and sealed, nothing to do; already `vert: true` but with a listed test lacking its fingerprint (closed before the seal, L526, issue #20), the command is replayed too and, green, only the missing fingerprints are sealed in a commit citing the lot (`chore(<lot>): empreintes de l'acceptation posées par cadence spec green`), red nothing changes. Refused for a `todo` lot, from a session (`CADENCE_ORCHESTRATED`) and while a local task of the lead holds the repository (the same refusals as `spec reseal`, worded for `spec green`); a listed test changed but not committed is refused before anything runs. `raf done` refuses such a lot without `--force`, see [acceptation](acceptation.md#green-sealed-closed).

The worst-case data set that the screen steps capture next to the demo data (`qa.worstData` of `cadence.yaml`) is described by the template [`templates/jeu-pires-cas.md`](../templates/jeu-pires-cas.md).

`cadence spec qa <fiche.yaml>` derives from a valid sheet the section of `docs/qa/expectations.md` for its screen and prints it on the standard output
(it never writes the file: you paste the section, and the lead commits it like the rest of the plan files). A sheet with violations prints them on the
error output, nothing on the standard one, and exits 1. The derivation is built so that the planned empty and error states (`vide`/`erreur`, or `empty`/`error` with `language: en`) are never reported as defects:

- `## <route>` is the screen's route;
- `shows:` — one line per mandatory field (its `libelle`), **except** the fields that belong to a state (listed in `champs` of a rule of state `vide` or `erreur`, like the empty-state message);
  the line of a field listed in the `masque` of a `sourcee` rule of state `vide` ends with `— unless <the rule's statement>`; the other fields (a static title) never get one;
- `never:` — the messages of the rules of state `erreur`, on one line; the message of a rule of state `vide` is a planned display and never goes there;
- `api:` — the load actions only (`declencheur: null`) in `GET` (the QA pass never sends a POST); the line ends with `may be empty when <the rule's statement>` when a `sourcee` rule of state `vide` carries the action.
  Actions triggered by a field stay with the acceptance tests.

`spec qa` only derives the **screen** part: a back-end sheet, which has no `ecran`, is refused (exit 2, « la fiche n'a pas de partie écran »); on a mixed sheet it reads the actions' calls through their `contrat`.



## Ready spec: `cadence spec pret` (L1327)

The ready sheet also bounds the review of the code (L1133): a defect on a case it does not write becomes a lot under this one, and does not
make the lot non-compliant ([echanges-ia](echanges-ia.md)).

A screen spec is ready when another session can code it without asking a question. `cadence spec pret <fiche.yaml>` says so, in this order, and stops at the first step that fails:

1. `cadence spec check`, the invariants above; the mockup (`ecran.maquette`) must exist.
2. **The project's reviewers** read the mockup and the sheet, at the same time: those of `spec.relecteurs` in `cadence.yaml` ([config](config.md#spec-reviewers-and-refused-wordings-spec)). Without the key, `ux-reviewer` alone, and the output says « aucun relecteur métier déclaré ». A blocking or major finding stops here: fix the sheet or the mockup, then replay; minor ones are printed and do not stop. A replay after a failed blind reading keeps their result, unless the reviewers to call have changed since: the reviews are then done again. A declared agent or skill that is not found is an error before any session. A header that strict YAML refuses (an unquoted description holding « : », which Claude Code loads) is read key by key.
3. **The blind reading**: a new session, in an empty folder that holds only the mockup and the sheet (no `CLAUDE.md`, no code, no plugin), returns the questions it would ask before coding, each with the field or the rule it is about. No question: ready. Otherwise answer each one **in the sheet** and replay: there is **one** second reading. Questions still left go to the human; write the decision in the sheet, then `cadence spec pret <fiche.yaml> --tranche "<the decision>"`. An unreadable output is a failure, never « zero questions ».

The result is `fiche.pret.json`, next to the sheet (`docs/specs/<screen>/`), with the fingerprint of the sheet, the mockup, its captures and the files the mockup loads (`src`, `srcset`, `poster`, linked images and styles, `url()`, imports). **Any change to one of them cancels « ready »**. The last line prints the `git add … && git commit …` to play from the current folder, for the files of the spec only (`git add -f` when `.gitignore` leaves one out): a run starts from the commit. Replayed with nothing changed, the command launches no session. Exit codes: 0 ready, 1 not ready, 2 usage or configuration. It is the lead's command, refused inside a run's session. Expect 2 to 3 short sessions per screen.

**`cadence run` asks for it.** A run on a lot that is `visible`, or has a `screen:` in the plan, stops before writing anything when the lot has no ready and committed spec; it prints what is missing and the command to play. The sheets of a lot are those of `porte.spec.dir` (default `docs/specs`) whose `ecran.lot` or `sujet.lot` names it; all of them must be ready, and `screen: page` needs one with an `ecran` part. A subtask uses its own sheet, else its lot's; `visible: false` on the subtask takes it out. Two exceptions: a lot already begun (a run that committed something else than the spec, or a review in the plan; on a machine with no run of the lot, the `--sans-spec` reason already noted in the plan), so that corrections go through, and `--sans-spec "<reason>"`, whose reason is noted on the lot in the plan. Write the sheet and the mockup by hand or in a `cadence run` without `--lot`, which is not asked for a spec. The brief of the run then names the sheet and the mockup as the reference to read.

**The human comes after the reviewers.** The mockup of a `screen: page` lot is still validated by the human in the run (L875, below), but it is the mockup of the repository, already reviewed, that is submitted; their corrections are carried into the sheet and the mockup with the code.

**Measure:** share of visible lots compliant at the first review, and passes per visible lot (target: 2 at most), 10 lots before against 10 after. Without a gain, the step is withdrawn.

## Negative criteria (L759)

A sheet and its acceptance tests say what the lot must do *and* what must not happen: a defect that escapes review is often a side effect nobody asked to rule out (an incident raised for a tolerated commit, a baseline silently tightened). So:

- `cadence spec check` refuses (exit 1) a **new** sheet without a rule `negatif: true` — not yet committed, outside any git repository, or first committed on 2026-12-07 (the day the rule came in, `SEUIL_CRITERE_NEGATIF` in `src/spec-montee.ts`) or later.
- **Upgrade path.** A sheet whose first commit is older than 2026-12-07 (author date, which a rebase keeps; renames followed) and committed without one is not refused: exit 0, its summary, and a line `⚠ regles : aucun critère négatif … (fiche commitée avant le 2026-12-07, d'avant le critère négatif …)` that says which rule to mark. Once the committed sheet carries one, removing it is refused again. In a shallow clone whose history stops at the sheet (CI at depth 1), its date cannot be read: it is warned, not refused, and the full check is the local one. `cadence spec qa` only reports the missing criterion on its error output; the section it prints does not depend on it.
- `cadence spec green` refuses to turn green a red acceptance (`acceptation-<lot>.json` at `vert: false`) whose listed files hold no planned test (`Rn — …`) of a negative rule among the rules the lot owes (its `regles` key, else on a shared sheet the rules its commits touch, else the whole sheet): exit 2, « aucun critère négatif parmi les règles que le lot doit » or « aucun test d'un critère négatif dans les fichiers listés », the file stays at `vert: false`. On a sheet with no `negatif: true` rule at all, it warns on the error output and goes on when the sheet predates the rule (same date as above), and refuses (exit 2, « fiche neuve ») when it is new. A lot already at `vert: true` that only lacks its fingerprints (L526) is not judged again.

The sheets of this repository, the examples and the four templates carry one. **Measure:** `node scripts/critere-negatif.mjs`, the share of `spec` lots whose escaped defect a negative criterion would have caught — 2 of 6 before L759 ([measure](mesures/critere-negatif-l759.md)).

## Spec step (design, first steps delivered)

For a visible lot that adds a page (`screen: page`), or a lot with a behaviour to pin down (`spec: true`), a step comes
before the code: a static HTML mockup in the project's own style (1440 and 390 px; empty, loading and
error states) and a machine-readable screen sheet (fields, numbered rules `R1…` each marked *sourced*
or *hypothesis*, actions → API calls). The `ux-reviewer` agent reads the mockup before any code (mockup mode); the
acceptance tests are written from the sheet, red, by a session other than the implementer's ([acceptation](acceptation.md)); the
implementation gets the sheet, the code review checks rule → test → green, the hypotheses go into the
lot's news entry, and a human is asked only about a choice that is costly to undo. Until 3.0.0 the waves of
`cadence orchestrate` chained these steps (spec, mockup review, accept, implement, conformity) in sessions of their own,
with the `spec-writer` and `acceptance-writer` agents; since their removal (L850-L856) the lead asks for each step in a
`cadence run` of its own and has it reviewed (`docs/lead.md`). The design is in
`docs/etudes/superpowers/specs/2026-10-10-etape-spec-design.md` (with an example sheet). Delivered: the sheet templates
`templates/fiche.yaml` (screen) and `templates/fiche-back.yaml` (a lot without a screen: `sujet`, `cas`, `regles`, `contrats`,
`donnees`), `cadence spec check` (the sheet's invariants), `cadence spec pret` (reviewers, then blind reading), `cadence spec qa` (the screen's `docs/qa/expectations.md` section,
derived from the sheet), and `cadence spec reseal|green` for the acceptance tests; see [spec](#spec) below.

**Mockup validated by the human first, in `cadence run` (L875).** A `cadence run` on a lot with `screen: page`
starts with the mockup alone, the one of the [ready spec](#ready-spec-cadence-spec-pret-l1327) when the lot has it (static HTML, 1440 and 390 px captures, outside the repository) and stops on a question; the
human validates or corrects it, and the same session then codes from the validated mockup and the raw request, without
sealed acceptance tests. The run plays no gate and integrates nothing before the mockup is submitted;
`--sans-maquette` removes the step (the control arm of its bench measure; the step is withdrawn without a gain). See
[cadence run](v2/2026-11-09-cadence-run.md).
