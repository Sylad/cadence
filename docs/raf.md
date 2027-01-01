[← cadence](../README.md)

# raf

- The plan is a YAML file in the repo, edited by the CLI: `.cadence/raf.yaml` by default (versioned by git, never published with `docs/`),
  with its notes in `.cadence/notes/`. Your comments and hand edits are preserved. A project that still has `docs/plan/raf.yaml` is refused since 3.1.0
  until `raf migrate` moves it: see [Where the plan is](#where-the-plan-is).
- One help text lists every command of both tools (L597): `raf --help`, `cadence --help`, `cadence help` and `cadence` alone print it. It lives in `src/cli.ts`; `bin/cadence.js` only calls it, and a test checks that each command and sub-command of the dispatch is in it.
- A commit belongs to a lot when its message cites the id: `feat(L3): …`,
  `fix: L3/t1 …`. The link is **computed from `git log`**, never stored, so
  committing never dirties the plan. The id is read as a whole word: `XL3`,
  `L3x` and `L3.4` do not cite `L3`, while `L3.` at the end of a sentence does.
  When the subject has a scope that cites lots (`feat(L3): …`,
  `chore(L31,L32): …`), **the scope alone decides**: a passing mention
  (`page équipe (L27)`), a range (`L28–L31`, `L45 à L48`) or the body does not
  count. Without a scope citing a lot, the **subject** decides, never the body (L806, rule of L909): the prefix
  before the colon when it cites ids (`L113: …`), none for a `registre:` commit
  (`registre: D-6 — UXW-41 vérifié, reste UXW-45`), for a `plan:` commit only the ids that open its description
  (`plan: L3 clos` is L3's, `plan: L743 et L758 …` both, `plan: crée L2 (L1 cité)` no lot's), otherwise every id of the subject.
  `raf commits`, `raf check`, the review gate, the push guard and `cadence deliver` read it the same way.
- `raf check` audits drift between the plan and the history.
- Plan upkeep needs no lot. A commit is plan upkeep when **every file it
  touches is a plan file**: the plan itself, its Gantt page (only at its default place, `gantt.html` next to the plan — written elsewhere with `raf gantt -o`, declare it under `plan.files`), with the default plan `.cadence/raf.yaml`, also the legacy `docs/plan/raf.yaml` and `docs/plan/gantt.html` (so that the old commits of the plan stay plan upkeep after the `git mv`), the `plan:` key of the config file in use (`cadence.yaml`, or
  the `--config` file; a change to `deliver:`/`session:` is work), or a file the
  project lists under `plan.files` in `cadence.yaml` (a page it generates from
  the plan, a journal), or the QA expectations file (`docs/qa/expectations.md`,
  or the file named by `qa.expectations`; the lead commits the `qa-reviewer`'s draft of it), or a document of the request register
  (`.cadence/demandes/D-<n>.json`, L806). Such a commit is never a "commit without a lot", and it
  does not count as work on the lots it cites: it is absent from `raf commits`,
  does not start a `todo` lot, does not make a code review stale, is not in the commit
  count that `raf now`, `cadence lead tour` and `cadence session start` show for a lot in
  progress (the same count as `raf commits` and `raf show`: after `plan: L1 démarré` alone,
  `raf now` prints no commit and the tour `L1 (0 commit)`, L379; the commit column and the tooltip of `raf gantt` read the same count, L381), and
  `cadence deliver` does not announce the lots it cites as delivered. The files
  decide, never the subject: a `chore(plan): …` commit that touches a source
  file is a commit like any other. `raf check`, `raf now` and `cadence session start` read the files of all the commits in one `git log` call, not one `git diff-tree` per commit (L394: 16.5 s down to 3.4 s for `raf check` on 2,764 commits, `docs/mesures/fichiers-des-commits-2026-10-28.md`).
- `raf gantt` writes a single self-contained HTML page (no server, no CDN).

```sh
npm install -g @sylad/cadence    # or: npx -p @sylad/cadence raf …

raf init                          # .cadence/raf.yaml + .cadence/notes/.gitkeep + post-commit hook + .playwright-mcp/ in .gitignore
raf add "Monthly dedup on merge" --estimate 2
raf add "Typo in footer" --quickwin
raf add "Loan cache" --after L1
raf add "write the migration" --parent L1     # → L1/t1
raf start L1
git commit -m "feat(L1): dedup by calendar month"
raf now                           # in progress, next up (quickwins first), recently done
raf done L1/t1 && raf done L1
raf check                         # exit 1 on drift
raf gantt                         # .cadence/gantt.html (next to the plan)
```

## Commands

| Command | Effect |
|---|---|
| `raf --version` · `raf -v` | print the version of the package, as `cadence --version` does (L376); only as the first argument, `raf show --version` stays an unknown option |
| `raf init [--project name] [--prefix L] [--no-hook]` | create the plan, install the hook, add `.playwright-mcp/` to `.gitignore` |
| `raf add "title" [--estimate d] [--quickwin] [--visible [--screen page\|component\|journey]] [--spec] [--maquette] [--local] [--public "title"] [--after L2,L4] [--uses banc,passerelle] [--set field=value]… [--note "text"] [--parent L3] [--id AB-1.2 [--under AB-1]]` | add a lot or a sub-task, print its id (`--note`: its first dated note, written with it; `--note=…` for a text that starts with `-`; refused empty, and on any other command: `raf note` there (L1133); `--set`: the value of an [extension field](#extension-fields-planextras-l464) declared by `plan.extras`, refused on a sub-task; `--public`: the lot's title in the public's words, written as `public:` right after `title:`; with `--visible` it is required as soon as one visible lot of the plan, archived ones included and dropped ones excepted, has a public title: without it the command is refused (exit code 2), nothing is written, and the message gives the command to paste, with everything you typed (L1390); `--screen`: the screen a visible lot creates or changes — a new `page`, a new `component` or a modified `journey` — written as `screen:` right after `visible:`, shown by `raf show`; it requires `--visible`, and `raf check` reports a `screen:` without `visible:` or with another value as an error. Until 3.0.0 only `page` triggered the full spec step of the waves (L209), `component` or `journey` the light mockup (L459), no `screen:` a fix (L633); the value is never inferred from the title; `--spec`: the lot changes a behaviour (something a user, an API client or another service can observe), written as `spec: true` right after `screen:`, `visible:`, `quickwin:` or `estimate:` (whichever comes last), shown by `raf show`, refused on a sub-task. Also set by the lead at planning time, never inferred from the title); `--local`: the lead edits this repository by hand for this lot, written as `local: true` right after `spec:` (or the last key before it), refused on a sub-task ([a lot of the lead](#a-lot-of-the-lead-local-l519)); `--uses`: the shared resources the lot occupies, written as `uses: [banc, passerelle]` after `after:` and before `created:` ([shared resources](#shared-resources-uses-and-resources), L251), refused on a sub-task) |
| `raf add "title" --id <id> [--under <lot>]` · `raf estimate <id> <days>` | free identifiers and flat sub-lots in a writable plan (L465, `plan.idPattern`, below). `--id` gives the lot an identifier of the project's own (`AB-1.2`) instead of the generated `L<n>`; `--under` makes it a sub-lot (`parent: <lot>` written after `title:`; the parent must exist, archived included: `lot parent inconnu : <id>`). Both are refused with `--parent` (which adds a sub-task) and `--id` without `plan.idPattern`. `raf estimate` replaces `estimate:` of a lot of any status, archived included (days > 0 written in decimal, else `estimation invalide : <value typed>`: `0x10`, `1e1`, `abc`, `.5` are refused, and the message quotes what was typed (L535); a sub-task is refused) |
| `raf add "title" --every <days>` | recurring lot: `every` (days) and `last` (last time done) fields; `raf now` and `session start` list it under « Récurrent » with « dû depuis N j » / « prochain dans N j ». Once due it is drawn, started and reviewed like any other lot; `raf done <id>` ends the pass and puts the lot back to `todo` for the next one, and only `raf drop <id> --reason "text"` stops the recurrence: see [Recurring lots](#recurring-lots-every-l1290) (spec: `docs/etudes/superpowers/specs/2026-10-04-L11-tache-recurrente.md`) |
| `raf screen <id> page\|component\|journey\|none` | set, replace or remove `screen:` on an existing lot, to adopt the [spec step](spec.md) on a plan already written (only `page` adopts the [spec step](spec.md) in full; `component` and `journey` get the [light mockup](spec.md#spec-step-design-first-steps-delivered) when the lot is visible and above 0.1 day); refused on a lot without `visible:` (like `raf add --screen`) and on a sub-task; `none` removes the key and leaves `visible:` alone |
| `raf visible <id> on\|off` | set or remove `visible:` on an existing lot (a user-facing change: a news entry is expected, and the lead has its UX reviewed), written right after `quickwin:`, `estimate:` or `status:` (whichever comes last); `on` on a visible lot changes nothing, `off` on a lot without the key neither; `on` is refused for a lot without a public title when another visible lot has one, and the message gives the `raf public` then `raf visible` to paste (a dropped lot, or a done lot cited by a News entry, is spared, as in `raf check`, L1390); refused on a sub-task, and `off` is refused while the lot has a `screen:` (`raf screen <id> none` first: a screen is a visible change). It is the fix `raf check` points to for an open « Revue UX — » lot without `visible:` (L273) |
| `raf spec <id> on\|off` | set or remove `spec:` on an existing lot (a lot that changes a behaviour, whose back-end sheet is written and reviewed before the code, see [spec](spec.md)); refused on a sub-task; `off` is refused on a lot that has `screen: page` (the page implies the spec: remove `screen:` first) and `on` there only says so and changes nothing; on `component` and `journey` both work and set or remove the back-end `spec:` (with `spec: true` the lot plays the back-end spec chain, without it a visible lot with `screen: component` or `journey` above 0.1 day plays the [light mockup](spec.md#spec-step-design-first-steps-delivered), L459). `raf spec` only takes `on`/`off`: `cadence spec check\|qa <fiche.yaml>` keeps its own subcommands. `spec: revue` (L650, written by hand) is `spec: true` for a lot whose subject is the review itself (its template or its rule): `raf show` prints `spec : revue`, `raf spec <id> on` keeps it; until 3.0.0 `cadence orchestrate` bounded its correction passes to 2 and handed the lot back to the lead before the 3rd. `raf check` reports a `spec:` that is neither `true`, `false` nor `revue` (`spec : true ou false attendu, ou revue`) |
| `raf maquette <id> on\|off` · `raf add "title" --maquette` | set or remove `maquette:` on an existing lot, or declare it at creation (L1251): a **mockup lot**, the only kind `raf done` judges element by element — refused while an element of the inventory it names has no build lot nor written exclusion, see [ref](ref.md#closing-a-mockup-lot-one-build-lot-per-element-l1251). `screen: page` and `spec: true` alone do not make a mockup lot. Refused on a sub-task; `raf show` prints `maquette : true`, `raf list` marks the lot `[maquette]`; `on` warns (exit 0) when the lot was the only build lot of an element of an already closed mockup lot |
| `raf config <id> [--off]` | declare a [config lot](qualite.md) (L827): write `config: true` on an existing lot, right after `title:` (or `public:`), then read the plan back with the gate's own reader (`scripts/lot-de-config.mjs`) and print `L5 : config: true écrit et relu dans .cadence/raf.yaml`; `--off` removes the key the same way. Exit 2, saying what the gate sees, when the read-back disagrees (a plan whose `- ` sit in the column of `lots:`: the gate reads `config: true` only indented by 4 under `  - id:`). A lot already declared, or `--off` on a lot without the key, changes nothing. Refused with nothing written: an unknown lot, a sub-task, a `done` or `dropped` lot (`raf todo` to reopen it), a read-only plan (kept by another tool), a native plan outside `.cadence/raf.yaml` and `docs/plan/raf.yaml` (the gate would not read it). Deferred like the other writes while a run holds the plan. Use it rather than editing the plan by hand |
| `raf plan <lot> J1..J2` · `raf plan <lot> --clear` · `raf plan --propose [--per-day n] [--from J] [--apply]` · `raf add --planned J1..J2` | the planned window of a lot, and its proposal for the lots that have none (L466, `plan.requirePlanned`, [below](#planned-window-planned-raf-plan-l466)) |
| `raf uses <lot> [<resource>…]` | replace the `uses:` list of a lot of any status (`done` and `dropped` included) by the names given (duplicates removed, order kept); with no name, remove the key. Prints nothing. A name is a word of lowercase letters, digits, `-` and `_` (else `ressource invalide : <name> (lettres minuscules, chiffres, - et _)`, plan unchanged); a sub-task is refused (`uses se pose sur un lot, pas sur une sous-tâche : L1/t1`); an unknown lot is `lot inconnu : <id>`. A name not yet declared is accepted: `raf check` refuses it (L251) |
| `raf move <id> --before\|--after <id>` | reorder a lot in the plan file (L400): `<id>` is placed right before or right after the other lot, the others keep their order, and the lot travels with all its keys, its sub-tasks and its comments. Only among siblings: a lot among lots, a sub-task (`L1/t1`) among the sub-tasks of its own lot (`move : L2 et L1/t1 n'ont pas le même parent …`, plan unchanged). Exactly one of `--before` / `--after`, one id (else `usage : raf move <id> --before <id> \| raf move <id> --after <id>`); a lot placed where it already is, or an unknown id (`lot inconnu : <id>`), changes nothing. **Refused** on a read-only plan, plan kept by another tool (`plan en lecture seule : … — le modifier avec l'outil du projet`: reorder it with the project's own tool), on an archived lot (`move : L1 est archivé …`: the archive is presented in its former order and the order of the plan file never moves, see `raf archive`); until 3.0.0 it was also refused while a wave held the repository. The order is the order of the file, so it is the order `raf list`, `raf now`, the Gantt page and `cadence suivant` follow; the command only writes the plan, it does not commit it (`plan.commit` prints the command, as for every plan write) |
| `raf add`, `raf note`, `raf done` and the waves (L425, L475, L521) | the warnings and the « done différé » refusal that protected a wave working in the main tree left with the waves (L853, 3.0.0), and so did `raf done --now` (L856, now an unknown option). Under a `cadence run`, a write of the plan follows the held-branch rule below |
| `raf public <id> "title"` · `raf public <id> --clear` | set, replace or remove the public title of a lot |
| `raf apres <id> <lot\|YYYY-MM-DD>` · `raf apres <id> --clear` | set, replace or remove the `apres:` event of a lot (L1018): the lot is not drawable before the event, then it goes to the head of the drawable lots ([drawing order](#drawing-order-validated-lots-and-apres-l1018)). Written right after `after:` (or `estimate:`). Refused: a lot that is not in the plan, a day that does not exist, the lot itself, a sub-task |
| `raf start <id>` · `raf done <id> [--force]` · `raf drop <id> --reason "text"` | dated transitions (`done` refuses open sub-tasks unless `--force`, with the code-review gate active (`raf review enable`) a lot whose commits its review does not cover, **and a lot whose recorded review verdict starts with `non conforme` / `not compliant` even when it covers every commit** (L476, L660: only the start of the verdict is read, opening punctuation or quotes allowed, so a compliant verdict that quotes the phrase further on passes; `non conforme : 1 bloquant` at the last commit no longer closes; `conforme après 1 correction` is compliant; redo the review with `raf review <id> "verdict"` after the fix, or `--force`), and a lot whose `acceptation-<lot>.json` is still `vert: false`, L366: closed like that it would lock every later wave of the repository, see `cadence spec green`; with `--force` it only warns on stderr, **and a lot a wave handed back whose work commits are not on the main branch** (L647: the wave's branch `cadence/<wave>/…` still holds a commit, compared by patch so a cherry-pick counts; a merged or deleted branch, or a lot that is not handed back, passes; refused with exit 2 naming the branch and `--integrate`, `--force` only warns; 06-11: L646 closed right after its integration was refused, the green gate did not carry its code; `--integrate` itself already exits non-zero, 2 when refused and 1 when the lot ends handed back), **and a lot whose work commits touch a file that a plugin eval case covers (`evals` key of `cadence.yaml`) without a green verdict of that case for the current content of its files** (L755: run `cadence eval <lot>` first, see [Replaying the cases of a lot](releasing.md#replaying-the-cases-of-a-lot-before-raf-done); `--force` only warns), **and a lot that cites the bench (« vérifié sur le banc », « à vérifier au banc »… in its title, goal, cases or notes; a phrase quoted between « » or "" does not count) whose last bench proof does not name its last work commit** (L1136: the proof is the lot's latest note `banc <sha> : <what the bench showed>`, 7 to 40 hex digits resolving to one commit; a commit after the bench makes it stale, a later proof on an older sha overrides an earlier good one, and a cherry-picked or rebased copy is another commit: the bench is replayed on the integrated code; the refusal prints the `raf note` to run at the right sha; refused inside a run session, in `raf note` and in `raf add --note` (L1133), the lead plays the bench; `--force` only warns; see [moteur](moteur.md#lot-that-cites-the-bench-banc-dû-l1136)) Like every `raf` command it only writes the plan file and **never commits** it: when the plan or a file `plan.onWrite` produces is left with changes, `done`, `ux <lot>` and `review <lot>` print the `git add` / `git commit` command that takes them, the subject from the `plan.commit` template, L371); `done` of a lot declared `maquette: true` is refused while an element of the inventory it names has no build lot nor written exclusion, or while it names no inventory (`--force` only warns), and `drop` of a build lot warns (exit 0) when it leaves an element of an already closed mockup lot with none (L1251, see [ref](ref.md#closing-a-mockup-lot-one-build-lot-per-element-l1251)) |
| `cadence eval <lot> [--dry-run]` | L755: replay, plugin arm only, the plugin eval cases that the `evals` key of `cadence.yaml` ties to the files of the lot's work commits and that have no green verdict for the current content of their files (L1206: a case already green is not replayed), and record each verdict at the sha of `HEAD` (billed); exit 0 all green or nothing to replay, 1 a case red, 3 no case red but one not judged (login, usage limit, time-out — L1287); a model-graded case that is red is replayed on the lot's starting point and refuses only when the lot does worse (L1309); refused when a covered file is not committed. See [Replaying the cases of a lot](releasing.md#replaying-the-cases-of-a-lot-before-raf-done) |
| `cadence spec green <lot>` | L366: run the dedicated acceptance command (`porte.accept`, [acceptation](acceptation.md)) on a lot driven or closed by hand; green, set `vert: true` in its `acceptation-<lot>.json` and commit that file alone (subject `chore(<lot>): acceptation verte, vert: true posé par cadence spec green` or the `plan.commit` template; the resealed tests are listed in the commit body, never in the subject), resealing the fingerprints of the listed tests refined since the red commit (journal `resceaux`) so the lock goes quiet; a listed test changed but not committed is refused. Red: exit 1, nothing changed. A lot already `vert: true` whose tests lack fingerprints (L526) is replayed and, green, sealed (subject `chore(<lot>): empreintes de l'acceptation posées par cadence spec green`). Refused for a `todo` lot, from a session and while a local task of the lead holds the repository; see [acceptation](acceptation.md#green-sealed-closed) |
| `raf status [<id> <state> ["message"] \| <id> --back ["message"]]` | the project's **detailed states** (L463, `plan.states`, [below](#detailed-states-planstates-l463)): sets the `state:` of a lot under the guard of `plan.transitions` and notes the message (`état bloque : attend la passerelle`); the base status is derived from the state — a `todo` lot moved to a `doing` state starts (`started:` set), `doing` → `todo` is done here too (so a blocked state of base `todo`, or the return `--back` to a `todo` state, works; `started:` is removed) under the gate of `raf todo`: refused as soon as work commits cite the lot (`L1 a 1 commit(s) qui le citent : le remettre en attente perdrait leur lien — un état doing (raf status L1 <état>), ou raf drop L1 --reason "pourquoi"`), so a lot with work never goes back to `todo`, where `raf check` would refuse it and a wave could take it again; any other change of base status goes through its own command and gates (`raf done`, `drop`, `todo`; refused with the command to use). Entering the `plan.blockedState` remembers the state before in `state_before:`, `--back` returns to it; with no argument it lists the states with their base status, their number of lots and their transitions. Refused without `plan.states`, on a sub-task, on an unknown state, on the state the lot already has |
| `raf todo <id> [--reason text]` | put a started lot back to `todo` (`doing` → `todo`, `started:` removed, dated note « remis en attente : reason »): refused when work commits cite the lot (plan-only and version commits do not count, as `raf commits`), or on a sub-task; sub-tasks and other keys are left as they are. **Reopening** (L396): on a `done` or `dropped` lot, `raf todo` is THE command — never the YAML — that reopens it (`→ todo`, `finished:` removed, `started:` kept so its commits stay its own, dated note « rouvert (était done) : reason »); `raf start`/`raf done`/`raf drop` on a closed lot say so (`L3 est done ; le rouvrir si c'est voulu : raf todo L3`). An archived lot reopened this way comes back into the plan file at that write. A lot the [lot engine](moteur.md#bilan-and-oublier) launched, or refused twice, stays out of its queue: the command then prints `cadence moteur oublier <projet:lot>` to type (L1303) |
| `raf migrate [--dry-run] [--strict]` | move `docs/plan/raf.yaml` to `.cadence/raf.yaml` and rewrite the readers of the old path in the repository, see [Moving the plan: `raf migrate`](#moving-the-plan-raf-migrate) |
| `raf note <id> "text"` | dated note — keep decisions next to the work |
| `raf demande [new "text" [--lot L12]… [--precision "text"]… \| <D-n> [precision "text" \| etat ouverte\|livrée\|vérifiée\|abandonnée ["proof or reason"] \| lot <id>]]` | the register of requests, `.cadence/demandes/D-<n>.json` (L722, [below](#a-branch-held-by-a-program-the-pending-plan-l695)) |
| `--verbose` on `raf done`, `ux`, `review`, `note`, `move`, `public` · `raf hook post-commit --verbose` (L453) | those commands print no title of the lot they touch (nothing in the lead's context but `L12 → done` and the `plan non commité` command, which is unchanged); `--verbose` adds one line `L12  doing  <full title>` (nothing for a sub-task). The post-commit hook warning `raf: L12 (doing) <title>` cuts the title at 60 characters (59 and `…` beyond; a title of 60 stays whole), `--verbose` on the hook gives it whole. `raf show`, `raf list`, `raf now` and the session tables are not concerned |
| `raf title <id> "new title"` | replace the title of a lot of any status (`done` included) and add a dated note « titre remplacé : « old title » »; `raf now`, `raf show`, `raf list`, `session start` and the proposals read the new one. Refused on an empty or identical title, an unknown lot or a sub-task. Warns (exit 0) when the new title no longer quotes an element of an already closed mockup lot that is left with no build lot nor exclusion (L1251, see [ref](ref.md#closing-a-mockup-lot-one-build-lot-per-element-l1251)) |
| `raf archive [--before date] [--dry-run]` | move the `done` and `dropped` lots (those finished strictly before `--before`, when given; a lot with no `finished:` date stays then) out of the FILE `.cadence/raf.yaml` into `.cadence/archive/<year>.yaml`, the year of their end (L396). **The archive is a storage detail, invisible to every reader**: the loaded plan presents all the lots, active and archived, **in the order they had before the archiving** — each archived lot takes its place by number among the lots of the plan file (just before the first active lot with a greater number), the order of the plan file itself never moves; under `plan.idPattern` (free ids such as `AB-1`, `X3.4`: the final number says nothing of the order) every archived lot, whatever its id (`L7` included), is archived with a `place:` key, the id of the lot that preceded it in the plan as presented, archived lots included (empty: it was first), so lots archived in different runs keep the plan's order, and comes back right after that lot (`place:` is removed when the lot is reopened, and the archived lots whose `place:` named it are re-pointed to the lot that preceded it: only the reopened lot moves, to the end of the plan). `place` is thus a key cadence writes on a lot: `plan.extras.place` is refused — so `raf show`, `raf list`, `raf commits`, `raf check`, `raf now`, `raf gantt`, `cadence news`, `cadence perf`, `session start`, `lead tour`, `cadence ref coverage`, `cadence deliver`, and the post-commit hook print exactly what they printed before the archiving — nothing has to « also look in the archive », a lot id is never reused, and a commit or a News entry citing an archived lot is not « inconnu ». What changes is the file: the plan the sessions open stays short (the cadence plan weighed 559 KB, ≈ 150 k tokens) and the briefs of the implementation, the sheets, the code review and the pre-check tell the sessions never to open `.cadence/archive/`. **Writing**: every lot goes back to the file it came from — `raf note`, `raf review`, `raf ux`, `raf title`… on an archived lot rewrite its year file, the plan file is untouched; a lot reopened (`raf todo <id>`, or `status: doing` set by hand in a year file) comes back to the end of the plan file at the next write, so the archive only ever holds `done` and `dropped` lots. **Lossless, whatever fails**: the year files are written before the plan file (should the plan then fail to write, a moved lot is at worst duplicated — which the next load refuses by name — never lost), and any exception during the write (`EACCES` on a read-only file, a full disk, a `plan.onWrite` command that fails) puts the plan, the year files and the declared files back as they were — a year file born of that write disappears — and the error says so (`écriture du plan refusée (EACCES, …) — plan et archive inchangés`). **Guards**: a closed lot with an open gap (what `raf check` signals — code review, UX review, docs.sync, News entry…) stays in the plan with the gap as its printed reason (`L1 reste dans le plan : écart ouvert — L1 est visible et terminé sans entrée Nouveautés …`); a lot named in `after:` by another, or counted by a `gate:`, is archived like any other — the readers see the archive, so the dependency and the count read the same. A same id found in two files (plan and archive, or two years) is a named error that stops every command (`identifiant en double : L1 est dans .cadence/archive/2025.yaml et dans .cadence/raf.yaml`) until one copy is removed by hand — never a silent choice of one copy. `--dry-run` lists without writing; `--before` takes `YYYY-MM-DD`; refused on a read-only plan (its tool keeps its own history); the legacy `docs/plan/raf.yaml` alone is refused as by every command that loads the plan (no longer read since 3.1.0: `cadence migrate` first, the refusal says so). The year files are plan files like `.cadence/raf.yaml` (the plan side of a commit, `src/plan/plan-side.ts`). Like every plan write, it is not committed: the command to commit the plan and the archive files together, at explicit paths, is printed (`plan.commit` template, action `N lot(s) archivé(s)`); replaying moves nothing twice. The archive files are kept with the plan: touching them is not working on a lot. **The published plan**: a generator run by `plan.onWrite` (below) that reads only the file `.cadence/raf.yaml` publishes a plan without the archived lots; `raf archive` says so on stderr when `plan.onWrite` is declared, the generator must also read `.cadence/archive/*.yaml` (key `lots`, same lot format as the plan) |
| `raf show <id> [--notes]` | one lot: status, dates, `goal : …` right after the title when the lot has a `goal:` (native key or `plan.fields.goal`, L272: the objective that replaces a stale title), then `cas 1 : …` per acceptance case of `cas:` (L1044), `after`, public title, then for a visible lot two stable lines — `visible : oui` (followed by `screen : …` when the lot has one) and `ux : <verdict>` or `ux : absent` (the `raf ux` verdict, L439: what the `livreur` agent reads before closing a visible lot; a lot that is not visible prints neither line), `spec`, `uses : banc, passerelle` when the lot has `uses:`, dated notes in order, then the counted commits (as `raf commits`, neighbouring repositories included); `--notes` prints the notes alone |
| `raf commits <id> [--revue]` | the commits counted for a lot (the set the code review gate uses), one `<sha> <subject>` per line, oldest first; `--revue` (L976) prints instead the review advice for the lot's commits not yet reviewed — `revue conseillée : sonnet — 42 lignes, pas d'écran (3 commits non revus)`, nothing when none waits — the same calculation as `cadence lead tour`, which the end of `cadence run` prints ([config](config.md#review-model-review)); a lot that declares `repos:` (neighbouring repositories) gets, after them, one `dépôt <path> :` section per neighbour with the commits there that cite the lot and fall within the lot's period (`started` to `finished`) and, when the lot declares a `cite:` for that neighbour, contain that string (`aucun commit du lot`, or `introuvable` for a path that is not there) |
| `raf now` | what to do next. A « Sous-tâches toutes fermées » section (L473) lists the open lots, recurring ones excepted, that have sub-tasks all `done` or `dropped`, with `raf done <id>` to close the lot (`raf done` refuses open sub-tasks but never offers to close the lot); `cadence session start` prints the same section; absent when no lot is concerned |
| `cadence session start`, section « Gains rapides » | the quick wins (L467): the lots that are ready (`todo`, every `after` closed, `gate:` met; not a recurring lot that is not due, not in progress) and carry `quickwin: true` or an estimate of at most 0.25 day, one line each (`⚡ L3  title  (0.1 j)`). A ready lot with no readable `estimate:` (absent, zero or not a number — read as 1 day elsewhere) is never a quick win by size: it is listed apart under `Non estimés` (unless flagged `quickwin: true`). The section is absent when there is nothing. `raf quickwins` (with `--by` and `--max`), which printed the same list, was removed in 3.1.0 (L1040) |
| `raf list [--status s] [--json]` | flat list; `--json` prints the lots as a JSON array (L464, [extension fields](#extension-fields-planextras-l464)) |
| `raf export [--json]` | the whole plan as one stable JSON document (L470): `{ "schema": 1, "project", "prefix", "since"?, "lots": [...] }`, the lots exactly as `raf list --json` prints them (extension fields under `extras`, archived lots included). No generation date: two exports of the same plan are identical byte for byte. `--json` is accepted and changes nothing (the output is always JSON) |
| `raf events [--since YYYY-MM-DD] [--json]` | the event stream of the plan (L470), oldest first, in a fixed order (day, type, lot, detail; the state changes of one lot on the same day keep the order of the git history). Types: `cree`, `demarre`, `termine`, `abandonne` (a `dropped` lot's `finished`), `livre` (`sha`) from the lot's dates; `note` (`text`) from each dated note; `etat` (`from`, `to`, `sha`) for each change of a lot's `state:` between two successive versions of the plan file along the first-parent history (a merge is compared to the branch it lands on; the file is followed across moves such as `raf migrate` or a changed `plan:`, a pure move is not a change), dated by the commit (`from` is `null` when the lot had no state; a lot archived then reopened starts from the state it last had in the plan file); `commit` (`sha`, `subject`), one per lot a work commit cites (the rule of `raf commits`: plan-only, acknowledged, release-only and pre-adoption commits are left out). `--json` prints `{ "schema": 1, "project", "events": [...] }`, otherwise one `day  type  lot  detail` line each. `--since` keeps the events of that day and after and starts the history at the version before the first commit of the period; a malformed day is refused (exit 2). A plan git does not track, a plan read from another tool's format (`plan:` in `cadence.yaml`) or a project without `plan.states` has no `etat` events (its history is not walked at all). Only the versions whose diff adds or removes a `state:` line are read (`git log -G`, each compared to its first parent, the blobs fetched in one `git cat-file --batch`): the other versions cannot change a state and cost nothing, so a plan of 1 900 versions and no state change answers in a few seconds (2.7 s measured, 1 min 28 s before); a version that is read and does not parse is skipped with a warning on stderr, the next change starts from the last readable version |
| `raf import --from-config [--out native.yaml] [--verify] [--rename old=new]… [--force] [--dry-run]` · `raf import --to-config [--from native.yaml] [--out file.yaml] [--rename old=new]… [--force] [--dry-run]` | move a plan kept in another format ([`plan.fields`](#a-plan-elsewhere-or-in-another-format)) into raf's own format, and back (L472, [Importing a plan from another format](#importing-a-plan-from-another-format-raf-import-l472)); the original file is never rewritten |
| `raf docs-ok <lot> --reason text` | acknowledge the `docs.sync` gap of a lot (a document behind its commits, `raf check` red) when the documentation really stays true: a `docs_ok: { date, reason }` key on the lot, **the reason is required** (refused without it, for an unknown lot or for a sub-task); `raf check` and `cadence lead tour` no longer count the lot, and `raf show` prints it (until 3.0.0 `cadence orchestrate` also no longer called the librarian for it). Commit the plan with it; on a read-only plan (kept by another tool) the key goes to `.cadence/docs-ok.yaml` instead, and that file is committed (L386) |
| `raf ignore <sha> \| "exact subject" [--reason text]` | acknowledge a commit without a lot (tooling chore, a plan commit citing an unknown id) or a commit that cites known lots without working on them (a lead's plan commit creating lots, a setting cited in parentheses): it then counts for none of them — not started, not active, not to review (`raf commits` omits it) — without rewriting history: a dated, reasoned line in the plan's `acknowledged:` section; a sha is exact, a subject covers every commit carrying it; exactly one commit argument, the reason goes through `--reason "text"` (`raf ignore 1a2b3c4 "tooling"` is refused: « argument en trop « tooling » », with the usage, exit 2) |
| `raf check --ignored` | list the acknowledged commits with their date and reason |
| `raf check [--since date] [--idle 7]` | since the plan's adoption date by default (a visible lot without a public title is only a `⚠` warning: it never changes the exit code): commits without a lot (commits touching only plan files, or only version fields, `CHANGELOG.md`, the README's « What's new » section and `docs/whats-new.md` are exempt), unknown ids, `todo` lots that already have commits, idle lots (an open lot whose sub-lots, entries carrying `parent:` (native plan, `raf add --under`, L465, or a plan kept by another tool), have a recent commit or are in progress is not idle: L321), `done` lots with open sub-tasks, bad or circular dependencies, a recurring lot (`every:`) left `done` (`dead-recurrence`, a `⚠` warning that never changes the exit code: it will never come back; the message gives the `raf todo <id>` that restarts it, L1290), and an open lot titled « Revue UX — <screen> » without `visible: true` (`ux-review-not-visible`, an error: such a lot goes through precheck → implement → review with no UX step, so the screen is never reviewed — finance L32 on 2026-10-23; L271; the message names the fix, `raf visible <id> on`, L273; on a read-only plan, plan kept by another tool, it never names a `raf` command, which would refuse: with `plan.fields.visible` mapped it says to set `visible:` with the project's tool, without it it says the plan carries no `visible`, to map the field in `cadence.yaml` (`plan.fields.visible`) if the project's tool writes it, and that otherwise the UX review of that screen happens by hand, L321) |
| `raf gantt [-o file]` | standalone Gantt page |
| `raf hook pre-push` | called by the `pre-push` block of `raf hook install` (L766 r1): reads git's lines on the standard input and exits 3 when the project declares a gate (`porte.test` or `porte.build`) and the local sha of a pushed branch has no green verdict of `cadence verify --gate` (L426; a commit that changes only the plan and the request register `.cadence/demandes/*.json` takes the verdict of its parent, L432, L920: « aucun verdict de la porte » or red, naming `cadence verify --gate --sha <sha>`; `CADENCE_PUSH_UNGATED=1` in the environment of the `git push` lets it through and says so; under `porte.push: ci` the main branch needs no verdict when its CI plays every push, [porte.md](porte.md)); exits 3 too when the push carries a lot commit with no code review verdict written after it (L766, [deliver.md](deliver.md); `CADENCE_PUSH_UNREVIEWED=1` lets it through); exits 0 when nothing is to refuse |
| `raf hook reference-transaction` | called by the `reference-transaction` block of `raf hook install` in the `prepared` state (L1062): reads git's lines `<old> <new> <ref>` on the standard input and exits 3 when one moves a branch held by a program, see [the pending plan](#a-branch-held-by-a-program-the-pending-plan-l695); `CADENCE_PASSER_TENUE=1` lets it through and says so |
| `raf hook install` | add the post-commit hook (read-only, never blocks), the pre-commit hook (does nothing unless `hook.autostart` says so, or the branch is held by a program, see below) and, since L766 r1, the pre-push hook (`raf hook pre-push` on every push; it refuses a push from a session that carries `CADENCE_ORCHESTRATED`, and hands git's input back to the rest of an existing script) and, since L1062, the reference-transaction hook (refuses a git command that moves a held branch, see below). Where `core.hooksPath` points inside the tracked tree (maritime-atlas: `.githooks`), the new `pre-push` is a file of the repository: commit it, so that every clone is guarded. A `pre-push` left by a wave of an older version or for the gate is replaced whole. In an existing pre-commit or pre-push script the raf block goes **at the head**, right after the shebang (L697): appended at the end, it never ran when the hand-written script exited early (an `exit 0` when nothing it checks is staged), and a commit on a held branch went through. Running `raf hook install` again moves a block already there to the head, without duplicating it, and says so (`bloc raf déplacé en tête du script`) |

### An extra word is refused (L1385)

A command reads every word it is given, or refuses the call: `raf start L1 L2` answers `raf start : argument en trop « L2 » — usage : raf start <id>`,
exit code 2, and nothing is written, neither to the plan nor to the [pending plan](#a-branch-held-by-a-program-the-pending-plan-l695). Commands that take a text
(`add`, `note`, `title`, `public`, `status`, `review`, `ux`, `demande`) read it to its last word, quoted or not. An option that a command does not read is still ignored, and `raf help` gives the help whatever follows.

`raf drop` takes one lot and its reason, always behind `--reason`. Without it, with an empty one or with an extra word, it is refused and gives the command to paste,
with the reason you typed when it is one quoted sentence: `raf drop L1131 "done another way"` → `raf drop L1131 --reason 'done another way'`. A single word or an
unquoted sentence could be other lots: it is named, and the command shows `--reason "pourquoi"`, to replace with your reason. A pending write of an older version that is refused
today is set aside when the pending plan is applied, with the command to type again.

### A commit on a lot that is still `todo`

By default the post-commit hook only warns (`L1 est encore todo — raf start L1`). The `hook.autostart`
key of `cadence.yaml` changes what the **pre-commit** hook does when the message cites a `todo` lot
(a recurring lot that is not due, a lot already `doing`, a commit without a lot and a plan-upkeep commit are never concerned):

```yaml
hook:
  autostart: refuse   # warn (default) | refuse | start
```

- `warn`: today's behaviour, the commit goes through, the post-commit hook warns.
- `refuse`: the commit fails, loudly, with `raf start <id>` in the message (`--no-verify` still bypasses it).
- `start`: the hook runs `raf start <id>` and stages the plan, so the plan change is **in the same commit** —
  no amend afterwards, no dirty plan left behind. Only when the plan is identical to `HEAD` (no
  uncommitted change to the plan, staged or not): otherwise nothing is started, the hook says why
  (`plan modifié non commité : démarrage automatique sauté, raf start <id> à la main`) and behaves like `warn`.

The pre-commit hook reads the message from the command line of the `git commit` that runs it (`-m`, `-am`,
`--message`, `-F`; Linux, through `/proc`) or from `CADENCE_COMMIT_MESSAGE`. When the message is not known yet
(editor, `--amend`) it does nothing and the post-commit warning stays. Run `raf hook install` again to add the
pre-commit block to an existing repository. It also moves the block to the head of a hand-written pre-commit when an older
`raf` had appended it at the end (L697). A read-only plan is never started by the hook. Only a refusal (exit code 3 of `raf hook pre-commit`) stops a commit: an older or broken `raf` lets it through.

### A `fix(` commit and the documentation that cites what it changes (L648)

A fix is born after the documentation was written, so a fix that renames a function or drops an option leaves
`README.md`, `docs/*.md` and the help (`HELP` in `src/cli.ts`) citing what is gone. The `hook.docs` key of
`cadence.yaml` makes the **pre-commit** hook check it:

```yaml
hook:
  docs: refuse   # absent (default: nothing) | warn | refuse
```

For a commit whose subject starts with `fix(` and that stages a `src/**.ts` file, the hook takes the identifiers the
diff of `src/` removes or adds (an exported declared name of 4 characters or more: `export function`, `const`, `class`, `type`… (a local variable is not one); an
`--option` that really appears in or disappears from the code of `src/`, outside the help: present in the tree on one side only, so a comment, a message or an argument passed
to git that cite an option the code already reads change nothing), and looks for the lines that cite them: a name between backticks in `README.md` and `docs/*.md` (not the dated pages of the sub-folders of `docs/`), an
`--option` in the help. A citing line the commit does not touch is listed (`file:line`) and, with `refuse`, the commit
fails (exit code 3, `--no-verify` bypasses it); `warn` lists and lets it through. A `docs-ok: <reason>` line in the
message (the reason is required) says the lines stay true. Other commits (`feat(`, `chore(`…) and a message the hook cannot read are not concerned. (The `fix` brief of a wave that listed those lines left with the waves, 3.0.0.)

### A derived file left out of the commit (L939)

Lived twice on 27-11: codex L113 committed a `docs/nouveautes` entry without regenerating
`frontend/public/nouveautes-data/nouveautes.json`, and ol-companion L273 ran `git commit -- .cadence/raf.yaml` without the
`plan.json` that `plan.onWrite` had just regenerated; both times the deliverer's gate turned red. Three guards, for the plan as
soon as the project declares `plan.onWrite.files`, for the News as soon as it publishes them (see the list below):

- Every other write of `raf` (`add`, `start`, `drop`, `todo`, `note`, `title`, `uses`, `move`, `public`, `apres`, `screen`,
  `estimate`, `visible`) prints the same `plan non commité … à commiter` line as `raf done` when a derived file is modified,
  so the produced file is in the command to copy. Without a modified derived file their output is unchanged.
- With `plan.regenerate`, `raf` runs it itself after each of its writes (L991, see [below](#regenerate-the-derived-files-planregenerate-l868)),
  so the regenerated files are in the printed command. When it failed, the command printed by `raf done|ux|review|archive` and the
  writes above runs it first, then commits the plan with the tracked produced paths:
  `( <plan.regenerate> ) && git add -- .cadence/raf.yaml <derived> && git commit …`.
  `cadence news new` says what must leave with the entry once it is written (`l'entrée écrite, avant son commit : régénérer
  (<plan.regenerate>) puis commiter avec elle <derived>`); it does not regenerate a skeleton.
- The **pre-commit** hook refuses (exit code 3, `--no-verify` bypasses it) a commit that stages the plan or its archive while a
  file of `plan.onWrite.files` stays modified outside the commit (`commit du plan sans <file>, que plan.onWrite a régénéré`;
  it works for `git commit -- <path>` too), and a commit that stages a News entry (`docs/nouveautes/*.md`, added, changed or
  removed) while a `nouveautes.json` written by `cadence news build` among the derived paths does not publish it as the
  commit's index holds it (same title, date, lots, captures and rendered text; its `generated` stamp is not compared).

Where the News are published, for the hook and for `cadence news new` alike: a tracked `nouveautes.json` written by
`cadence news build`
- under a declared path, whatever the key: `plan.generated`, `plan.onWrite.files` or `plan.files` (ol-companion and warhammer40k
  declare theirs in `plan.files`: nothing to migrate);
- anywhere in the repository without being declared (codex): taken as the copy when it publishes at least one entry and every one
  of them is a file of `docs/nouveautes` (in `HEAD` or the index). A fixture that publishes other entries, or none, is not.

Without such a file, `plan.generated` alone stands for the News: a path in another format cannot be read, so one of these paths
must be in the commit. A `plan.onWrite.files` that is not a `nouveautes.json` (the published `plan.json`) never derives from the
News: an entry committed without it passes. A project whose first entry is not published yet is guarded once its
`nouveautes.json` is committed, or right away if it declares the output folder in `plan.generated`.

### A branch held by a program: the pending plan (L695)

`cadence run` integrates its work with a fast-forward (`merge --ff-only`): one commit of the lead on the target branch
during the run makes it fail (`refus-integration`). A gate played in the main tree (`cadence verify --gate`, the one of
`cadence release`) gives no verdict when the branch moves under it. While such a program runs, it **holds** the branch:
a file `<git-common-dir>/cadence/tenu/<kind>-<pid>.json` (`pid`, `start`, `kind`, `label`, `branch`, `since`), removed
when it ends, on success, failure or error alike (a gate also on Ctrl-C or SIGTERM). A file whose process died, or whose
pid now belongs to another process (`start` differs: a run killed before a reboot), is ignored and removed.

- The **pre-commit** hook (`raf hook install`) refuses a commit **of the lead** on a held branch (exit code 3,
  `--no-verify` bypasses it) and says what to do instead. A `cadence run` writes its `worktree` in the file (L796): it
  holds only the files it touches (changed in its worktree since its common ancestor with the branch, committed or not,
  and its untracked files). A commit of the lead on other files goes through, and the run rebases on it when it
  integrates, replaying its gate unless the commit touches only the plan or the request register; a commit that touches one of them is refused and the message names them. A commit on another branch (the worktree of a run or of a
  lot) goes through, and so do the commits cadence's own programs make on the branch (`cadence spec reseal`,
  `cadence deliver`, `cadence config set`): they mark their `git commit` with `CADENCE_COMMIT_PROGRAMME=1`.
- The **reference-transaction** hook (L1062, `raf hook install`) extends the hold to every git command that moves a held
  branch, not only `git commit`: `cherry-pick`, `merge`, `pull`, `rebase`, `revert`, `reset`, `update-ref` from any worktree
  (vécu 04-12: L1031 cherry-picked during the in-place gate of L1038, verdict « non probant », gate replayed). Git aborts the
  whole transaction, the branch does not move, and raf says what was left and what to do: `merge` and `pull` are stopped
  before they touch the tree (`Rien n'a changé`); `cherry-pick`, `revert`, `rebase`, `reset --mixed|--hard` write the tree
  before the branch, the message counts the files and gives the gesture that restores it (`git reset --merge` then
  `git cherry-pick --quit`, `git rebase --abort`, or `git reset` after a `reset --mixed`); `reset --soft` writes nothing
  (`l'arbre est propre : la porte n'a rien vu`). Then wait for the end of the program, or integrate **in another worktree**
  (`git worktree add -b <branche> <dossier> main`, the command there, then bring it to `main` afterwards): never
  `git switch -c` in the gate's tree, whose files the gate reads (review of L1062). Under a `cadence run`, only a move that
  changes a file the run touches is refused (the commit rule). Through: a program that holds the repository and its
  descendants (a run's fast-forward, even on a branch another run holds, but not into the tree of a gate played in place by
  another process, L1109, nor onto the branch `cadence release` freezes until its tag is pushed, L1112; the gate's commands),
  `CADENCE_COMMIT_PROGRAMME=1`,
  a typed `git commit` started after the hold (judged by the pre-commit, `--no-verify` included; one opened in the editor
  before the hold is judged here: `commencé avant la tenue`), a line that does not move the branch, a symbolic-ref update
  of `HEAD` (`git rebase --abort` reattaching HEAD), `CADENCE_PASSER_TENUE=1` (says so). Git up to 2.44 does not pass
  symbolic-ref updates to the hook; git 2.45 and later (measured with 2.53) passes them as `<old> ref:<target> <ref>`. The
  guard lets that line through on `HEAD` only: reattaching HEAD moves no branch. On any other ref (`git symbolic-ref
  refs/heads/main refs/heads/x`, which would make the held `main` point to the commit of `x`) the line is judged like a
  move to the commit of its target (L1064): refused when that commit differs from the branch's, or when the target has no
  commit; through when it is the same commit. With git up to 2.44 that command is not seen by the hook at all. The block starts raf only when a
  hold file exists (git runs the hook on every ref transaction) and hands git's input back to an existing script.
- **The tree of an in-place gate** (review of L1062): the gate's hold file also names its tree (`arbre`, real path), and
  holds it on a detached HEAD too (`branch` empty). In that tree, HEAD does not move whatever branch it carries: after a
  `git switch -c integ` there, a merge on `integ` is refused before the tree, like one on `main`; a `git commit` there is
  judged by this hook (the pre-commit only knows the held branch). The gate reads its tree **during** its steps too (every
  second, and as soon as git rewrites its index or HEAD; `git --no-optional-locks status`, never the index lock): a write
  restored before the end (a refused `cherry-pick` then `git reset --merge`; a `cherry-pick -n` or `merge --squash`, which
  move no ref and are never refused) makes it end « non probant » (`l'arbre principal a été écrit (à 20:31:05 : A  b.txt)
  puis rendu pendant la porte`, exit 2), and the refusal says so when it left the tree written. Not seen: a `git switch`
  to another branch or a `git restore` (no ref moves, or only a symbolic one), caught by that re-reading, not refused; an
  untracked file created then removed between two readings; a machine without `/proc` nor `ps` (everything goes through).
- Every write of raf (L893: `add`, `note`, `start` (L779), `done`, `drop`, `todo`, `title`, `uses`, `move`, `public`,
  `screen`, `estimate`, `visible`, `ignore`, `docs-ok`, `status <lot> …`, `plan <lot> …`, `archive`, `review`, `ux`, `spec <lot> on|off`
  and the writes of `raf demande`, L722) on a held branch writes nothing in the plan or the register: it appends its command line
  to `.cadence/plan-en-attente.yaml` (added to `.git/info/exclude`, never tracked) and says so. Exception (L893): under a
  `cadence run` whose worktree touches neither the plan (its file, `archive/`, `plan.files`, the outputs of `plan.onWrite`)
  nor, for `raf demande`, the register, the write (and the pending ones before it) is made at once, with a line on stderr:
  its commit would go through the pre-commit too, and the run rebases on it. A gate holds every write. In a session of a run (`CADENCE_ORCHESTRATED`), `done`, `review` and
  `ux` are refused before that step: their verdict is the lead's, it is never queued to be played later. The `delivered:` mark of
  `cadence deliver` (and of the green line of `cadence verify`) follows the same rule (review L893 r1): held, it is queued as
  `raf deliver --marquer <lots> --sha <sha> --jour <day>` (internal options, refused outside the pending plan) and applied with the others;
  so does the lot of the article to refresh (`docs.articles`) that a delivery opens or notes, queued as `raf deliver --articles <lots> --sha <sha> --jour <day>` (review L893 r2).
  `cadence local start <lot>` too (L948): the repository is locked for the local task at once, and the lot's move to `doing`
  is queued as `raf start <lot>` when held. `raf migrate` moves the plan and cannot be played dry: on a held branch it is
  refused (`--dry-run` stays allowed), to be run again once the program has released the branch.
- Before queuing, the write is checked as if it were played (review L893 r1): it is played in memory, after the writes already
  pending and in their order, on a plan that is never saved (no plan, archive or `plan.onWrite` written) and never committed, whatever
  the queued command is (review L893 r2: the guard sits in the save and in the commit, a queued `deliver --marquer` included). A write refused there
  (unknown lot, a `raf todo` of a lot with commits, a transition `plan.states` refuses, a `move` to an absent lot, a lot already
  started, closed or whose start is already pending…) is refused at once with its reason instead of blocking every write queued
  after it; `raf start L2` then `raf todo L2`, both pending, are valid in that order. `raf demande` keeps its own check (request, state, proof). A queued
  `raf review <lot>` freezes what it reviewed: the last commit of the lot (and of each neighbour repository) when it is
  typed, written in the queued line as `--vu <sha|aucun>` and `--vu-depot <repo>=<sha|aucun>` (internal options, refused
  outside the pending plan). Applied later, the verdict covers that commit only: a commit of the lot that came in between
  (integrated by the run, a fix after a gate) stays unreviewed, and `raf done` refuses until the review is redone.
- **History of the reviews (L1140).** `raf review <lot>` and `raf ux <lot>` replace the lot's `review` (`ux`) verdict, and
  the verdict they replace goes to `prior_reviews` (`prior_ux`), in order, compliant ones included (review r2: the list is no
  longer cleared). The non-compliant reviews that count are those written since the last compliant verdict (starting with
  « conforme » / « compliant »); any other verdict (« indécis : … ») resets nothing. Each verdict carries the local time it
  was typed (`time: "HH:MM"`; a queued verdict keeps the time it was queued, `00:00` when that was an earlier day) and,
  since L1231, the UTC instant it was typed (`instant: "2026-12-17T18:58:00.000Z"`, the queued one's own, even of an earlier
  day): `time` has no time zone, the instant is what a machine in another zone compares
  ([in review](lead.md#in-review-l1231)). Two
  verdicts are the same review by one rule, shared with `cadence run` (`scripts/revue-cle.mjs`): the automatic review they
  cite (`revue auto <sha>`: the same when one cited sha begins the other, so `087e420` and `087e4202` match, `abcdef01` and
  `abcdef02` do not), else the commit reviewed with the sha of each neighbour repository (a lot with `repos:`), else the day
  and the text. A verdict written again on the same review refines it and adds nothing; without a commit (a UX review, a lot
  without commits) two different verdicts of the same day, or the same text on two days, are two reviews. A compliant verdict
  on a review already replaced by a later one (applied late from the pending plan, or typed again after a cut, even after
  other compliant verdicts) is refused (`verdict périmé : …`, nothing written): it would open `raf done` on a newer
  non-compliant review. Without a commit the day and the text do not tell a replay from a new review: « conforme » typed
  again after a non-compliant verdict of the same day is a new review, refused only when it was typed before the current
  one (its `time`, or an earlier day); `raf attente appliquer` drops such a queued verdict with its reason instead of keeping it pending.
  `raf list --json` exports both keys; `cadence run` counts them for its move to Fable after two non-compliant reviews, so the
  reviews of runs played on another machine count too (11-12: L1061, three non-compliant reviews, kept one in the plan and
  restarted on Opus). It replays the pending reviews by the same rule (a stale compliant verdict resets nothing; a queued
  review keeps its neighbour shas, `--vu-depot`) and reads the automatic review the engine leaves next to the repository,
  `<parent>/.cadence/revues/<repository>-<lot>.md` (« / » of the lot written « _ »; header `projet:`, `lot:`, `sha:`,
  `date:` up to `---`; the **last** `VERDICT: …` line is the verdict, as for the engine, which appends its own when the
  second opinion disagrees), recorded by `raf review` or not. Unless a review of the plan cites it, the file is placed at its
  time among the reviews: after those of an earlier day or an earlier time; in doubt (same day and a verdict without `time`,
  or the same minute) it can only count — non-compliant it comes after, compliant before. A file whose header names the lot
  by its file name (`Q4_a` for `Q4/a`), or that has no `VERDICT` line yet (review still running), is not counted and the
  launch line says so. A run that sees the file keeps it in its state, so the next automatic review, which rewrites the
  file, makes two. Reviews seen by earlier runs of the lot still count after a compliant verdict (L874 decision: a lot that
  needed two non-compliant reviews gets Fable on its next correction). Limits: a UX review queued before midnight and applied
  after it carries two days and counts twice (towards Fable, never against). Two automatic reviews in a row that never
  reached the plan, with no run of the lot started here between them, both count: the engine keeps the review it replaces
  in `<file>.prec.md`, read and placed at its time like the file (r3).
- A queued `raf add` gets its id when it is applied, not when it is queued (L828, 24-11: L75 expected, L76 created, a commit
  message to amend). The queue line announces the id it would get (`id prévu : L76, attribué à l'application`) and keeps it
  in the pending file (`prevu:`); applied with another id because a write played before took that one, the add's output
  starts with `⚠ raf add : L77 créé, et non L76 annoncé à la mise en attente`. Cite the id in a commit only once applied.
- A queued `raf start <lot>` leaves the lot `todo` in the plan until it is applied. `raf now`, `cadence lead tour`,
  `cadence session start` and the free-resources line count it as in progress anyway (marked
  `raf start en attente`), and so are the `--lot` and `--avec` lots of a live `cadence run` (marked `cadence run <id>`): not drawable, its
  `uses:` held. Applied after the lot was started some other way (`hook.autostart`) or closed, the start is
  dropped with a line that says so, and the writes after it go through (review L779 r1).
- `cadence run` releases the branch at its end, integrated or not, and runs `raf attente appliquer`. After a gate, the
  first write of raf on the free branch applies the pending writes first. Each write played becomes its own plan commit,
  in order (L894: five writes used to land as one uncommitted diff of the plan, committed by hand): the plan files it
  changed, with the `plan.commit` template — `{lot}` the lots it created or changed, `{action}` the usual word of raf
  (default `plan: L927 revue de code enregistrée`, `plan: L958 ajouté`, `plan: L927 terminé`, `plan: L3 note ajoutée`,
  `plan: L2/t1 ajouté` for `raf add --parent L2`). Each prints `plan commité <sha> : <message>` alone: the « plan non
  commité … à commiter » line that `raf done`, `review` or `ux` print outside the application is left out (L962). A
  replayed review keeps its `--vu <sha>`. The entries of the register that a write creates or modifies are committed the
  same way (L910, issue #74: a `D-<n>.json` left untracked made the fast-forward of the next run fail), their files alone
  (`{lot}`: their D-n; default `plan: D-4 registre des demandes écrit depuis le plan en attente`); an entry the lead had
  already modified without committing it is written but not taken. A plan the lead had already modified without
  committing it is not taken either: the writes are applied and, when a played write changed it, the last line says the
  plan is modified and left to commit with them (L954: writes that only touch the register, committed, leave that plan as it
  was, and the last line says « chacune commitée »).
  A commit refused by a hook of the project stops the application after that write: it stays in the tree, to commit,
  the writes after it stay pending, and the last line names the refused commit.
- `raf attente` lists the pending writes; `raf attente appliquer` plays them in order (refused while they are held). The
  pre-push guard counts a pending `raf review` as noted (L893, L862): the push of a reviewed sha is not refused during a gate.
  A pending review it cannot count (no `--vu`, refused by the plan) is said on stderr before the refusal, never skipped silently (L981).
- A review typed while a `cadence run` holds the branch, before that run integrates the lot (L981, 01-12: L966, L967, L972
  reviewed, the push still refused « sans verdict »): the code reviewed is on the run's branch, not yet on main, so the review
  records the lot's last commit there (`--vu <sha>` of the run's branch), not `aucun`. The rebase of the integration copies its
  commits under other shas; the pre-push guard and `raf done` take as reviewed each copy with the same diff (`git patch-id`) as a
  reviewed commit of the lot. Every commit of the lot is checked, not only the last: one whose diff changed in the rebase (a conflict
  resolved in the first of two commits), made after the review, or committed on main during the run stays to review.
- The pre-push guard counts only a compliant verdict, like `raf done`: a « non conforme » verdict, noted or pending, covers no
  commit, and the refusal says « relu non conforme ». A damaged pending file (unreadable YAML, an `argv` that is not a list)
  adds no verdict and is said on stderr: it closes the guard, never opens it (L981 r1).
  A write that fails stays pending, but no longer holds back the ones after it (L982, 01-12: a refused `raf done L972`
  kept four writes pending, and the end of the run did not say so): they are played, then the failed one is played again
  while a pass lets at least one through (a `done` that waits for a `done <lot>/<task>` behind it passes on the next pass).
  The last lines name each write left pending with raf's refusal and the command that settles it (`raf done L972/t1`
  for an open subtask), then `raf attente appliquer`. `cadence run` prints them after its end line, starting with
  `⚠ plan en attente`, keeps them in its state (`attente_restee`) and `cadence run --liste` repeats them while the pending
  file is there. A write that targets the `D-n` reserved by a `raf demande new` still failing before it is held behind
  it (review L982 r1): it is not played until the `new` passes, and its line says which write holds it. The check made
  when a write is deferred plays the pending writes in passes too, as the application does: a write refused there
  would also stay pending at the application.
  A write that can never pass no longer stays pending (L1110, 08-12: the `raf done B62/t1` … `t5` of subtasks still
  `prevu`, closed by correction runs, refused at every application across six runs). In a plan held by another tool
  (read-only), every raf write is refused: it is dropped with the line `raf done B62/t1 écarté, il ne passera jamais :
  plan en lecture seule : … ; retiré du plan en attente`, to do with the project's tool. A `raf done <lot>` on a lot
  already `done` is dropped as `sans objet` (the same done queued by two runs), and on a `dropped` lot as `écarté`.
  A `raf done <lot>` refused for a lot never started (`todo`, a `plan.transitions` that does not lead from its state to
  done, such as `prevu → livre`) is played after `raf start <lot>` when both pass played dry: each gets its own plan
  commit, and the line says so (`L1 jamais démarré (todo), … — raf start L1 joué et commité d'abord, puis le done`).
  A done refused for another reason (an open subtask, a review) starts nothing and stays pending with its own refusal.
  If the start's commit is refused, the done stays pending and so do the writes after it (`raf done L1 pas joué`); a done
  refused after its start was committed stays pending, its line says the lot is now `doing`.
  A dropped write (read-only plan, `sans objet`, stale verdict) is not counted as applied (L1207): nothing is written or
  committed, and the last line counts it apart, `plan en attente : 0 écriture(s) appliquée(s), 1 écartée(s) (retirée(s)
  sans rien écrire)` — « chacune commitée » only follows when a write was really played.
- A run closes, when it integrates, an open subtask of its `--lot` only when both hold (L982; L1083, principle changed
  after three reviews): (1) the request names it — its id (`L972/t1`) is cited in the request, shown on the launch
  line — and (2) a commit of the run declares it done by a line of its own in the commit message,
  `Sous-taches-faites: L972/t1` (several ids: comma-separated; the key with or without the accent, any case). Nothing
  else closes a subtask, and no wording is read: a sentence that cites the id, in a commit subject or body, declares
  nothing whatever its words (`L13/t1 non faite`, `seuil non validé (L13/t1)`, `mesure bloquée (L13/t1)` and
  `mesure faite (L13/t1)` alike), so no list of negation words decides. The declaration line holds the key, the ids
  and nothing more, from the first column: `Sous-taches-faites: L13/t1 (sauf la mesure)`, an indented or quoted
  line, `Sous-taches-non-faites: …` declare nothing. What the request sets aside (`Fais L13/t2 sans toucher à
  L13/t1`) is not read by a program either: the brief tells the session which subtasks the request names and not to
  write the line for one that is not done, partial, waiting, or set aside by the request. A revert in the run
  (`Revert "<subject>"`, `revert: <subject>`) cancels the declarations of the earlier commits of the run that bear
  that subject, or of all its earlier commits when none bears it; the commit that restores the work declares again.
  Lot ids with a dot or a dash (`plan.idPattern`: `X3.4/t1`) are read like the others, never inside another id. The
  request is read again at integration against the subtasks open then, and nothing is kept from an earlier
  computation. Every other subtask stays open and the end of the run names it after its end line (`sous-tâche(s)
  laissée(s) ouverte(s) (L1083 : …) : L13/t1`, kept as `sous_taches_ouvertes` in the run state), saying apart the ones
  the run declared but the request did not name (`sous_taches_hors_demande`) and the ones whose declaration a revert
  cancelled (`sous_taches_annulees`): the lead closes each with `raf done <lot>/<task>`. When
  the application fails, the ones the run closes and that are still open are named apart: kept in the pending writes
  (`raf attente appliquer` closes them), or never recorded because raf stopped before them (`raf done L13/t2`). A plan
  that `raf list` cannot read after the application is said, rather than naming nothing. Commit messages or a plan
  that could not be read at integration (`git log` or `raf list` failing) close nothing, and the end line gives
  that reason (`les messages des commits du run n'ont pas été lus (git log : …)`, `sous_taches_non_lues` in the run
  state); a close counts as kept only when the pending file holds the write `done <lot>/<task>` itself, the pending
  file and the plan are read as one snapshot (read again when the pending file changed meanwhile), and when the
  application fails with nothing left pending the line says so (`plus rien n'est en attente : rien à rejouer`)
  instead of asking to replay. They are closed by `raf attente appliquer --sous-taches L972/t1`
  (internal option, refused elsewhere) before the pending writes, each its own plan commit; one already closed is
  dropped with a line. While another program still holds the branch, they go to its pending writes instead.
  `raf done <lot>`, deferred while a run of that same lot holds the branch, is accepted despite open subtasks (the run
  file names its lot): the line names them and says the rule above, with the declaration line to write (`L972/t1 n'est
  close à son intégration que si la demande du run la nomme ET qu'un de ses commits la déclare faite par une ligne à
  elle seule de son message, « Sous-taches-faites: L972/t1 »`; the sentence comes from the module that applies the
  rule, `scripts/attente-fin-run.mjs`); if the run does not close them, the `done` stays pending and the end of the
  run says so. Under a gate or a run of another lot, it is still refused on entry (code 2). Appending and applying take the same lock
  (`<git-common-dir>/cadence/plan-en-attente.lock`, the plan lock's rules): a write deferred during an application
  waits for it instead of being erased, and two applications never play the same write twice.

At its start, a `cadence run` or a gate (`cadence verify --gate`) names the files the main tree has not committed
(`git status`, the pending plan left out, ten names then a count): the run starts from `HEAD` and the gate plays its sha
without them, a commit of them is refused while the program holds the branch, and a file the run also changes makes its
fast-forward fail (L722: the 2.0.4 file written during a gate, `D-1.json` edited by hand during a run, 13-11).

`raf demande` reads and writes the register of requests, one JSON file per request in `.cadence/demandes/` (committed
with the code; `cadence run --demande-humaine` creates an entry). It never rewrites the original text:

- `raf demande` lists the open requests; `raf demande D-3` prints the entry.
- `raf demande new "text"` (L841) creates the next entry, `D-<n+1>` after the highest number of the register: the text
  word for word (several words without quotes are joined by a space; a text that starts with « - » goes after « -- »),
  `date` today, `etat` `ouverte`, `preuve` `null`, `precisions` `[]` — the same shape as an entry written by hand. It
  prints `Noté D-<n> : <first line of the text>`. On a held branch the number is reserved at once, under the lock of the
  pending plan: the queued line carries it (`--id D-<n> --jour <day>`, internal options refused outside the pending
  plan), so two `new` in a row get two numbers, and the entries a `cadence run` holding the branch wrote in its worktree
  (`--demande-humaine`) are counted too. A precision, a state or a lot can already be queued for a reserved number.
  Applied later, the entry keeps the day it was asked; if its number was taken in between, it moves to the next free one
  and the line says so; the precisions, states and lots queued for the reserved number follow it to the new one (a line
  `D-4 → D-5 : …` says how many), never the entry that took the number.
  `--lot L12` (repeatable, each lot once) writes `lots` and `--precision "text"` (repeatable) appends a precision dated
  the day of the request (L910); a value that starts with « - » takes the `--precision=-…` form. Without `--lot` the entry
  has no `lots` key, like one written by hand. Both options are refused on any other command. The lot is not looked up in
  the plan: a lot still pending (`raf add` queued before) is accepted, here as with `raf demande D-3 lot <id>`, and the
  queue keeps its order, so the lot exists when the request is written.
- `raf demande D-3 precision "text"` appends `{ date, texte }` to `precisions` (the date is today, `RAF_TODAY` included).
- `raf demande D-3 etat livrée "commit abc1234, test x"` sets `etat` (`ouverte`, `livrée`, `vérifiée`, `abandonnée`; typed
  without accents too) and appends the proof to `preuve` after a « · » (the proof of an earlier lot stays). A proof is
  required for `livrée` and `vérifiée`, a reason for `abandonnée` (Sylvain's gesture); `ouverte` reopens without one.
  An abandon writes the register's own fields, never `preuve`: `raison`, `abandon` (the date) and `etat_avant_abandon`.
- `raf demande D-3 lot L12` adds the lot to `lots` (once).

Each write says the file is created or modified, for the lead to commit. On a held branch it is queued like `raf note`; reading is
never queued.

Global options: `--file path` or `RAF_FILE`; `RAF_TODAY=YYYY-MM-DD` to freeze
the date. `cadence raf …` is the same as `raf …`.

## Recurring lots: `every:` (L1290)

`raf add "Mise à jour mensuelle" --every 30` writes a lot that comes back. It is due `every` days after `last:`, or after `created:` as long as no pass
is done. On 2026-11-17, seven monthly updates were closed by `raf done`: they stayed `done`, and nothing was ever due again.

- **Not due**: the lot is `todo`, listed under « Récurrent » only; `cadence suivant`, `lead tour` and the engine never propose it.
- **Due**: it is ready like any other lot (`after:`, `apres:`, `gate:` and `uses:` still hold it), so `cadence suivant`, the tour and the engine draw it, and
  `lead tour` says it: `⚠ cadence · 1 récurrent(s) échu(s) à refaire : L746 <titre> (dû depuis 14 j)` (`due` of the row in `--json`).
- **A lot `after:` a recurring lot** waits while that lot's pass is to do (due, or started); once the pass is ended and until the next due date, it is ready.
- **`raf start <id>`** opens the pass (also ahead of time); a run treats it as an ordinary lot.
- **`raf done <id>`** ends the pass, with the same checks as for any lot (review, open sub-tasks, bench…): the lot is `todo` again, `last:` is the day,
  `started:`, `review:`, `ux:`, the delivery and the sub-tasks' states are cleared, and a dated note keeps what the pass had: its text is always
  `passage du 2026-12-30 terminé`, and the review verdicts and the delivery go in its `pass:` key, which `raf show` prints after the text and which is never
  read as the lot's own state (a verdict quoting « à décider » does not make the lot wait for a decision). It
  prints `L746 → todo, passage du 2026-12-30 fait — prochain dans 30 j`. A second `raf done` the same day, with the lot still `todo` and nothing
  committed for it since, is refused (`--force` to do it anyway).
- `passed: { at, commits, followups }` bounds the ended pass: `at` and `commits` are written by `raf done`, `followups` by the `raf start` of the next pass
  (the follow-up commits it found, a closed list; removed by `raf todo`).
  The commits and the runs before the end of the pass are no longer counted in the review, the push guard or the engine of the next one. Commits a
  `--force` closed without a compliant review stay to be reviewed in the next pass. Dates are those the commits were authored: an amended commit
  keeps the date of its first version, and one written before `raf done` but integrated after it is of the ended pass.
- **Commits after `raf done`**: a commit that cites the lot after its pass ended and before the next one opens is a follow-up of the ended pass: it does not
  hold the lot in review when it is due, and it is not counted in the review of the next pass. From the due date (`last:` + `every`) on, a commit is work of
  the current pass, with or without `raf start`. Before the due date, once `raf start` is done, the follow-ups are the commits it found
  (`passed.followups`) and those committed on an earlier day than `started:`. No time of day is compared: a commit made in the same second as `raf start`,
  or cherry-picked after it, is not in the list; a follow-up rebased or amended after it has a new sha and is reviewed with the pass. A queued `raf done`
  that needs a `raf start` first (detailed states) is not preceded by it while the recurring lot has unreviewed work: it stays queued.
- **Without `raf start`**: a command that names the lot while it is still `todo` (`raf done`, `raf review`, `raf commits`, `raf show`) and the push guard
  take every commit written since the last `raf done` as the work at hand: work committed ahead of the due date and closed by `raf done <id>`, as the
  post-commit hook advises, is reviewed like that of any lot.
- **Delivery**: those follow-up commits are delivered like those of a `done` lot; commits of the current pass block until reviewed.
  A pass delivered after its `raf done` gets the note `passage du 2026-12-30 livré le …` and `passed.delivered`, never `delivered:`, since the lot is
  to do again.
- **Putting cadence in service** ([how](fonctionnement.md#3-putting-cadence-itself-in-service)): the commits of an ended pass are served like those of a
  `done` lot, also after `raf drop`; commits of the current pass, and of a pass given up, block.
- **What waits for the lot** (`gate:`, the unpublished lots) takes a pass done as `done`. An open issue the lot cites does not: the lot is never `done`,
  so `lead tour` never proposes to close that issue, since the lot's id in the changelog and `last:` do not tell whether the pass that cites it is done or
  published. `cadence release` still prints its `gh issue close` command when the version cites the lot: check which pass it was before running it.
- **`raf drop <id> --reason "text"`** is the only way to stop the recurrence.
- **Counts** (progress of the tour, panel, `cadence projets`) leave recurring lots out, in whatever state.

## Drawing order: validated lots and `apres:` (L1018)

The ready lots (`todo`, every `after` closed, `gate:` met, `apres:` passed) are drawn in this order: **first the lots at the head**, the oldest wait
first, then the quick wins, then the order of the plan. `raf now` (« À suivre »), `session start`, `lead tour` (`prochain`, `tirables, ressources libres`),
`lead release` and `cadence suivant` follow it.

A lot is at the head when it is ready and either:

- **validated by the human**: a dated note says so, `validé(e) par <name>` (« maquette A VALIDÉE par Sylvain »). The title does not count (« validée par
  Sylvain avant le code » there is a step still to come), nor an agent (`par l'ux-reviewer`, `par le lead`, `par la revue`), nor a negation (`pas validée`);
- or **its `apres:` event has passed**: `apres: L5` once L5 is `done` or `dropped` (a recurring L5: once a first pass is done), `apres: 2026-12-05` from that day on. Until then the lot is not
  drawable; `raf now` lists it under `à lancer après : L7 (L5)`, `lead tour` under `attend`.

A lot « à décider » is never at the head (it is never drawn). On 02-12, L888 (mockup validated by the human on 26-11, « to launch once the full bench is
over ») stayed 6 days in `todo`: nothing was lost, the draw order missed it. An event that is not a lot nor a day (« fin du banc complet ») is not
read: `raf check` reports it, and the lot is never drawn; plan the event as a lot, or give its day. `lead tour` prints
`⚠ <projet> · L888 en tête des tirables, attend depuis 6 j (…)` for a lot at the head for more than one day ([lead](lead.md#lead-tour)).

## Open criterion: a finite list of cases (L1044)

A lot whose criterion is open (« tout changement », « jamais un faux zéro ») has no end a review can reach: each reading finds a new class of
hole. On 03-12, L1032 (a golden master of every documented command) took 5 passes, about 3 hours of review and fix loops for a first version
written in 25 minutes. Such a lot carries, **before the code**, a finite list of acceptance cases — the `cas:` section of its screen sheet
(`docs/specs/<screen>/fiche.yaml` linked by `ecran.lot` or `sujet.lot`, in `porte.spec.dir`), or else its own `cas:` key, one case per
entry: the cases are written in one place, never copied from the sheet into the plan — and covers **one tool**: a lot is cut by deliverable and by tool, not by size (each lot has a fixed cost: gate, two reviews, delivery).

```yaml
  - id: L12
    title: "cadence release : jamais un faux zéro dans le résumé"
    cas:
      - "aucun fragment : la release refuse, code 1"
      - "un fragment Fixed : niveau patch, résumé « 1 correctif »"
```

`raf start <lot>` says it on stderr, without refusing (the lot still goes to `doing`), when the title, the `goal:` or a note holds one of these
markers, case ignored, in whole words, each text on its own (a title « Comparer tout » and a note « Changement prévu » make no marker;
« many changes » or « install commands » neither; the phrases « dans tous les cas » and « en tous les cas », which mean « always », are skipped): `tout changement`, `toute modification`, `tous les cas`, `toutes les commandes`, `chaque commande`, `jamais un faux`,
`jamais de faux`, `aucun faux`, `any change`, `every command`, `all commands`, `never a false`. Two lines can follow:

- `raf: L12 : critère ouvert (« jamais un faux ») sans liste finie de cas d'acceptation — écrire la section cas: de sa fiche (ecran.lot: L12)
  ou la clé cas: du lot …` when the lot has no `cas:` and no sheet of the lot has a case with a `titre:` (`cas: [null]` is no list);
- `raf: L12 : critère ouvert sur plusieurs outils (cadence run, cadence release) — couper un lot par outil …` when the title, the `goal:`,
  the lot's cases and the cases of its sheets name more than one command (`cadence <x>` or `raf <x>` exactly as `cadence --help` documents
  it: « cadence peut lire » names none, « cadence list » neither — only `raf list` is documented).

The notice never fails the start: a sheet folder that is a file has no sheet, and a folder that cannot be read gives
`raf: L12 : critère ouvert non vérifié (…) — le lot est bien passé à doing`. On a held branch, the notice is printed when `raf start` is
queued (then ending with « le start reste en attente, le lot n'est pas encore démarré ») and again when `raf attente appliquer` plays it.
A command written after « | » in the help (`raf migrate … | cadence migrate …`) is documented too.

A criterion that holds none of the markers is not checked; a sub-lot (`L12/t1`) neither. `raf show` lists the cases (`cas 1 : …`), `raf list
--json` exports `cas`, and `raf check` reports a `cas:` that is not a list of non-empty texts (the key is then ignored). A plan kept by another tool maps its own
key with `plan.fields.cas` (read-only there: `raf show` lists the cases); `raf import` copies it to the native `cas:` and back, and a
`cas: null` under the native name stays null instead of being refused. What to measure on
the next lots of this kind: passes per lot and the share of time spent in review loops.

## A lot of the lead (local, L519)

`raf add "…" --local` marks a lot (`local: true`) that the lead does by hand in this repository instead of giving it to a run (a touch-up the lead would rather see in the editor, a change that needs the lead's eyes all along). Two commands carry it:

| Command | What it does |
|---|---|
| `cadence local start <lot> [--ttl minutes]` | locks the repository (the repository lock, under the name `local:<lot>`): `deliver`, `raf move`, `spec reseal` and `spec green` are refused with « une tâche locale du lead y est en cours (<lot>, depuis …) » (the task is named with its exit `local done` / `local abort`). The lot goes to `doing`. The lock is **declared**, like `cadence lead hold`: no process carries it (the shell that runs the command dies with the Bash tool call, and the lead's session has no stable process name), it holds until `local done` or `local abort`, and `--ttl` (60 min by default) is only the announced duration — past it, the lock still holds and `cadence lead tour` prints « ⚠ tâche locale échue : <lot> … » until the lead finishes or aborts it; it never lapses silently. Refused, with nothing locked or written, when the lot is unknown, not marked `local`, `done` or `dropped`, when another local task holds the repository, or when another lot of the plan is `doing` (it is named). |
| `cadence local done <lot>` | plays the project's gate **once** (`porte.build`, then `porte.test`, at `HEAD`, as `cadence verify --gate`) and, if it is green, frees the repository. Red (code 1) or nothing to replay (code 2): the lock stays, fix and run it again. Refused when this lot's local task does not hold the lock. |
| `cadence local abort <lot>` | frees the repository without playing the gate (the task is given up or will be resumed later); the plan is not touched — the lot stays `doing`, `raf todo <lot>` puts it back. Refused when this lot's local task does not hold the lock. |

`local start` writes the plan (the lot goes to `doing`): commit it with the first commit of the lot. After `local done`: take the capture of a visible lot, read the lot's diff and record the verdict yourself (`raf review <lot> "…"` — on a plan with `reviewSince`, `raf done` refuses a lot with commits and no verdict; the lead did the work, so the verdict is the lead's own reading and is written by hand), `cadence deliver`, then `raf done <lot>` — the lot is traced in the plan like any other (its commits cite it, `feat(L12): …`). During the task the gate check of the pre-push hook (`CADENCE_PUSH_UNGATED`) applies as usual.

## Shared resources: `uses:` and `resources:`

Some projects of a folder share one thing that only one lot at a time can use (a test bench, a gateway, a
device). L251 (GitHub issue #13, 1/3) lets the plan **declare** it; `raf start` ignores it, the
`tirables, ressources libres` line of `cadence lead tour` and `cadence suivant` hold it.

- The folder that holds the projects lists the resources in its `cadence.yaml`, next to `depth:` and `priority:`:
  `resources: [banc, passerelle]`. A name is a word of lowercase letters, digits, `-` and `_`.
- A lot says which ones it occupies with `uses: [banc]` (a flow list; optional): `raf add "title" --uses banc,passerelle`, or on an existing lot
  `raf uses L3 banc passerelle` (`raf uses L3` removes the key). `uses:` belongs to a lot, never to a sub-task, and `raf show` prints it.
  It is a native key of raf's own plan; a plan kept by another tool is read-only and has no `uses` mapping.
- The list is read from the nearest `cadence.yaml` that carries the `resources:` key, starting at the parent of the project's root and going up
  (a project at `depth: 2`, `folder/group/project`, reads `folder/cadence.yaml` when `group` carries none): the first file that has the key
  wins, even with `resources: []` or with no value (`resources:`), and the search goes no higher. No file carries it: nothing is declared. Duplicates in the list are ignored.
  The search is not bounded: without a nearer file it goes up to the root of the file system.
- `raf check` reads that file only when an open lot (`todo`, `doing`) carries `uses:`, and writes one gap per name it does not declare:
  `✗ L3 utilise la ressource « banc », non déclarée dans <folder>/cadence.yaml (resources:)` (exit code 1). Without a declaring file the
  gap names the `cadence.yaml` of the parent folder. `done` and `dropped` lots are not checked, so removing a resource from the list does not
  fail the history. A `uses:` that is not a list of valid names is a gap of the lot (`✗ L3 : uses doit être une liste de noms de ressources`);
  an unreadable `cadence.yaml`, or a `resources:` that is not a list of valid names, is a gap naming the file
  (`<file> : resources doit être une liste de noms de ressources`), never an empty list. A plan where no open lot carries `uses:` gets the same
  `raf check` as before, except for a malformed `resources:` table (L558, below): it is reported even with no `uses:` anywhere, since a resource
  held by its paths needs none and nothing else would read the file.
- **A resource with paths (L558).** A resource can name the files it stands for, so a lot that touches them holds it without a hand-written `uses:`
  (on 2026-11-03 a lot modified `cycle.ts` without `uses: [cycle-ts]` while another was splitting it: conflict at integration, lot handed back).
  The key is then a table instead of a list:
  ```yaml
  resources:
    registre:
      paths: [src/registre/, src/plan/plan-side.ts]
    banc: {}        # a resource without paths (`banc:` with no value is the same)
  ```
  The keys of the table are the declared names (`raf check`, `uses:`), with the same `RESOURCE_NAME` rule. A file is written in one form, list **or** table,
  never a list mixing names and tables; an older `raf` or `cadence` that reads the same file refuses the table, so switch a file to the table only to put paths in it.
  A path is relative to the root of the lot's repository and covers the file of that name and everything under it, segment by segment (`src/a` does not cover `src/ab.ts`).
  It is normalised before any use: `.` segments removed (`./src/x.ts`, `src/./x`), `//` reduced, trailing `/` removed (`src/registre/` and `src/registre` are
  the same), duplicates of one resource dropped. The same path, or the same file, may sit under two resources: a diff that touches it holds both.
  A malformed table is a reading error naming the file and the resource, never a silent resource without paths (`raf check` prints it, exit code 1, even when no open lot carries `uses:`):
  `<file> : resources mêle des noms et des tables : écrire soit une liste de noms, soit une table nom: { paths: [...] }`;
  `<file> : resources.<nom> : nom de ressource invalide (lettres minuscules, chiffres, - et _)`;
  `<file> : resources.<nom> : paths doit être une liste de chemins` (a string, a number, a list with a non-string, an entry that is neither empty nor a table);
  `<file> : resources.<nom> : clé inconnue « <clé> » (seule paths est connue)`;
  `<file> : resources.<nom> : chemin invalide « <chemin> » (relatif au dépôt, sans « .. », « \ » ni joker)` for an absolute path, a `..` segment, a backslash
  (`src\x`, `src\`), a glob character (`*`, `?`, `[`), an empty path, or a path empty after normalisation (`.`, `./`, `././`: it would cover the whole repository).
- **A title that cites a path (L671).** A lot whose title cites a path of such a resource (`docs/porte*.md`, `docs/porte.md:114`, `src/plan/plan-side.ts`: a word with a `/`, a file under a declared path, or a glob that covers one) gets that resource in its `uses:` at `raf add` (after the `--uses` given, no duplicate; not for a sub-task), and the pool counts it for a lot already in the plan, so two lots that name the same page play one after the other instead of the later one waiting, at its integration, for the older one (07-11: 113,6 min). A bare name without `/` (`gate.md`) cites nothing; the `tirables` line still reads `uses:` only.

## Where the plan is

The plan is resolved in this order: `--file`, then `RAF_FILE`, then the `plan:` key of `cadence.yaml`, then `.cadence/raf.yaml`.
The legacy `docs/plan/raf.yaml` is no longer read since 3.1.0 (L1040).

- `raf init` creates `.cadence/raf.yaml` and `.cadence/notes/` (with a `.gitkeep`, so git tracks the empty folder). It refuses
  when a plan already exists where it would create one, and next to a legacy `docs/plan/raf.yaml` (it names `cadence migrate`): it never
  creates a second plan beside it. With `plan: path` in `cadence.yaml`, or `--file`, the plan and nothing else is created there.
  The commit that follows `raf init` opens no « commit sans lot » gap (L377): the plan, `.cadence/notes/.gitkeep`, the
  `.playwright-mcp/` line of `.gitignore` and a `cadence.yaml` created in the same commit with only `plan:` and `porte:` keys are plan files, so such a commit is
  a plan-only commit for `raf check`, the hook and the tour. Any other file in it, another `.gitignore` line, a `deliver:` or `session:` key
  in a new `cadence.yaml` or a later edit of it keeps it a commit like any other.
- A project that still has `docs/plan/raf.yaml` (and no `.cadence/raf.yaml`) is **refused** since 3.1.0 (L1040; until then it was read,
  with the `git mv` to do on stderr): every command that loads the plan exits with `le plan est à l'ancien emplacement docs/plan/raf.yaml,
  qui n'est plus lu depuis 3.1.0 : cadence migrate le déplace vers .cadence/raf.yaml`. `raf migrate` moves it, with the readers of the path;
  `cadence lead tour` keeps the project and prints the refusal on its line. A path given by `--file`, `RAF_FILE` or `plan:` is read as given,
  that one included.
- When both files exist, `.cadence/raf.yaml` is read and a stderr warning says that `docs/plan/raf.yaml` is no longer read; nothing is
  written or deleted.
- `.cadence/` is versioned. Until 3.0.0 `cadence orchestrate` added `.cadence/runs/` (the state of the waves) and
  `.cadence/corrections.json` to `.git/info/exclude`; nothing adds them any more (L852), and a line an older version left
  there is harmless. `.cadence/plan-en-attente.yaml` is excluded at its first write.
- `raf gantt` writes `gantt.html` next to the plan, so `.cadence/gantt.html` by default.
- `cadence lead tour`, `session --all` and `cadence suivant` recognise a project by `.cadence/raf.yaml`, `docs/plan/raf.yaml` (to say it is
  refused) or a `cadence.yaml` with `plan:`.

## The subject of the plan commits: `plan.commit` (L343)

`cadence spec reseal` (the lot's note), `cadence deliver` (the lots marked delivered) and the other programs that commit the plan on their own
(the waves did too, until 3.0.0) write the subject `plan: <lot> <action>`, which a `commit-msg` hook
that enforces Conventional Commits (commitlint with `config-conventional`, husky) refuses: `plan` is not one of its types (GitHub issue #15). `plan.commit` in `cadence.yaml` sets the subject of **all** of them:

```yaml
plan:
  commit: 'chore({lot}): {action}'
```

- `raf done <lot>`, `raf ux <lot> "verdict"` and `raf review <lot> "verdict"` (L509) do not commit the plan (raf never does, see below) but print the command that would — the plan and the files `plan.onWrite` regenerated, so a published `plan.json` is never left behind — with this template: `{action}` is `terminé` (`verdict UX enregistré` for `ux`, `revue de code enregistrée` for `review`) and, outside a wave, the parenthesised or bracketed group holding `{vague}` is dropped (`chore(L12): terminé`). Without a template: `plan: L12 terminé`.
- `{lot}` is required (a commit must cite its lot); `{action}` is what was done (`démarré`, `revue de code enregistrée`, `revue de code notée`, `hypothèses de la fiche <sujet> notées`, `mineurs de la revue de <revue> notés`, `index de la maquette complété depuis maquette_ecran`, `test d'acceptation rescellé`: the tests and the reason are in the commit body, never in the subject);
  `{vague}` was the wave id: still accepted, it is dropped with the parenthesised or square-bracketed group that holds it, since no program
  commits in a wave any more. A word between braces that is none of these, an empty template or one on several lines is refused when the config is read.
- The template above gives `chore(L17): test d'acceptation rescellé` for a `spec reseal`.
- Absent, the subject is the one above, unchanged. The key needs `plan:` to be an object (`plan: .cadence/raf.yaml` as a plain path has nowhere to put it: write `plan: { path: …, commit: … }`).
- `cadence spec green` (L366) commits its `acceptation-<lot>.json` with the template too when there is one (`{action}` = `acceptation verte, vert: true posé par cadence spec green`); without one its subject stays `chore(<lot>): …`. The tests it reseals are listed in the commit body, never in the subject, which therefore does not grow with them.

## Moving the plan: `raf migrate`

`raf migrate [--dry-run] [--strict]` moves a legacy `docs/plan/raf.yaml` to `.cadence/raf.yaml` and updates what reads the old path, so the
« ancien emplacement » line stops appearing in every session. It is the one command that works on the files of the repository
rather than on the plan; it prints no legacy warning and never commits (review the result with `git status`, then commit).

- **The plan** moves with `git mv` (`mv` outside a git repository, or when git does not track the file), `.cadence/` created if needed.
- **The readers** are the files that cite `docs/plan/raf.yaml` — plan-data scripts, tests, CI workflows, skills, documentation: git's
  tracked and not-ignored files (the whole folder, without `.git` and `node_modules`, outside a repository). Every occurrence is
  rewritten to `.cadence/raf.yaml`. The history is not a reader and is left alone: `CHANGELOG*`, `*.ndjson` journals and `.cadence/`.
- **`--dry-run`** prints the move and every file it would touch, with its number of references, and changes nothing.
- **It refuses** (code 2, nothing moved or written), when the plan is about to move, while a reader is *not handled*: a file that cites `docs/plan` in a way a text
  replacement cannot follow — another file of the folder (`docs/plan/journal.ndjson`), the folder itself, a path built piece by piece
  (`join(root, 'docs', 'plan', 'raf.yaml')`, even split over several lines, `Path("docs") / "plan"`; reported at the line where it starts), a binary file, a text file that is not UTF-8 (rewriting it would alter its bytes), or a file over 2 MiB that cites the path (too big to rewrite; a big file that does not cite it is ignored). Without `--dry-run`, a refusal prints nothing on stdout: nothing is announced as done. Each one is listed as `file:line`. Fix it by hand and run the command again, or
  declare a file that cites the path without reading the plan (a fixture, a document about the old place) under `migrate.keep` in
  `cadence.yaml`: a list of paths or patterns (`*`, `**`, `?`, as `docs.sync`), whose matches are listed as left as they are. A document that names the legacy place next to the new one (a stability contract, a description of the fallback) belongs there too: a line citing both would otherwise be rewritten to cite `.cadence/raf.yaml` twice.
- **It refuses** when `docs/plan/raf.yaml` and `.cadence/raf.yaml` both exist, and when neither does.
- **`--strict`** (L999, L1004) refuses too (code 2, nothing written) while a test of the project still reads the gate's old key
  `orchestrate` in `cadence.yaml`: each one is listed as `file:line` and the line. Without it they are only named on stderr and the
  migration goes on. Whole comment lines are not counted; what a test file is and which lines count: [config](config.md#the-gate-key-porte-formerly-orchestrate).
- **It can be run again**: with the plan already at `.cadence/raf.yaml` (moved by hand, or by a first run that stopped), it only handles the
  readers that remain, and says `rien à migrer` when there is none.
- **A plan already in place never refuses for an unhandled reader** (L997): nothing moves, so a remaining mention of `docs/plan` cannot
  break — often it reads the plan of *another* repository (a dashboard reading `docs/plan/taches.yaml` of a sibling project, the test
  that fakes one). Such mentions are listed on stdout as left as they are, without `migrate.keep`; the readers of the exact old path are
  still rewritten, and the `orchestrate:` → `porte:` rename goes through. A longer name is not the folder of the plan: `docs/plans`,
  `docs/planning.md` are never readers.

```yaml
migrate:
  keep: [docs/specs/**, test/legacy-plan.test.ts]   # cite docs/plan/raf.yaml without reading the plan
```

## Detailed states: `plan.states` (L463)

A project that tracks more than `todo`, `doing`, `done` and `dropped` (« tested », « delivered », « blocked »…) declares its own states in `cadence.yaml`. The base status stays the four above — every gate of cadence (`raf done`, reviews, UX, `raf now`, the Gantt) reads only it — and each state names the base status it belongs to:

```yaml
plan:
  states: { a_faire: todo, en_cours: doing, bloque: doing, termine: done, livre: done, abandonne: dropped }
  transitions:                       # optional: without it nothing is guarded
    a_faire: [en_cours, bloque, abandonne]
    en_cours: [bloque, termine, abandonne]
    bloque: [en_cours, abandonne]
    termine: [livre]                 # a state with no entry is terminal once `transitions` is declared
  doneState: termine                 # what `raf done` sets (default: the first done state)
  deliveredState: livre              # what a green delivery sets on a finished lot (L469, see deliver.md); same checks as doneState
  blockedState: bloque               # `raf status <lot> --back` returns from it
```

`states` is an ordered object, state → base status, and must hold at least one `todo`, one `doing` and one `done` state. The state is written as `state:` right after `status:` (and `state_before:` while blocked). `deliveredState` is optional; the lot also carries `delivered: { date, sha }`, written by `cadence deliver` or by `raf done` after a delivery, kept by every rewrite of the plan, moved with the lot by `raf archive` and shown by `raf show` as `livré : <day> <sha7>` ([Delivered ≠ finished](deliver.md#delivered--finished-delivered-plandeliveredstate-and-blocks-l469)). `raf start`, `raf done`, `raf drop` and `raf todo` set the state of their status themselves (`doing` → the first `doing` state, `done` → `doneState`, …) and obey `plan.transitions` too — refused with the allowed states, `--force` passes (`raf todo`, the reopening, is not guarded). A lot with no `state:` (written before the declaration) is read in the default state of its status. `raf check` reports a `state:` that is not declared or whose base status contradicts `status:`. `raf show` prints `état :`. `plan.states` does not go with a plan held by another tool (`lots`, `fields`, `statuses`, `estimates`): its states are its own.

## Extension fields: `plan.extras` (L464)

A project that sorts its lots by something cadence does not know (a theme, an owner, the path of a sheet) declares the field in `cadence.yaml`, and cadence then keeps it, checks it and shows it:

```yaml
plan:
  extras:
    theme: { enum: [infra, ui, data] }   # only these values
    owner: { default: claude }           # what a lot without the key is read as
    fiche: {}                            # any non-empty text
```

- **Declaration.** A name is lowercase letters, digits and `_`, starting with a letter, and is not a key cadence uses on a lot (`status`, `estimate`, `after`, `notes`, `tasks`, `uses`, `repos`, `place`…). `enum` is a non-empty list of distinct texts; `default` is a non-empty text, one of the `enum` values when there is one. Anything else is refused, naming the key (`cadence.yaml : plan.extras.theme.color inconnu`). `plan.extras` is refused together with a plan kept by another tool (`plan.lots`, `plan.fields`…, read-only): cadence writes no field there.
- **On the lot.** The field is a plain key of the lot, a text (`theme: ui`). A key that is **not** declared is neither read nor checked, and stays in the file as written, as do the declared ones: every `raf` write (start, note, done, title, archive…) edits the lot in place.
- **`raf check`.** A declared field whose value is not a non-empty text or is outside `enum` is a `bad-field`: `L12 : theme « zzz » hors de enum (infra, ui, data)`. A lot without the key is fine; with a `default` it is read with the default (nothing is written to the file, so changing the `default` changes every lot that does not carry the key).
- **`raf add "title" --set theme=ui`** writes the key on the new lot (before `created:`); `--set` can be repeated, the value is cut at the first `=` (`--set fiche=docs/a=b.md`). Refused, with nothing written: a field that is not declared (the message lists the declared ones; without `plan.extras`, it says so), a value outside `enum`, `--set theme` or `--set theme=` without a value, the same field twice, and `--set` with `--parent` (a sub-task has no field).
- **`raf show`** prints one `field : value` line per field the lot carries or receives by default. **`raf list --json`** prints the lots (filtered by `--status`) as one JSON array with the fields of the lot under the names of the plan file (`docs_ok`, not `docsOk`; `problems`, the diagnostics of `raf check`, is not exported), the extension fields under `extras` (absent when the plan declares none or the lot has none). A field is set on an existing lot by editing the file; there is no `raf` command for it yet.

## Writing the plan from several sessions (L468)

Every write of the plan (`raf`, `cadence run`, `cadence deliver`, `config set`: one path, `Plan.save()`) is safe between processes:

- **A write lock**, `<plan>.lock` next to the plan (`.cadence/raf.yaml.lock`), created atomically and holding the pid and start time of its owner. Another session that writes meanwhile waits (30 s at most; `CADENCE_PLAN_LOCK_WAIT_MS` changes it) and then refuses, the plan untouched: `plan tenu par une autre session (pid 4242, depuis 2026-11-03T08:00:00.000Z) — écriture refusée après 30 s, plan inchangé ; relancer quand elle a fini (ou retirer <plan>.lock si plus aucun processus ne l'écrit)`. A lock whose owner is dead (or whose pid was reused by another process), or an unreadable lock file older than 5 s, is a stale lock: it is removed and the write goes on. The lock is released whatever happens to the write (including a failing `plan.onWrite`). When the lock itself cannot be created, for any reason other than one already there (the plan's folder not writable, a read-only or full file system, or one without hard links such as vfat or exFAT), the write is refused in words, the plan untouched: `pose du verrou du plan refusée (EACCES, …) — plan inchangé ; le dossier du plan doit être inscriptible et accepter les liens physiques (<plan>.lock)`. A plan kept by another tool (read-only) takes no lock.
- **No overwriting of a change you have not read**: `save()` compares the plan on disk, and each year file (`.cadence/archive/<year>.yaml`) it is about to rewrite, with what the process read (or wrote last). A `raf note`/`review`/`docs-ok` on an archived lot touches only its year file, so the year files are compared too. If another session changed it in between, the write is refused (`plan modifié par une autre session depuis sa lecture — écriture refusée, son changement est gardé ; relancer la commande pour repartir du plan à jour`) instead of replacing the file with a stale copy: nothing is lost, rerun the command.
- **Not covered**: committing the plan. cadence does not commit the plan from `raf` (by design); a project that wants it commits it itself, outside `plan.onWrite` (a failing `git add` on `index.lock` there would refuse the write). A command run by `plan.onWrite` must not write the plan itself: it would wait for the lock its parent holds.
- Add `*.lock` of the plan to `.gitignore` if sessions may be killed mid-write; the leftover file is removed by the next write.

## Plan file

```yaml
version: 1
project: my-app
prefix: L
since: 2026-09-28     # commits before this date are not audited
ignore: ['^chore\(batch\):']   # optional: subjects of automated commits, neither audited nor counted for a lot
lots:
  - id: L1
    title: Monthly dedup on merge
    status: doing        # todo | doing | done | dropped
    estimate: 2          # working days
    quickwin: false
    visible: true        # user-facing: a news entry is expected when done
    goal: Dedup on merge, bank line kept   # optional (L258): the objective when the title is stale, shown by `raf show`
    cas: ["two sources: bank line kept"]   # optional (L1044): finite acceptance cases, before the code of an open criterion
    after: [L0]
    apres: L5            # optional (L1018): drawable once L5 is closed (or a day: 2026-12-05), then drawn first
    drawable: false      # optional (L1097), written by hand: neither `cadence suivant` nor the engine draws the lot; absent or true: drawable
    planned: { from: 2026-10-05, to: 2026-10-07 }   # optional (L466): planned window, set by `raf plan`
    gate: { count: 8, spec: true }   # optional: not before 8 lots with `spec: true` are done (or `screen: page`)
    created: 2026-09-28
    started: 2026-09-29
    notes:
      - { date: 2026-09-29, text: "keep the bank line when both sources exist" }
    tasks:
      - { id: t1, title: write the migration, status: done }
```

## A plan elsewhere, or in another format

`cadence.yaml`, at the repository root, can say where the plan is. The short form keeps raf's own
format, and the plan stays writable:

```yaml
plan: planning/todo.yaml
```

A relative `plan:` path is read from the repository root, whatever folder you run `raf` from; `--file` and `RAF_FILE` are read from the current folder.

A project that publishes its plan (a JSON generated from it and committed with it)
declares that file, so a commit touching only the plan and its published copy is
plan upkeep; the plan keeps raf's format and stays writable:

```yaml
plan:
  files: [frontend/public/plan-data/plan.json]
```

### Free identifiers and flat sub-lots (`plan.idPattern`, L465)

A plan that keeps raf's format can use identifiers of its own (`AB-1.2`, `X3.4`, `E-GL5`) next to the generated `L<n>`.
The project declares their shape in `cadence.yaml`, as a regular expression **without anchors** (raf anchors it):

```yaml
plan:
  idPattern: '[A-Z]{1,3}-?\d+(?:\.\d+)*'
```

- The key is refused at read time when it is not a text, is empty, starts with `^` or ends with `$`, accepts the empty identifier, is not a valid expression, or uses the reserved group names `id` and `sub`; the error names `plan.idPattern`.
- `raf add "title" --id AB-1.2` writes that identifier. It must match the pattern in full, contain no `/` (reserved to sub-tasks) and not exist yet, archived lots included. Without `--id`, ids stay `<prefix><n+1>`, whatever the free ids in the plan. An id already taken is refused, never renumbered: the refusal names the next free id (`identifiant déjà pris : L75 — prochain id libre : L76`), and so does the refusal of `--id L75` in a plan without `plan.idPattern` (L828).
- `raf add "title" --id AB-1.2 --under AB-1` writes `parent: AB-1` on the lot: a sub-lot **laid flat** in `lots:`, whose id does not start with its parent's. It keeps its own dates, notes, estimate and status; `raf check` counts its commits for the idleness of a parent in progress.
- Commit messages: with the key, the ids cited in a message are `<prefix>\d+` **or** the pattern, point and digits included (`AB-1.2`, not `AB-1`), with an optional sub-id after a slash: `X7/t2` is the sub-task `t2` of `X7`; any other sub-id (`X7/t1-fusion`) cites the lot `X7`. An id is not read inside a word, after a `/`, or when followed by a dot and a word character (`X3.x`); a closing dot (« see X3. ») is fine. A `<prefix>\d+` id keeps the guard it has without the key (`feat(L3-L5)` cites L3 and L5, `release-L3` cites L3); an id that comes from the pattern is stricter and is not read after a `-` or a `.`, nor before a `-` (`AB-1-x`). So `raf commits`, the review gate and `raf check` see the work of lots with free ids. Without the key nothing changes: only `<prefix>\d+` and `/t<n>` are recognised.
- `raf estimate <id> <days>` is the command that changes the estimate of an existing lot.
- A `parent:` written by hand that is not a text is ignored and reported among the lot's problems; an unknown parent is not checked.

### Regenerate the published copy on every write (`plan.onWrite`, L346)

Declaring the published file is not enough when it is generated: a hand-regenerated
`plan.json` that drifts from the plan (a flag forgotten) turns the project's
« published plan up to date » check red. `plan.onWrite` makes the program run the
generator itself, after **every** write of the plan:

```yaml
plan:
  onWrite: { command: npm run plan, files: [frontend/public/plan-data/plan.json] }
```

Optional `onFailure: refuse | warn` (L471, default `refuse`) says what a failing command does to the write — see below.

- After `raf archive` (L396) the command sees only the file `.cadence/raf.yaml`: the generator must read `.cadence/archive/*.yaml` (key `lots`) too, or the published copy loses the archived lots; `raf archive` warns of it on stderr. `raf` itself needs nothing: its loaded plan already presents the archived lots.
- `command` runs through `sh -c` at the repository root (the folder of `cadence.yaml`, whatever folder `raf` is run from), with a
  2-minute limit. It runs after `raf add|start|done|drop|todo|note|title|uses|public|screen|visible|spec|ux|review|ignore|docs-ok`
  (start of the lot, notes of the review and of the sheet, review recorded), after the plan note of `cadence spec reseal`, after `cadence deliver` opens an article lot, and after the config lot
  of `cadence config set --all`. There is one code path for all of them, so a new command that writes the plan gets it for free.
- `files` (optional list of files, relative to the repository, never outside it; a folder is refused with `plan.onWrite.files « <path> » est un dossier`) are the files the command produces. They are **kept with the plan**, like `plan.files`: a commit that touches only
  them and the plan is plan upkeep, and they go **in the same commit as the plan** everywhere the program commits the plan (`cadence config set`, `cadence spec reseal`, the
  `hook.autostart: start` pre-commit). A produced file that is not tracked yet is added. `raf` itself never commits: for its commands, `git add` the plan and the produced files together.
- A command that fails (non-zero code, cannot start, time limit) **refuses the write**: the plan and the declared files are put back as they were, the command stops with
  `plan.onWrite en échec (<command>, code 7) : <reason> — écriture refusée, plan inchangé`, where the reason is one line: the first `Error: …` line of the command's error output (a Node script that throws prints the file, the faulty line, then the reason, then the stack: the reason is what shows, e.g. `titre public … non conforme (93 caractères > 80)`, L429), else the first line of its error output, else of its standard output (until 3.0.0, a wave also handed the lot back with that message). With `hook.autostart: start`, the pre-commit hook says `démarrage automatique refusé : plan.onWrite en échec …`, the lot stays todo and the commit goes through without the plan (never the « raf start fait par le hook » line).
  **`onFailure: warn`** (L471) lets the write through when the command fails (non-zero code, cannot start, time limit), for a mirror that may be unreachable (an API call over the network): the plan stays written, the command exits 0 and stderr says `raf: plan.onWrite en échec (<command>, code 7) : <reason> — plan écrit quand même (plan.onWrite.onFailure: warn), la copie publiée n'est pas à jour`. Only the declared `files` are put back as they were (a failed command may have half-written them) — never the plan or its archives, even declared by mistake; the plan is the reference for the next write. Any other value is refused when `cadence.yaml` is read (`plan.onWrite.onFailure doit être refuse ou warn`). `refuse` (or no key) is the behaviour above. Rerun the generator by hand once the mirror is back: nothing replays it.
  `cadence spec reseal` commits the reseal before writing its note: if `plan.onWrite` then fails, the error says `le rescellé a eu lieu (commit <sha>) mais la note du lot n’a pas été écrite` (exit 2, plan unchanged); running the command again answers « rien à resceller », so add the note by hand with `raf note` once the generator works.
  A command that succeeds without producing a declared file (a wrong path in `files`) does not refuse the write, but says `raf: plan.onWrite a réussi mais le fichier déclaré est absent : <path>` on stderr — the file it really wrote would otherwise stay out of the plan's commit.
  A command that writes a file **not listed** in `files` (an incomplete declaration, L436) does not escape the commit either: `raf` compares the files git sees as modified before and after the command, so the `git add` / `git commit` it prints and the pre-commit hook's staging include what the command really changed, and stderr says `raf: plan.onWrite a écrit <path>, absent de plan.onWrite.files — l'ajouter dans cadence.yaml`. A file the lead had already modified and the command did not touch is not cited; a failed command cites nothing (the write is refused). The list lives for the process that wrote the plan, so declare the file to have it cited everywhere (deliver, `cadence run`).
- A read-only plan (kept by another tool) never runs the command: the project's tool owns the write.

Until the file is declared, such a commit is reported as a "commit without a
lot" when it cites none, and counts as work on the lots it cites.

### Generated files outside the plan's writes (`plan.generated`, L974)

Some files are regenerated after the code review verdict without being written by `plan.onWrite`: the published News
(`cadence news build --out …`, a folder) and a plan copy produced by hand. Declare them, files or folders, relative to the repository:

```yaml
plan:
  generated: [frontend/public/nouveautes-data, frontend/public/plan-data]
```

A folder covers everything below it (`frontend/public/plan-data-v2/` is not covered). A commit whose every file is the plan, `.cadence/`,
a `plan.onWrite` output or a `plan.generated` path is a plan-side commit (L784): the pre-push hook does not count it as an unreviewed commit of the lot
its subject cites, it keeps the gate verdict of its parent, and `cadence deliver --sha` does not hold it back. One other file is enough to count it as
work. Like `plan.onWrite.files`, the key is read in the `cadence.yaml` of the judged commit, never in the working tree: declaring a path afterwards
does not clear older commits. A path outside the repository, or the repository itself, is refused when `cadence.yaml` is read
(`plan.generated « ../x » est hors du dépôt ou en est la racine`). Lived on 30-11 in finance-tracker: L203 and L204, push refused twice for a commit
of `nouveautes-data` and `plan-data` alone, verdict written again by hand.

### Regenerate the derived files (`plan.regenerate`, L868)

`plan.files` and `plan.generated` say which files come from the plan, not how to rebuild them. `plan.regenerate` names the command
that does, run through `sh -c` at the repository root with a 2-minute limit:

```yaml
plan:
  files: [frontend/public/plan-data/plan.json]
  generated: [frontend/public/nouveautes-data]
  regenerate: npm run plan-data && npm run news
```

- `cadence deliver` runs it after writing `delivered:` (and after opening or noting an article lot), then commits the plan with every derived file git
  sees modified or new: `plan.files`, the outputs of `plan.onWrite`, and what lies under `plan.generated`. Lived on 02-12 (ol-companion L278): the plan
  marked delivered left `plan-data/plan.json` and `nouveautes-data/*.json` stale, the lead's plan commit forgot them and the gate turned red twice.
- The line names what leaves with the plan: `(plan commité <sha7> avec <derived files>)`.
- When deliver does not commit (the plan or any derived file, a file under `plan.generated` included, was already modified or new before it wrote the
  plan, or the commit is refused), nothing is committed and its line names the files you had already changed, then ends with the command that commits
  everything together: `… à commiter avec vos modifications (<your files>) — git add -- .cadence/raf.yaml <derived files> && git commit -m '…' -- …`.
- A failing command is said on stderr, `deliver : plan.regenerate en échec (<command>, code 1) : <reason> — fichiers dérivés du plan laissés tels quels,
  à régénérer avant le commit du plan`; the delivery and the plan commit go on.
- `cadence run` replays it at integration, after `plan.onWrite`, when the only uncommitted files of the main tree that the run also changes are
  produced by a command (`plan.onWrite.files`, `plan.generated`) ([cadence run](v2/2026-11-09-cadence-run.md)). A file of `plan.files` alone (a journal)
  keeps the refusal: no command rebuilds it, and resetting it would drop the lines you added without committing.
- `raf` runs it after **every** write of the plan (L991: `add`, `public`, `note`, `start`, `done`, `ux`, `review`, `archive`… not the pre-commit hook),
  after `plan.onWrite`. Lived on 01-12 (ol-companion): `raf add` then `raf public L276` left `plan.json` (in `plan.files`) stale, as only the
  command printed by `raf done` regenerated it; the gate turned red twice. A failing command never refuses the write: stderr says
  `raf: plan.regenerate en échec (<command>, code 3) : <reason> — plan écrit, fichiers dérivés du plan laissés tels quels, à régénérer avant le
  commit du plan`, and the printed commit command runs `plan.regenerate` first. Otherwise the commit command that every write prints when a
  derived file is modified names the regenerated files, `plan.generated` ones included ([see above](#a-derived-file-left-out-of-the-commit-l939)).
- Anything but a non-empty text is refused when `cadence.yaml` is read: `plan.regenerate doit être une commande`.

A project that already keeps its plan with its own tool is read **without migrating it**: describe
the file, and `raf now`, `raf list`, `raf commits`, `raf check`, `raf gantt` and
`cadence session start|close` work on it. Such a plan is **read-only** —
`raf add|start|done|note|ux|review` refuse and leave the file to the project's tool, and the two
review gates do not apply to it (a `uxSince` or `reviewSince` written in it is ignored).
One acknowledgement is kept outside the plan so it works here too: `raf docs-ok <lot> --reason "…"`
writes `.cadence/docs-ok.yaml` (next to `cadence.yaml`, one line `L12: { date: 2026-10-27, reason: … }` per lot),
never the plan; commit that file. `raf check`, `raf show`, `cadence lead tour` and `cadence suivant` read it
(an entry without a reason acknowledges nothing, an unreadable file is an error that names it) (L386).

```yaml
plan:
  path: docs/plan/taches.yaml
  project: my-app               # what the file does not say itself: project, since, ignore
  since: 2026-10-02
  ignore: ['^plan: ']
  files: [docs/plan/journal.ndjson]   # kept with the plan: a commit touching only these is a plan commit
  lots: taches                  # root key holding the list (default: lots)
  fields:                       # raf field: key in the file (a list = first one present)
    title: titre
    public: titre_public        # the lot's title for the public; read when it is text, else ignored
    screen: ecran               # page, component or journey; only on a visible lot (only `page` enters the full spec step; `component` and `journey`, if visible and above 0.1 day, the light mockup; no `screen:` on a visible lot: a fix, implemented with before/after captures and a UX review of the diff only, L633)
    spec: fiche                 # true or false: the lot changes a behaviour
    status: etat
    estimate: effort
    created: cree_le
    started: demarre_le
    finished: [livre_le, ferme_le]
    notes: note
    repos: depots               # the lot's neighbouring repositories (a list of paths and/or { path, cite }, or one of them)
    parent: parent
  add: 'mytool add {title}'      # optional: the command that creates a lot here (L342: `cadence config set --all` uses it; {title} is replaced by the quoted title)
  commit: 'chore({lot}): {action}'   # optional (L343): the subject of the plan commits cadence writes — see « The subject of the plan commits » below
  statuses:                     # raf status: their states
    todo: [prevu, specifie]
    doing: [en_cours, teste]
    done: [deploye, valide]
    dropped: caduc
  estimates: { S: 0.5, M: 1, L: 3 }   # their effort labels, in working days
```

- Fields: `id`, `title`, `status`, `estimate`, `quickwin`, `visible`, `screen`, `spec`, `public`, `every`, `last`, `after`, `created`, `started`,
  `finished`, `notes`, `repos`, `parent`, `gate`, `goal` (L258: the objective that replaces a stale title), `cas` (L1044: the acceptance cases of an open criterion); one left out is read under its own name. A timestamp counts for
  its day; a note written as plain text is one note.
- `gate` (L219) is a drawing condition added to `after`: `gate: { count: N, spec: true }` or `gate: { count: N, screen: page }` (N an integer ≥ 1, one criterion). It is written by hand in the plan (no `raf add` option). The count is the number of `done` lots of the same plan that carry the criterion (`todo`, `doing`, `dropped` lots and sub-tasks do not count; a recurring lot counts once a first pass is done). Until the count reaches N, a `todo` lot is *waiting*, never *ready*: `raf now` lists it on a line `en attente de condition de tirage : L190 (2/8 lots spec: true faits)` (the existing `en attente de dépendances : …` line stays for lots waiting on `after`), `cadence session start` adds an `En attente` section (nothing when no lot is gated) and leaves the lot out of `À suivre` and of the proposals, `cadence lead tour` skips it for `prochain` and adds `attend L190` to the project's line (and `waiting` to `--json`, only when a lot waits), and `raf show` prints `gate : 8 lots spec: true faits`. Once the count is reached the lot is ready like any other (the field stays in the plan); a lot already `doing` is not refused for its condition. A malformed `gate` is reported by `raf check` (`gate invalide : …`) and the lot is never drawable. A plan without `gate` behaves exactly as before; `after` read by the Gantt scheduling is unchanged.
- `spec` is the exception to « a left-out field is read under its own name »: a read-only plan's `spec:` is often the path of a spec document, so it is read only when `plan.fields.spec` maps it, and then only `true` counts (any other value is neither an error nor a spec step). Natively, `spec:` stays `true` or `false` (L198), or `revue` (L650). Consequence for a `gate: { count: N, spec: true }` in a read-only plan: it counts only lots whose `spec` is mapped by `plan.fields.spec`; without that mapping the count stays 0 and the lot waits for good, with no `raf check` problem. `gate: { count: N, screen: page }` has no such condition.
- `deliveredStatuses` (L530) is a key of `plan:` next to `statuses`: `deliveredStatuses: [deploye, valide]` (a state, or a list) names the states of the tool's own file that mean « delivered », for the lots it passes to those states outside `cadence deliver` (`livrer.sh`, a hand-made GitOps bump). It is read **before** the translation into raf's statuses, so two states that both map to `done` can differ here. List **every** state a deployed lot can reach: when the tool's own transitions make one of them follow the other (maritime's `raf.py`: `valide` comes only after `deploye`, once the deployment is checked in production), leaving the later one out puts a deployed lot back among the « clos non livrés » the day it is validated. A closed lot in one of those states is delivered (`lot.delivered`, dated on its `finished` day, with no sha); the HUD panel of the lots (`Dernière livraison par projet`) then no longer counts it as « clos non livré ». Each listed state must be a key of `plan.statuses` (an unknown one is refused when `cadence.yaml` is read). `raf import --from-config` does not copy it: the native plan carries `delivered:` per lot only when `cadence deliver` writes it.
- `integratedStatuses` (L1329) is written like `deliveredStatuses`: `integratedStatuses: [teste]` names the states of the tool's own file that mean « its work is on the main branch », while `plan.statuses` still translates them to `doing` (maritime's `teste`: integrated, not yet delivered). The machine room then no longer shows a stopped run of such a lot as « bloqué » ([decided lots](salle.md#decided-lots)). A sub-task reads its own state, not its parent's. It changes no count: the lot stays open, and is not delivered. Each listed state must be a key of `plan.statuses`; without the key, the room only has the `INTÉGRÉ` lines of its sources.
- `parent`: an entry `B33/t1-fusion` whose parent is `B33` becomes the sub-task `t1-fusion` of `B33`.
- Ids need no prefix: a commit belongs to a lot when its subject cites one of the plan's ids as a
  whole word (`E-A2`, `NC2.4`, `B33/t1-fusion`).
  An id that is not in the plan cannot be told from ordinary text: such a commit counts as
  "without a lot", never as an unknown reference.
- A state missing from `statuses`, or an effort label missing from `estimates`, is reported by
  `raf check`.

### Importing a plan from another format (`raf import`, L472)

A project that keeps its plan in another format (`plan.lots`, `plan.fields`, `plan.statuses`, `plan.estimates`) can move to raf's own format without losing anything, and move back. The original file is never rewritten by `--from-config`, so the move is one commit that `git revert` undoes.

```sh
raf import --from-config --out tmp/native.yaml --verify    # a throwaway copy first
raf import --from-config --verify                          # then .cadence/raf.yaml
```

`--from-config` reads the plan `cadence.yaml` describes and writes raf's format, entry by entry and in the same order:

- every mapped field is written under its raf name; the original state is kept as `state:` next to the translated `status:` (so `teste` and `code`, both `doing`, stay apart); an effort label is written in days with the label kept as `estimate_label:`; a lone note text becomes a dated note (today's date — raf has no note without a date); what the way back could not find alone — the alias an entry used (`ferme_le` rather than the first one, `livre_le`), a full timestamp, a note kept as a text, a numeric id, a scalar `after:` — is kept per field under `origin:` (`key:`, and `value:` with the `native:` value it stood for), so that the way back writes it as it was while the native value is unchanged;
- an entry with a `parent` stays a flat sub-lot with `parent:` (dates, notes and effort kept), it is not folded into a sub-task;
- the keys the format does not map (`theme`, `prevu`, `sha_livre`…) are copied as they are, value included. One that carries a name raf's own format reads (`spec`, `planned`, `uses`, `state`…) is **refused**, by lot and key, instead of changing meaning: map it in `plan.fields` or keep it under another name with `--rename spec=fiche` (repeatable);
- it refuses, naming each lot, what raf could not keep: a state with no match, an unreadable effort (`0`), a duplicated identifier, a problem of reading, and any entry whose write back would differ from the original.

The result is checked before anything is written, with or without `--verify`: each native entry is translated back to the original format and compared with the original strictly: the key that carries each field and its value, exactly (an alias, a timestamp, a note or an id in another form is a loss); then the native text is re-read as raf would read it and compared with what raf reads from the original (a `spec:` mapped to a document path reads as a step at the origin but is a `raf check` problem natively: `import refusé`, nothing written), and replayed in the inverse direction once more. `--verify` goes one step further and re-reads the file it wrote, the same way; `--dry-run` stops before writing. The command prints `N lots importés` (`sans perte` once verified); with free identifiers it also reminds you to declare [`plan.idPattern`](#free-identifiers-and-flat-sub-lots-planidpattern-l465).

`--to-config` is the way back, for a plan that has been written in raf's format since: it rewrites, from `.cadence/raf.yaml` (`--from` to name another), the original file (`--out`, default the `plan:` path of the description; `--force` to replace an existing file, whose other root keys are kept and only the lots list is replaced). States go back to the original ones (the kept `state:` while it still carries the lot's status, otherwise the first state of `plan.statuses` that does — a `raf done` in raf's format comes back `termine`), efforts to labels (`estimate_label:`, else the label that carries the same days, else the number), mapped fields under the key and in the form the original gave them (`origin:`) while their native value is unchanged, otherwise under the key they had (first alias of `plan.fields` for a field written in raf's format) and in the form `plan.fields` implies, and every key that raf's format holds and the original does not (`planned:`, `delivered:`, `uses:`) is written as it is. A sub-task added in raf's format (`tasks:`, `raf add --parent AB-1`) is not written nested — the original format declares `parent:` and its sub-lots are flat entries — but as a flat entry `AB-1/t1` with the sub-task's title, its status as a state of the format and `parent: AB-1`, right after its lot: the read-only reader folds it back into a sub-task of `AB-1` (`raf list --json` shows it under `tasks`). A status no state of the format carries (a lot's or a sub-task's), and a plan with archived lots (`raf archive`), are refused. Two entries with the same identifier are refused too, with exit code 2 and no file written — a native sub-task whose flat id `<lot>/t<n>` is already that of a flat sub-lot from the original (`AB-1/t1` imported, then `raf add --parent AB-1` creates `t1`) — with the same message as `--from-config`, naming both entries (`AB-1/t1 : identifiant en double (deux entrées : le lot AB-1/t1, la tâche t1 de AB-1)`); nothing is renamed for you.

Once the project has switched, `cadence.yaml` no longer describes the old plan; keep that description in a file of its own and name it for the way back: `raf import --to-config --config cadence-origine.yaml`.

#### The event journal (`plan.journal`, L582)

The other tool may also keep an append-only event journal (one JSON object per line: `cree`, `demarre`, `etat`, `note`, `livre`, `ferme`…). `plan.journal` in `cadence.yaml` declares its format, and `--to-config` then brings it up to date in the same run as the plan:

```yaml
plan:
  journal:
    path: docs/plan/journal.ndjson        # from the repository root; default journal.ndjson
    keys: { at: at, task: task, type: type, message: message, sha: sha }   # all optional; the names shown are the defaults, `sha` is written only when declared
    types: { created: cree, started: demarre, state: etat, note: note, closed: ferme, delivered: livre }   # required; a fact with no type is not written
    extra: { source: retour }              # constant keys added to every written line (e.g. `sha: null`)
```

`plan.journal` is read by `raf import --to-config` only (which already refuses a `cadence.yaml` without a plan of another format); a missing `types`, an unknown key, an unknown type, a `path` that is not a path, or an `extra` constant named like a base key (`at`, `task`, `type`, `message`, and `sha` when declared — it would overwrite it on every line) is refused by name.

The journal is append-only: `--to-config` never reads the existing lines back to rewrite them (a line holding a byte that is not UTF-8 stays as it is) and appends to the end of the file, after them, the facts of the raf-format plan the journal does not hold yet — never twice, so playing the command again adds nothing (`journal.ndjson : aucun événement à ajouter`):

- `created` / `started` — a lot with a `created:` / `started:` day and no event of that type for it (message = the title / empty; dated with the exact timestamp the original plan file held (`origin.<field>.value`, same day, native value unchanged) and at midnight UTC of that day without it);
- `note` — each dated note whose text the journal does not hold for that lot (dated at its day);
- `closed` — a `dropped` lot with no such event (dated with the original timestamp of its `finished:` day when the plan holds one, at midnight UTC of that day without it, now when it has no `finished:`);
- `delivered` — a lot with `delivered: { date, sha }` and no such event (with `keys.sha` declared, none carrying that sha), the sha under the declared key;
- `state` — a lot whose state changed since the plan file being replaced (`--out`, `--force`): message = the new state, dated now, unless the journal's last `state` event for that lot already says it (a state that comes back is written again). It needs that previous file; a lot that is new there, or a `dropped` one when `closed` is declared, gets no `state` event.

Sub-tasks added in raf's format (`tasks:`) carry no date and write no event. The journal is read before anything is written: a line that is not JSON, or has no task or type, is refused with its number (`journal.ndjson : ligne 3 illisible`), and neither the plan nor the journal is written. The journal is then written *before* the plan: a journal that cannot be written (read-only file, full disk) refuses the command by name (`journal.ndjson : impossible d'écrire le journal (…) — le plan n'a pas été réécrit`, exit 2) and leaves the plan file as it was, so that playing the command again still finds the same state changes; written the other way round, a `state` event would be lost for good, since it is read from the plan file being replaced. `--dry-run` counts the events (`N événements à ajouter — rien n'est écrit`) and writes nothing; a missing journal is created with its folders. The journal is the project's, not the plan's: it is appended to whatever `--out` is, so a scratch `--out` run without `--dry-run` writes the real journal (the facts it holds are then never written twice). Without `plan.journal` the command leaves the journal as it is and says so (`journal.ndjson inchangé : plan.journal n'est pas déclaré`). `--from-config` never touches the journal.

Not covered: a commit message that cites a flat sub-lot id with a slash (`AB-1/t1-fusion`), which still reads as a precision on `AB-1` (see `plan.idPattern`).

## Gantt scheduling

One lane of work. Finished lots use their real dates (or their commits' dates);
lots in progress run until `max(start + estimate, today)`; lots to do follow in
file order, after their dependencies, on working days. A lot to do that carries a planned window
([below](#planned-window-planned-raf-plan-l466)) takes its bounds instead, and the lots without a window
queue as before; a lot that follows it starts after its end.

## Planned window: `planned:`, `raf plan` (L466)

A lot (or a flat sub-lot) can say **when** it is planned, apart from how long it takes: `planned: { from: 2026-11-03, to: 2026-11-05 }`
in the plan file (native plans only; a plan kept by another tool is read-only and has no window).

- **Reading.** Both keys are calendar days (`AAAA-MM-JJ`, `2026-02-30` is refused), `from` ≤ `to`, no other key. Any other form is a problem of the lot, reported by `raf check` as an error (`✗ L1 : planned : …`), and the lot has no window.
- **Inheritance.** A sub-lot (`parent:`, [free identifiers](#free-identifiers-and-flat-sub-lots-planidpattern-l465)) without a window of its own has the one of its nearest ancestor that has one; `raf show` says `prévu : 2026-11-03..2026-11-05 (hérité de L1)`. An unknown parent, or parents in a loop, give nothing.
- **`raf plan <lot> J1..J2`** sets or replaces the window of a lot of any status, archived included (a single day `J` is the window of one day); `raf plan <lot> --clear` removes it. Refused: an unknown lot, a sub-task (`L1/t1`), a malformed or reversed window, a read-only plan. Like every write of the plan it is not committed.
- **`raf add "title" --planned J1..J2`** writes the window with the lot (refused on a sub-task, `--parent`).
- **`plan.requirePlanned: true`** in `cadence.yaml` (a boolean; refused with a plan kept by another tool) makes `raf add` refuse a lot with no window — its own `--planned`, or one inherited through `--under` from a parent that has one. A recurring lot (`--every`) is exempt. Without the key, nothing is required. Only `raf add` checks it: `cadence config set … --all` and the lots the program opens itself (the « article à rafraîchir » lot) carry no window and are not refused.
- **`raf plan --propose [--per-day n] [--from J]`** prints a window for every lot `todo` that has none (own or inherited), recurring lots excepted, and writes nothing. The lots are laid on one lane of **working days** starting at `--from` (today by default; a Saturday starts on the Monday); `--per-day n` days of estimate fit in one working day (1 by default, 0.01 at least, `0.5` doubles every duration, `2` fits two one-day lots in a day). Ready lots come first: a lot that waits for another lot still to be placed (`after:`) comes after it, then the plan order; a sub-lot with no window whose parent is also to be placed gets none of its own (it inherits the parent's once written, so `raf check` finds nothing outside); a lot that follows a lot already planned starts the working day after its end (a window already past delays nobody). The windows already written are not counted as load: the proposal is a starting point. **`--apply`** writes them all in one plan write and prints the one `git add … && git commit …` command that commits them (action `N fenêtre(s) prévue(s) posée(s)`, `plan.commit` template): raf never commits the plan itself. Played again, `--propose` finds nothing (`rien à proposer`). `--apply`, `--per-day` and `--from` without `--propose` are refused, and so is a lot name with `--propose`.
- **`raf check`** warns (`⚠`, exit code unchanged) when a sub-lot's own window is not inside the one of its parent (`AB-1 : fenêtre prévue … hors de celle de L1 (…)`).
- **`session start`** has a « Fenêtres prévues » section for the lots `todo` or `doing` (recurring excepted) — first the late ones (`en retard de 3 j (prévu jusqu'au …)`, the longest first), then the lots `todo` whose window began (`devait démarrer le …`), then the deadlines of the next 7 days (`échéance aujourd'hui`, `échéance dans 3 j`); nothing when no lot is concerned.
- **`raf gantt`** draws a lot `todo` with a window between its bounds (tooltip « fenêtre prévue »). A lot `doing`, `done` or `dropped` keeps its real dates.
- **`raf list --json`** exports the window under the file's key `planned`.
