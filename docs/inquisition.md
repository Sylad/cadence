# The inquisition (`cadence inquisition`)

`cadence inquisition` (L1363) judges a way of working on measured facts. It is part of cadence and depends on no conversation,
notification or session setting: a timer runs it, a fresh session judges, a versioned file keeps the sentences.

```text
 run states · delivery journals · engine journal · refusal journal · plans · requests register
                                      │  read only, no model
                                      ▼
                          ┌──────────────────────┐
                          │  inquisition faits   │  closed balance of the minutes of each lot,
                          └──────────┬───────────┘  refusals, repeated failures, requests, served code
                                     │
      timer ──► inquisition guet ────┤  a new cause over its threshold, or a new refusal
      by hand ► inquisition juger ───┤
                                     ▼
                          ┌──────────────────────┐  fresh claude session, read only (Read, Grep, Glob),
                          │       the judge      │  no hook, memory, CLAUDE.md, plugin or variable of the
                          └──────────┬───────────┘  caller's session ; retried once ; cost noted
                                     │  sentences + decisions (JSON)
                                     ▼
                          ┌──────────────────────┐
                          │ register (versioned) │   ouverte ──control returns 0──► expiée ──judge──► purgée
                          │ .cadence/            │      │ judge                       │ judge
                          │   inquisition.json   │      ▼                             ▼
                          └──────────────────────┘    levée                    levée, or back to ouverte
                                                      purgée or levée ──judge: the fault is back──► ouverte
```

| Command | What it does | Writes |
| --- | --- | --- |
| `cadence inquisition faits [folder] [--since date] [--depth n] [--json]` | the facts, with no model | nothing |
| `cadence inquisition juger [folder] [--since date] [--depth n]` | plays the controls, then one pass of the judge | register, pass journal |
| `cadence inquisition guet [folder] [--depth n]` | one pass of the watch, for a timer: calls the judge only for something new | register, pass journal, what the judge has seen |
| `cadence inquisition registre [folder] [--json]` | lists the sentences | nothing |
| `cadence inquisition expier <I-n> [folder]` | plays the control of one open sentence | register |

`folder` defaults to the current directory: a project, or a parent folder whose projects are read down to `--depth` (default: `lead.depth`).
`--since` is an ISO date, `2026-10-10` or `2026-10-10T18:31Z` (default: 7 days ago). Exit code: 0; 1 when the judge was called and gave
no judgment; 2 for a malformed call, a folder that does not exist, or a missing or malformed key. A message that advises a command
writes it with the folder (`cadence inquisition juger /path/to/folder`), so it can be replayed from anywhere.

## The `inquisition:` key

Without the key nothing changes: nothing is judged, written or journaled. `faits` reads anyway (it writes nothing); `juger`,
`registre` and `expier` refuse and name the remedy (`ajouter « inquisition: on » au cadence.yaml du dossier à juger`); `guet` says
`rien à guetter` and exits 0, so a timer installed before the key stays quiet.

