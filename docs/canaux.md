[← cadence](../README.md) · [Releasing](releasing.md)

# Release channels: `latest` and `stable`

cadence publishes often: 22 versions from 10 to 29 November 2026. That suits the machine that develops cadence. It does not suit
an account that upgrades by hand and pays for each upgrade with a break in its own work (the work account, D-30 of 30-11).
Since L972, the npm package has two channels:

| Channel | npm dist-tag | Moves | For |
| --- | --- | --- | --- |
| `latest` | `latest` (npm's default) | at each `cadence release`, the current rhythm (up to one a day) | the machine that develops cadence |
| `stable` | `stable` | once a week, after the Saturday bench; a blocking fix moves it apart, with its reason | the work account, and anyone who upgrades by hand |

The publish workflow is not changed: a tag `v<x.y.z>` publishes the version under `latest`, as before. `stable` is moved by the lead,
after the version has lived on `latest`.

## Upgrading on the stable channel (work account)

```sh
npm install -g @sylad/cadence@stable
cadence --version --canal
```

`npm install -g @sylad/cadence@stable` installs the version that `stable` points to; run it again to upgrade, once a week at most.
Do not use `npm update -g`: it follows `latest`. `cadence --version --canal` asks the npm registry (`npm view @sylad/cadence dist-tags`)
which channel serves the installed version, and answers on one line:

- `2.0.22 — canal stable (latest : 2.0.25)`: on the stable channel; newer versions exist on `latest`.
- `2.0.25 — canal latest (stable : 2.0.22)`: on `latest`, ahead of stable.
- `2.0.23 — hors canal (stable : 2.0.22, latest : 2.0.25)`: a version that neither channel serves any more; reinstall with `@stable`.
- `… — canal inconnu (…)`: the registry did not answer within 15 s.

`cadence --version` alone still prints the version only and never contacts the registry.

The Claude Code plugin (skills and agents) is read from the repository, not from npm: `claude plugin update` follows the pushed `main`,
whatever the channel of the npm package. On the work account, update the plugin on the same day as the package.

## Moving `stable` (the lead)

`cadence release stable <x.y.z> [--reason "<blocking fix>"]` checks the rule and prints the lead's steps; it writes nothing and publishes nothing.

```text
release stable : 2.0.22 → 2.0.25
  latest garde son rythme (chaque cadence release) ; stable passe à 2.0.25, 7 j après 2.0.22
étapes du lead, dans l'ordre (la commande n'en joue aucune) :
  1. git tag -a stable/v2.0.25 -m "stable: 2.0.25 — avance de la semaine, après le banc du samedi" v2.0.25
  2. git push origin stable/v2.0.25
  3. npm dist-tag add @sylad/cadence@2.0.25 stable
  4. npm view @sylad/cadence dist-tags.stable    (doit répondre 2.0.25)
```

- **One move a week.** Each move is an annotated git tag `stable/v<x.y.z>` on the version's tag; its date counts the week. Without
  `--reason`, the command refuses a move less than 6 days after the previous one (Saturday to Saturday, or to Sunday when the bench ends
  late) and gives the first allowed day. Pick the latest version whose Saturday bench is green.
- **A blocking fix moves apart.** `--reason "<incident>"` lifts the 6-day rule. The reason goes into the tag's message, so the history of
  `stable` says why it moved out of rhythm (`git tag -n9 --list 'stable/*'`). The same option allows a move back to an older version
  after an incident; without it, a version older than or equal to the current stable is refused.
- **Back to a previous stable.** When the stable of the week breaks the work account, `--reason` moves `stable` back to the one
  before, although its tag `stable/v<x.y.z>` exists: the move gets the tag `stable/v<x.y.z>-retour<n>` (n-th passage of that version),
  so the history keeps both moves and the week counts from the return. The current stable itself is refused.
- **Only a published version.** The version needs its tag `v<x.y.z>`, so it went through [`cadence release`](releasing.md#cadence-release).
  A version already on stable is refused without `--reason`.
- **The tag does not publish.** `stable/v*` is outside the `v*` pattern of the publish workflow: pushing it runs nothing.
- **The dist-tag is set by the lead's npm account.** Trusted publishing (OIDC) only publishes; `npm dist-tag add` needs an npm login
  with the right to the package (and its second factor).

`cadence release patch|minor|major` reminds it at the end of its steps: the publication moves `latest` only, `stable` moves apart.

## Measure

- Upgrades a week on the work account: one, plus the blocking fixes (count: `git tag --list 'stable/*'` by week, with their messages).
- Incidents due to a version on the work account: noted with the version, and whether it came from `stable` or from a fix.
