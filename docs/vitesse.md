# Page speed in a real Chrome: `cadence vitesse`

`cadence vitesse` loads the pages of your app in a **real Chrome with a screen**, reached through the Chrome DevTools Protocol (CDP), with the
CPU slowed down 4× and a 4G network profile. It reads LCP, INP and CLS, compares them to a budget per page and to the previous measure, and
exits non-zero on a breach: a speed regression is seen before production, not after (L1013).

It **never** falls back to a headless Chromium. A headless browser renders far slower than a real one, so its numbers prove nothing either
way. With no Chrome reachable at the declared CDP endpoint, or a Chrome that reports itself headless, the command refuses (code 2) and
measures nothing.

## The key `vitesse:` of `cadence.yaml`

Nothing about a machine or a project is in the code: the endpoint, the app, the pages and the budgets come from this key.

```yaml
vitesse:
  cdp: http://127.0.0.1:9222      # the CDP endpoint of a Chrome with a screen (required, or --cdp)
  base: http://localhost:5173     # the app the routes are joined to (required when a route starts with /)
  cpu: 4                          # CPU slowdown factor, Emulation.setCPUThrottlingRate (default 4)
  reseau: 4g                      # 4g | aucun (default 4g)
  budget: { lcp: 2500, inp: 200, cls: 0.1 }   # default budget, ms for LCP and INP, unitless CLS
  tolerance: 10                   # % rise over the previous measure counted as a regression (default 10)
  repos: 3000                     # ms waited after the load event before LCP is read (default 3000)
  charge: 60000                   # ms allowed for the load event (default 60000)
  pages:
    - /                           # a route alone: the default budget, no interaction
    - route: /map
      budget: { lcp: 3000, inp: 150 }          # per page, key by key over the default budget
      interaction: "cliquer button.layer-legend-fab ; attendre 500 ; touche Escape"
```

- **Pages.** Without `pages`, the command plays the routes of the QA expectations file (`docs/qa/expectations.md`, or `qa.expectations`,
  see [news](news.md), read by the same code as the rest of cadence: trimmed, empty means absent, a path outside the repository is refused): every `## /route` title, without `## *` and without a route that has a parameter (`/fixtures/:id`). A route may also
  be a full `http(s)://` address.
- **Interaction.** INP needs an interaction. It is declared per page with the steps of the interaction probes
  ([sondes-interaction](sondes-interaction.md#journeys-of-a-project)): `cliquer <CSS selector> [×N]`, `touche <key>`, `attendre <ms>`,
  separated by `;`. Clicks and keys are real input events (`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`): only trusted events count
  for INP. A page without an interaction shows `INP — (aucune interaction déclarée)`.
- **Default budgets** are the « good » thresholds of the Core Web Vitals (web.dev): LCP 2 500 ms, INP 200 ms, CLS 0.1.
- An unknown key, a wrong type or an unreadable step is refused, naming the key (`cadence.yaml : vitesse.pages[1].interaction : étape
  illisible « survoler a »`), by the command and by the validation of `cadence.yaml` (`cadence config set`, the gate).

## What it measures

For each page, in a fresh tab of that Chrome (closed afterwards, so the throttling leaves with it):

1. cache disabled and cleared (a cold load), `Emulation.setCPUThrottlingRate` at `cpu`, `Network.emulateNetworkConditions` with the
   Slow 4G profile of Lighthouse and the DevTools: 562.5 ms of latency, 1.6 Mbit/s × 0.9 down, 750 kbit/s × 0.9 up;
2. `PerformanceObserver`s installed before the document (`largest-contentful-paint`, `layout-shift`, `event` with a 16 ms threshold and
   `first-input`), then navigation, the load event and `repos` ms;
3. **LCP** is read before any interaction (an input stops LCP): the last `largest-contentful-paint` entry;
4. the declared interaction is played, then **INP** is the longest interaction (max duration per `interactionId`; beyond 50 interactions
   the 98th percentile) and **CLS** the largest session window (shifts less than 1 s apart, 5 s at most, shifts after an input excluded).

## Budget, previous measure, exit code

A value over its budget is a breach. A value that rose over the previous measure by more than `tolerance` % **and** more than a floor
(100 ms for LCP, 20 ms for INP, 0.01 for CLS: below that it is noise) is a regression. Both are judged on the raw values: the rounding of
the display never changes a verdict, and a breach that rounds to its budget is written with more decimals (`0,10040 au-dessus du budget`).

The measure is kept in `.cadence/vitesse/mesures.json` (one entry per route, its date, and the conditions `cpu` and `reseau`). Two
measures are compared only under the same conditions; a metric not measured this time keeps its previous value. `--sans-garder` writes
nothing. Commit the file to share the reference, or ignore it to keep it per machine.

```text
cadence vitesse [--cdp http://host:9222] [--route /path] [--json] [--sans-garder]
```

| Code | Meaning |
|---|---|
| 0 | every page measured, within budget, no regression |
| 1 | a breach of budget or a regression |
| 3 | no breach, but something was not measured: a page that did not load, no LCP entry, a declared interaction that found nothing |
| 2 | refused: no `vitesse:` key or a wrong one, no Chrome reachable by CDP, a headless Chrome, no page; or measure impossible: the Chrome was lost during the measure (a tab that no longer opens, its WebSocket closed, a CDP command that failed): no page is judged and nothing is kept |

`--json` prints the whole report (conditions, values, budgets, previous values, breaches, what was not measured) instead of the lines.

## As a delivery check

The command is a delivery check like any other ([deliver](deliver.md)): its code is 0 only within budget.

```yaml
deliver:
  verify:
    - command: cadence vitesse
```

## Reaching a Chrome with a screen

Start Chrome on a machine with a screen with `--remote-debugging-port=9222` (and a dedicated `--user-data-dir`), then make the port
reachable from where cadence runs, for instance with an ssh tunnel: `ssh -N -L 9222:127.0.0.1:9222 <machine>`. The Chrome must be able
to reach `base` itself: a `localhost` app on the cadence machine is not the Chrome machine's `localhost`.

## What « headless » means here

Before any measure, the command reads two signals and refuses (code 2) when either one says headless:

- the user agent, in `/json/version` and in a fresh tab (`navigator.userAgent`): `HeadlessChrome`;
- the screen and the window, read in that tab: `screen.width × screen.height` or `window.outerWidth × window.outerHeight` of 0 × 0
  (`le Chrome de … tourne sans tête (écran de 0 × 0)`), which a headless Chrome shows even when `--user-agent` hides its agent.

`navigator.webdriver` is not read: a Chrome with a screen driven by CDP or by an automation tool has it too. A headless Chrome that both
forges its agent and emulates a screen and a window of real size is not detected.

## Tests

`test/vitesse-l1013.test.ts` covers the key, the computation of the metrics, the budget, the comparison and the command against a fake
CDP (a fake `fetch` for `/json/*` and a fake WebSocket), including a Chrome that stops answering after `/json/version`, a WebSocket that
closes during the measure, and a headless Chrome seen only by its screen or window: no test needs a real Chrome, and none starts a browser.