The key is read in the nearest `cadence.yaml` that declares it, from the folder up through its parents (like
[`moteur:`](moteur.md#the-moteur-key)); `inquisition: off` in a nearer file turns it off for that folder. The folder of that file is the
**root** of the inquisition: the register lives there, the judge reads there, the controls are played there.

```yaml
inquisition: on               # the defaults below; or a table:
inquisition:
  registre: .cadence/inquisition.json   # the register, a path under the folder of this cadence.yaml
  seuils:                     # minutes of one cause on one lot above which the watch calls the judge
    session: 240              # causes: session, porte, revue, integration, qa, ci, deploiement, verification,
    porte: 120                #         attente (every wait), non-classe
    attente: 240
    defaut: 60                # every cause with no threshold of its own
  juge:
    modele: opus              # model of the judge
    effort: high              # optional: low, medium, high, xhigh, max
    delaiMin: 20              # minutes before a silent judge is cut
  controleMin: 5              # minutes before a control is cut
  passagesParJour: 12         # optional: cap of the judge passes asked by the watch per day; no cap by default
```

A wrong value is refused naming the key (`inquisition.seuils.porte doit être un entier ≥ 1`), by the command and by the validation of
`cadence.yaml` (`cadence config set`, the gate).

## The facts (`faits`)

Every fact is read from a fixed field; what no field says is written `inconnu` or `non classé`, never guessed from free text.

- **Balance of the minutes of each lot.** From the first launch of the lot to its end (the last dated fact of a closed lot, now for an
  open one), every instant goes to exactly one cause: a step of a run (`etapes[].nom` of its state: `session`, `porte`, `revue`,
  `integration`), a step of a delivery (`deliveries-steps.log`: `qa`, `ci`, `deploiement`, `verification`), a wait under the state
  the run stopped in (`attente après « refus-integration »`, `attente après un run mort en route`), and the rest `non classé`, always
  printed, even at 0. The minutes of the causes add up to the total of the line, to the minute:
  `alpha:L900 [done] 151 min (2 h 31 min) = porte 90 + session 40 + revue 15 + intégration 6 + non classé 0`.
- **Refusals**, four kinds: integration (the state of a run, the answers that restarted it, and the `suite` lines the
  [engine](moteur.md) journals with `refus: "integration"` — a `banc dû`, whose code stays on the branch, is not one), delivery (red deliveries, and deliveries refused before acting), publication (`cadence release`,
  `cadence release stable`) and putting into service (`npm run service`). The last three are written, only when the key is declared, in
  `<CADENCE_HOME>/inquisition/refus.jsonl`. A malformed call (unknown option, `--dry-run`) is not a refusal, and neither is a
  `cadence deliver --constat` that writes nothing: it records a deployment made elsewhere, it delivers nothing. An integration refusal
  is dated by a field of the run state (its last `fin` step, else the end of its last stretch of work, else its start), never by the
  date the file was written. A line of the engine journal goes to the project its `dossier` field names, else to the one its `projet`
  names from the folder the engine passes in — never to a project that merely ends with the same name.
- **Repeated failures**: the same failure twice or more on a lot (a run ended in the same state, a red gate, a run handed back then
  restarted, a red delivery of the same class, a launch refused by the engine). The class of a red delivery is the `[class]` field of its
  line; a line written before that field is `classe inconnue`.
- **Requests** of the register of requests: open with no lot, open while all its lots are closed, delivered with its effect not verified.
- **Reviewed code and code in service**: the lots reviewed `conforme` whose commit is not in the code in service (the served copy of
  cadence for its own repository, otherwise the last green delivery); `code en service inconnu` when neither exists.
- **`Non lu`**: what could not be read (a plan, a register, lines of the engine journal that name no folder when the engine state
  does not say where it passes), said instead of a silent zero.

## The judge (`juger`)

`juger` first plays the control of every open sentence, then starts one claude session with the facts and the register as data:
`-p`, a random `--session-id`, `--safe-mode`, `--setting-sources ''`, `--settings` that disable every hook, the memory and every
`CLAUDE.md`, `--strict-mcp-config`, `--no-session-persistence`, `--permission-mode dontAsk`, and the tools `Read`, `Grep` and `Glob`
only. Its environment keeps none of the `CLAUDE*` variables of the caller except those that say where the account is, and no
production credential except those of the provider chosen (`AWS_*` with `CLAUDE_CODE_USE_BEDROCK`, `GOOGLE_APPLICATION_CREDENTIALS`
with `CLAUDE_CODE_USE_VERTEX`). It is refused
inside a run session, like `guet` and `expier`: the judge starts outside any session.

The judge answers in a fixed JSON form: new `sentences` (`titre`, `faute`, `cause`, `lots`, `peine`, `controle`) and `decisions` on the
sentences of the register. A judge that is silent, killed, not launched, cut at `juge.delaiMin` or whose answer does not follow the form
is said in one line (`juge muet (code 0, sortie vide) ; rejoué une fois`) and played once more; after two tries nothing is written and
the command exits 1. Every pass, judged or not, is one line of `<CADENCE_HOME>/inquisition/<folder>-<hash>/passages.jsonl` with its
tries, their duration and cost (`coût inconnu` when the session did not say it, never zero), and the command prints
`passage du juge : 1 essai(s), 42 s, coût 0.3100 $`.

## The register

`.cadence/inquisition.json` (`inquisition.registre`) holds `{ version: 1, sentences: [...] }`; a sentence has an id `I-n`, its text, its
`controle` (a `sh` command played from the root, with no access to production, that returns 0 only once the penalty is done), a state
and its history (`date`, `etat`, `par`: `juge` or `controle`, `motif`). Each write commits this file alone
(`chore(inquisition): …`); in a repository held by a run or a publication, or outside git, the file is written and the line says why it
is not committed.

| From | To | By |
| --- | --- | --- |
| — | `ouverte` | the judge (a new sentence) |
| `ouverte` | `expiée` | its control returning 0, and nothing else (`expier`, or the controls `juger` and `guet` play first) |
| `ouverte` | `levée` | the judge: the sentence had no reason to be |
| `expiée` | `purgée`, `levée` or `ouverte` | the judge: the fault is gone from the facts, or it is back |
| `purgée`, `levée` | `ouverte` | the judge: the fault is back |

A decision outside this table is refused and said (`décision refusée — I-2 : le juge ne passe pas à « expiée », seul son contrôle le
fait`); the rest of the judgment is written. A sentence with the same cause, lots and control as one still `ouverte` or `expiée` is not
written twice. A decision may carry a new `controle` only when it reopens a sentence (`ouverte`); with `purgée` or `levée` it is
refused. A register that cannot be read is refused and never overwritten. A sentence changed while its control was playing is
left as it is.

## The watch (`guet`)

Run it from a timer (every 10 to 30 minutes), from the folder that carries the key; each pass reads everything again from disk, and one
pass at a time runs per folder (a second one says so and exits 0):

```sh
*/15 * * * * cd /path/to/folder && cadence inquisition guet >> "$HOME/.cadence/inquisition-guet.log" 2>&1
```

A pass plays the controls of the open sentences, reads the facts and calls the judge only for a **new trigger**: a cause of a lot above
its threshold of minutes (once per lot and cause: it growing does not call the judge again), or any refusal of publication, integration,
delivery or putting into service not yet judged. With nothing new it prints `guet : rien de neuf, juge non appelé`. Triggers are kept
as judged only when the judge gave a judgment; otherwise they come back at the next pass. There is no cap on passes by default;
`passagesParJour` sets one, and a capped pass keeps its triggers for the next day. What the judge has seen is
`<CADENCE_HOME>/inquisition/<folder>-<hash>/guet.json`; deleting it has the facts of the last 7 days judged again.

## Not in this version

Sentences are not executed automatically: the penalty is a gesture of the lead, checked by the control.
