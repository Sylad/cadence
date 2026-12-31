# Interaction probes

A review of screens at rest does not see what happens **when the user clicks**. The case that started it (D-14, 18-11): on a map, ticking a
layer in the tree inserts a row in the « Active » list above it, and the row under the pointer jumps down by 140 px. The UX review of the
day did not see it, and Google's CLS ignores it by design (layout shifts in the 500 ms after an input are excluded). `cadence sondes`
measures it: it clicks, follows the clicked element frame by frame, and reports every pixel it moved.

The probes are generic: nothing in them belongs to one project. The `ux-reviewer` and `qa-reviewer` agents run them on every page they
review ([skills](skills.md)), and a project adds its own journeys in its QA expectations file ([news](news.md#qa-review)).

## Command

```bash
cadence sondes <url> [--largeur 1440] [--hauteur 900] [--seuil 1] [--max 30] [--par-liste 3] [--attente 1000] [--charge 5000] \
  [--repos 3000] [--attendus docs/qa/expectations.md] [--route /path] [--sans-balayage] [--barres] [--storage-state state.json] \
  [--json file] [--captures folder]
```

| Code | Meaning |
|---|---|
| 0 | every click measured, no finding |
| 1 | findings, and only then (a finding of the geometry at rest counts, even with no click measured) |
| 3 | no finding, but a partial pass: clicks not measured (`?`), a page error on a removed function (see below), or, with `--storage-state`, the page opened elsewhere than the URL asked ([behind a login](#behind-a-login)) |
| 4 | not measurable: no click measured at all (every control covered, none on the page, all refused, or `--sans-balayage` with no journey); the geometry at rest is still measured, and a finding of it gives 1 |
| 2 | not verified: usage error, unreadable expectations, a `--storage-state` file missing or unreadable, no browser, the read-only guard not armed, a window or a target not guarded (see Read only), or a pass broken by an error |

A click is « not measured » when the control vanished or was refused, was covered by another element at this viewport size, was replaced
by the click with no single equivalent to follow, when a journey found fewer elements than it asks for, or when the click tried to write
(blocked, so the app did not get its answer: its real effect is not verified). The text report gives the findings first (`✗`), then the
clicks not measured (`?`), then the writes blocked (`!`, with the control that sent them), then one line of measures per control;
`--json` writes every measure, `--captures` one screenshot per finding. A partial pass never reads as « no finding », and a pass with no
click measured reads « aucun clic mesuré : non mesurable »: what was not measured is not verified.

Playwright is not a dependency of the package. The command takes it from the machine, in the order the `qa-reviewer` uses:
`CADENCE_PLAYWRIGHT`, the `node_modules` of the current folder, the package of a running Playwright MCP server, the newest npx cache; it
launches the bundled Chromium of each package (each path once), else the installed Chrome (`channel: 'chrome'`), tried once: it is the
same for every package. It never installs anything: without a browser it says so
(code 2) and the pass is « not verified ». A browser that renders no animation frame (a stuck GPU, seen on 18-11 under WSL: no click can
complete) is relaunched with software rendering (`--use-gl=disabled`); the report header says so, and WebGL is then off: what a WebGL
map draws is not probed. Its temporary folders (profile, artefacts) live in a folder of its own, removed at the end.

**Classic scrollbars (`--barres`, L1066).** Playwright launches Chromium headless with `--hide-scrollbars`: the bars take no width,
and the layout defects they cause (a list squeezed, a bar shifted by the width of the scrollbar) never show. `--barres` launches it
with `ignoreDefaultArgs: ['--hide-scrollbars']`, so every scrolling element gets a classic bar (15 px in Chromium); the report header
says `barres de défilement classiques` or `barres de défilement masquées`, and the JSON has `barres: true|false`. The reviewers run
each page at least once without and once with `--barres` ([skills](skills.md)); a probe that sees nothing on one side has not seen the
other.

**Read only.** The probe closes the ways a page can write that it knows of, and counts every attempt with the control that made it. Two
mechanisms, each stated for what was measured against a local HTTP and WebSocket server that records all it receives.

*Cut in the browser* (`scripts/sondes-garde.mjs`, over the DevTools protocol, through the debugging port Chromium opens on 127.0.0.1 for
the pass, and Playwright's WebSocket routing):

- HTTP other than `GET`, `HEAD`, `OPTIONS` (fetch, XHR, `keepalive`, `<a ping>`, a CSP report, a `POST` form) is refused **in the
  browser's network**, before it leaves, for the page, its iframes, popups and dedicated `Worker`s (classic, module, blob, nested); a
  form navigation gets an empty 204, so the page stays; `navigator.sendBeacon` returns false;
- WebSocket messages of the page and of its iframes: the connection opens and the page receives, the messages it sends are not
  forwarded (Playwright's WebSocket routing);
- a dedicated `Worker` is attached paused at its start (nested ones too): the `send` of its WebSockets forwards nothing, even for a script
  that keeps the native function in a variable, and `WebSocketStream` and `WebTransport` throw there (the guard is replayed at every pause
  until the worker's own script starts, since `WebTransport` only appears when that script is loaded: L949);
- `RTCPeerConnection` throws in the page. `EventSource` only reads (a `GET`), so it passes.

*Removed from the page* (third review, r3). Closing each writing API one by one did not converge: a `SharedWorker` started before the
guard reached it and still wrote through its WebSocket, and `WebSocketStream` passed in the page. So what the guard cannot close for sure
is taken away: an init script that runs **before any script of the page**, in the page and in each iframe, makes `SharedWorker`,
`WebSocketStream` and `WebTransport` `undefined` (as in a browser that does not have them; the page can neither delete nor redefine the
property) and makes `navigator.serviceWorker.register` return a rejected promise. A page that tests for them takes its fallback. A page
that calls one without testing throws (`SharedWorker is not a constructor`) and its script stops there: the probe keeps that error
(`? erreur de la page sur une fonction coupée : …`) and the pass is partial (code 3), never « no finding ». Each time the page asks for
one, the report says so:

```text
  fonction coupée pendant la sonde : SharedWorker (demandée 2 fois par la page ou un iframe ; un test de présence compte) — ce qui en dépend dans l'app n'est pas sondé
```

*Closed by default* (fourth review, r4). That init script did not reach every window: the second popup a page opens in the same task
(`window.open(''); const p = window.open('')`) did not have it when `window.open` returned, and `new p.WebSocket(url)` wrote to the
server with « no finding », code 0. The probe no longer assumes a window is guarded, it asks for a proof. The init script sets a marker
on the window it runs in, with whether a script of the document already existed. A page, popup or iframe counts as guarded only where
the probe reads that marker:

- `window.open` (and `document.open` with three arguments, which opens a window) is guarded in every window that has the script: a
  window that comes back without the marker is **closed before the page gets it** and the call returns `null`, as with a blocked popup;
- the probe reads the marker of every page of the context and of every iframe, at each new document, and again at the end of the pass;
  a window without it, one that got it after a script, one that closed or was detached before it could be read, is not proven.

Each such window is a finding, `✗ fenêtre non gardée : …`, the summary line reads « passe non vérifiée », and the exit code is 2. What
is guaranteed is this and no more: a popup is either proven guarded or closed and reported; a first popup read in the same task was
measured guarded, a second one is closed. What the app does with a popup that was closed is not probed.

A feature test (`typeof WebTransport`) counts as asking: the probe cannot tell it from a use. What the app does with the removed function
(a socket kept in a `SharedWorker`, an offline cache) is not probed, and a reviewer reads that line before trusting « no finding ».

The report says what the read-only covered for the pass (`lecture seule : …`, the number of dedicated workers it guarded, the functions
removed, and what is not covered) and counts the writes « cut in the browser before they left it »; it never says the server received
nothing, which it cannot measure. The pass is « not verified » (code 2) when a window is not proven guarded (`✗ fenêtre non gardée`,
above), and (`✗ cible non gardée`) when a worker could not be attached, when a `SharedWorker` or a service worker starts although the
page cannot create one, or when a function could not be removed or guarded; without the debugging port the probe refuses to run (code 2).

**Not covered:** a `GET` that writes; a real `WebTransport` session (no HTTP/3 server in the tests: only the absence of the constructor in
the page and its throwing in a dedicated worker are verified); a WebSocket close reason (`ws.close(1000, reason)` is relayed
with the closing: up to 123 bytes reach the server, measured in r4; messages are not forwarded); a browser other than Chromium (the
guard speaks its protocol); while the pass runs, the debugging port is open to local processes of the machine.

A `GET` that writes on the server side (`?delete=1`) passes: nothing in the request says so. Without `--storage-state` the context is
anonymous (no session), which most apps refuse to write for anyway; with it, such a `GET` runs as the signed-in user: load the state of a
test account, never a real user's ([behind a login](#behind-a-login)). The sweep never presses a link, a submit or reset button, a button of a `POST` form, or a control
whose name says it deletes, sends, saves, publishes, pays, signs in or out, downloads, exports or prints; an icon button with no name is
pressed, and what it tries to write is blocked and reported. The `cliquer` steps of a journey press what their selector names, without
this filter: the project declares them. A checkbox, switch or pressed button it flips is flipped back (the second click is measured too);
a radio button cannot be unticked by a click and stays where the probe put it, in a context thrown away at the end.

A control that navigates (`location.href = …` in a button) is reported « navigates to <url> (page reopened) »: its jump has no meaning,
it is neither a finding nor a click not measured, and the page is reopened in a fresh tab before the next control.

## Behind a login

Without a session, a page behind a login gateway redirects to its sign-in page, and the probes measure that page: the clicks of the real
page and its journeys are not played (issue #85). `--storage-state <file>` loads the session a Playwright sign-in test already produced
(`await context.storageState({ path: 'state.json' })`): its cookies and the `localStorage` of its origins are set in the browser context
before the page opens. The path is relative to the current folder.

- The file is read **once**, before the browser starts; the object read, not the path, goes to the context: a file rewritten or removed
  during the pass changes nothing. A file missing, a folder, unreadable, invalid JSON, or not a Playwright state is refused with the file
  and the reason, code 2, and no browser is launched. A Playwright state is `cookies`, an array of `{ name, value }` with either a valid
  `url` or a non-empty `domain` and `path` (not both), `expires` -1 or positive and `sameSite` `Strict`, `Lax` or `None` when given;
  `origins` absent or an array of `{ origin (an address), localStorage: [] }`. A field the browser still refuses at the context (an
  `httpOnly` text) gives the same refusal, `--storage-state state.json : refusé par le navigateur (<its reason>)`, code 2. Invalid JSON
  is located by line and column, never quoted: the excerpt could be the value of a cookie.
- The report header gets one line, `session chargée depuis state.json (--storage-state) : 2 cookie(s) dont 1 expiré(s), …`, and `--json`
  a `session` object with the same counts. No value of a cookie or of the `localStorage` is ever written to the report or the JSON.
- Where the page really opened is read after `--charge` at each opening (the first, and every reopening after a control that navigates
  or before a journey), and classed:
  - **the same page**: same origin, path and, for an app routed by its anchor, route of the anchor (`#/dashboard`, `#!/dashboard`),
    whatever the query, a plain anchor or a trailing slash (`/map` rewritten `/map?vue=1#zoom` by the app's router, `#/dashboard`
    rewritten `#/dashboard?onglet=2`): nothing is said. A new query that only names sign-in is the same page (`?login=success` written
    by a signed-in page, `?from=login`);
  - **a sign-in page**: another page whose host, path or anchor route names it (`/login`, `/signin`, `/connexion`, `/auth`,
    `/oauth2/authorize`, `/sso`, `login.…`, `#/login`), or that shows a visible password field; or the same page with a new query that
    routes to it, password field or not (a routing key, `action`, `do`, `mode`, `view`, `task`, `module`, `page`…, whose value is a
    sign-in route, or a bare `?login`: `index.php?action=login` asking for the address first). A route is the word itself or the last
    segment of a path (its own query, anchor and `;` parameters dropped: `/login?lang=fr`), dotted name or file, any web page extension
    dropped from each segment and trailing view segments skipped (`site/login`, `login/index`, `login/index.php`, `user.login`,
    `login.php`, `login.xhtml`), with any number of portal prefixes (staff ones too) or other sign-in words before it and of view or
    demand suffixes after it (`user_login`, `staff-login`, `dologin`, `site-admin-user-login`, `login-form`, `login_page`, `login-required`);
    a second step may stick to a sign-in word, before or after (`login-2fa`, `login-otp`, `otp-login`, `login-verify`; not `auth-2fa`
    nor `sso-mfa`, a setting); the French word may carry its audience, singular (`connexion-client`, `connexion-espace-client`,
    `connexion-partenaire`; not `connexion-clients`, `connexion-admin`, `login-user` nor `oauth2-clients`, which stay the same page);
    a word that only contains
    it (`?view=login-history`, `?page=login-logs`, `?login-success`, `last-login`, a signed-in page) routes only next to a new return
    parameter (`redirect`, `return`, `back`, `next`, `continue`, `goto`, `came_from`… alone or with `to`, `url`, `uri`, `path`:
    `returnUri`, `return_uri`, `backUrl`). Its value is an address, absolute or relative (`&next=%2Fapp`, `&returnUrl=%3Fpage%3Dorders`,
    not the paging `&next=2`); under a key that only reads as a return (`redirect`, `return`, `goto`, `destination`, `came_from`, or any
    return key ending in `to`, `url`, `uri`, `path`) a view name counts too (`&redirect=dashboard`, `&returnTo=home`), a number or a flag
    does not (`&redirect=1`). A new query that names sign-in in any other way counts with a visible password field.
    With `--storage-state` (a session refused or expired, or lost during the pass: a control that signs out with a `GET`) it is listed
    as not measured, `page ouverte sur …/login et non sur …/app (1 ouverture(s) sur 2), une page de connexion — session de
    --storage-state refusée ou expirée ?`, and the pass is partial (code 3). Without the option the code is unchanged and a line
    `⚠ page ouverte sur … et non sur …, une page de connexion` says it;
  - **elsewhere**: another page without that sign (`/` rewritten `/tableau`, `#/dashboard` rewritten `#/accueil`, `/app` rewritten
    `/app#/dashboard`): a line `note : page ouverte sur … et non sur …, sans signe de page de connexion`, code unchanged, with or
    without the option. A gateway with neither a sign-in word nor a password field (a single « Continue with … » button) is not
    recognised: read that note. Nor is a sign-in form shown at the same address, without a redirect, nor a same-page query that only
    names sign-in under another key (`?step=2&from=login`) without a password field: the page's own controls are then missing from the
    report. A route guard that answers after `--charge` (a slow session check) is read before it redirects: raise `--charge`.

  The `--json` field `redirections` lists every opening that was not the same page, `{ vers, fois, connexion }`.
- The state is the browser's: a cookie for another domain than the page's is not sent, an expired one is dropped (the header counts
  them). A session that needs a fresh sign-in at every run (a short-lived token) is out of scope: produce the state just before the probe.

## What is measured

The page is opened, left to settle (`--charge`, 5 s), then:

1. **Scroll at rest**: the scroll positions of the window and of every scrollable element, taken twice `--repos` ms apart (3 s) with no
   gesture. Any change is a finding: the page scrolls by itself.
2. **The sweep**: every visible checkbox, radio, switch or pressed button, every button of a list (a `li`, `treeitem`, `row`, `option`, or
   an element repeated among its siblings, which catches lists built from `div`s and `label`s), every button with `aria-haspopup`, every
   opener (`aria-expanded`, `summary`) and every button of the header, the navigation or a menu (`header`, `nav`, `banner`, `navigation`,
   `menubar`, `menu`, `toolbar`, `tablist`; L1006: at 390 px a header often holds nothing but the menu button, and the pass swept 0
   control, code 4). When a click changes the state of a control (a menu opens), the controls it made appear are swept next, before the
   return click, within the same `--max`: one closed by its own click is reopened before the next one, and a control that its own click
   hides (« Langue » closes the menu) is measured while visible, not read as a jump. Revealed controls that `--max` leaves out are
   counted (`? « Menu » — n contrôle(s) apparu(s) à son clic … non balayé(s)`) and make the pass partial (code 3). A control
   covered by another element at its centre (a folded panel, the map of a phone layout) is not pressed (the user cannot click it either) and
is reported as not measurable at this viewport size. At most
   `--par-liste` per list (3) and `--max` in all (30), in document order. For each one:
   - **jump**: the top of the clicked element, before the click and then at every animation frame for `--attente` ms (1 s); the largest
     shift and the final one are kept. When the click replaces the element by a new node (a list rebuilt without a stable key), the
     probe follows its single equivalent (same tag, type, id, name, role and accessible name); with none or several, the click is not
     measured, never a jump of 0;
   - **changed region**: a `MutationObserver` records what the click added or changed in the DOM, outside the element and its ancestors;
     the report gives the nearest changed region (side and distance in px, edge to edge) and the nearest one **above** the element, which
     is what pushes it down. Its text and the name of an opened dialog **leave out what a field holds** (L1314): the fields inside are
     skipped, and a text that repeats a whole field of the page (3 characters or more), as it is before or after the click, is dropped and
     the selector remains. A shortened or reformatted copy is not recognized. The name of a control leaves out its own field and the
     passwords of the page, not the other fields; a button that acts as a `combobox`, or sits in one, may show a choice:
     without an `aria-label`, its selector names it;
   - **effect out of view**: regions changed, none of them visible in the viewport;
   - **scroll undergone**: a scroll position that moved although the user did not scroll;
   - **dialog**: when the click opened a dialog (`dialog[open]`, `role=dialog|alertdialog`, `aria-modal`), whether the focus is inside it,
     then Escape is pressed: whether it closes, and whether the focus goes back to the control that opened it.
3. **The journeys** of the project (below), each from a freshly loaded page, measured the same way.
4. **Geometry at rest** (L1252, issue #97: three conformity reviews let the border of a group run over its mode icons), measured once,
   before any click (the sweep changes the page), in one task of the page (`scripts/sondes-geometrie.mjs`). The controls are the links,
   buttons, fields, `summary`, interactive roles and `tabindex` elements that are visible; the icons are `svg`, `img`, `role="img"`, an
   icon font (`<i>`, Material classes), 64 px at most. What a parent's `overflow` cuts away is not measured, except by the contour of
   that parent itself when it cuts without scrolling (`overflow: hidden` or `clip`, axis by axis): there the cut part is measured, the
   border runs where the icon would be painted (an icon of 28 px in a group of 24 px cuts it at −4 px); a list that scrolls keeps its
   items cut, and so does what an ellipsis or a line clamp truncates on purpose. A clickable `svg` or image is one control, not also an
   icon. An element is named by its label, `alt`, title or text, else its selector (a field also by its `name` attribute): **what a
   field holds is never copied** (value, typed text, selected option, password), and a label that repeats it is skipped.
   - **overlaps**: two controls whose boxes cut each other (a control inside the other is not counted; two inline controls are not
     counted for their boxes on two neighbouring lines of a text, whose lines touch — neither middle is within the height of the other
     box, WCAG 2.5.8 inline exception, so two links of different font sizes on one line are counted, as are two inline `role=button`
     that cover each other; the border of an inline link is exempt the same way from the inline control of the next line); each pair is a `✗` line with both boxes, e.g. `button#enregistrer « Garder » [x 16, y 16, 100×32] et …`;
   - **contours**: the border sides, the outline (with its offset) and the rings of `box-shadow` (no offset, no blur, a spread) of every
     element, visible and not transparent — an inline element too, line box by line box (the left side on its first box, the right
     side on its last, unless `box-decoration-break: clone`): a bordered `span` lower than its icons runs over them — that run over a control or an icon that is not inside the element itself (`son anneau
     (box-shadow) de gauche passe sur l'icône span.alerte « Alerte » … sur 16 px (3 px d'épaisseur)`); a pair already counted as an
     overlap is not counted again as a contour;
   - **groups with a contour**: an element with a contour closed on its 4 sides (one box: not an inline element cut on two lines) around 2 controls or icons or more; the measure line
     gives its smallest gap, from the inner edge of the contour to the box of an element inside, and names that element — negative when
     the element is on or past the contour. Groups are sorted smallest gap first.

   Under `mesures :`, the line `géométrie : <n> contrôle(s), <i> icône(s), <c> chevauchement(s), <t> contour(s) sur un contrôle ou une
   icône, <g> groupe(s) à contour`, then one line per group. Every overlap, contour and group has its line, with no cap: the 31st card
   of a list is measured like the first. With `--captures`, `geometrie-<width>x<height>.png` is the full page, taken when there is a
   finding; it never overwrites a capture already in the folder (another page or pass): the next one is `-2`, `-3`…, and the report
   quotes its own path. A page that navigates or closes during the measure gives `géométrie : non mesurée (…)`, listed with the clicks
   not measured: the pass is partial (code 3), never « no finding ».

## Thresholds

| Measure | Expected | Finding when | Rule |
|---|---|---|---|
| jump of the clicked element | 0 px | more than `--seuil` (1 px, room for sub-pixel rounding) | the target stays under the pointer: a moved target turns the next click into a wrong click (Nielsen 3 and 5); CLS does not count it |
| scroll undergone, at rest or after a click | none | any movement of 1 px or more | the user keeps control of the view (Nielsen 3) |
| changed region | near the control | all changed regions out of view | visibility of system status (Nielsen 1) |
| focus at the opening of a dialog | inside | outside | WCAG 2.4.3, ARIA APG Dialog pattern |
| Escape on an open dialog | closes it | stays open | ARIA APG Dialog pattern, WCAG 2.1.2 |
| focus after Escape | back on the opener | elsewhere | WCAG 2.4.3 |
| overlap of two controls | none | boxes that cut each other on more than `--seuil` in both directions | an ambiguous target: the click may land on the other control (WCAG 2.5.8) |
| contour on a control or an icon | none | a border, outline or ring cut by the box on at least 1 px of thickness (the whole of a thinner line) and more than `--seuil` long | the eye reads the icon as cut (issue #97) |
| gap of a group with a contour | the mockup's | a measure, not a finding | the reviewer compares it to the mockup |

The probe measures, the reviewer judges: a control that travels on purpose with what it opens (the handle of a bottom sheet, measured at
−391 px on a phone layout) is reported like any jump, and the review says it is deliberate rather than counting it as a defect.

The distance to the changed region is a measure, not a finding: a reviewer reads it to explain a jump (« region changed above, 12 px »)
or to judge feedback that appears far from the control.

## Journeys of a project

A project declares its own journeys in its QA expectations file (`docs/qa/expectations.md`, or the `qa.expectations` key), in the section
of the route, one line each:

```markdown
## /map
- shows: the map and the layer panel
- parcours: tick 3 neighbouring layers → cliquer `label.layer-toggle input` ×3
- parcours: open then close the legend → cliquer button.layer-legend-fab ; attendre 500 ; touche Escape
```

`parcours: <name> → <step> ; <step> …`. Steps: `cliquer <CSS selector> [×N]` clicks the first N visible matches, neighbours in document
order, one after the other, each one measured like a control of the sweep (jump, region, scroll, dialog); `touche <key>` presses a key
(after a dialog opened, Escape is checked as above); `attendre <ms>` waits. An unreadable step stops the command (code 2) and quotes the
line. The section is the one whose title equals the path of the URL, or `--route`. A journey is not undone: the next one starts from a
fresh page. `--sans-balayage` runs the journeys alone.

## Tests

`test/sondes-interaction-l778.test.ts` plays the probes in a real browser on local pages (`test/fixtures/sondes/`): a list whose rows jump
when ticked (the D-6 case reduced to the bone) and the same list that does not jump, a good and a bad dialog, a box that scrolls by itself,
icon buttons that write through the page and through dedicated workers (classic, module, blob, one keeping the native `send`): a local
HTTP and WebSocket server, `test/sondes-serveur-l778.ts`, records what it receives, and receives no write;
the two trials of the third review (`test/sondes-essais-r3-l778.ts`: a `SharedWorker` that keeps `send`, `WebSocketStream` in the page,
four kinds of iframe, a popup, a burst of workers writing at their first line, a service worker, `<a ping>`, forms, a CSP report): no
write received, the `SharedWorker` never loaded; the trial of the fourth review (`test/sondes-fenetres-l778.test.ts`: two popups opened in
the same task, the second used at once through `WebSocket`, `WebSocketStream`, `document.write`, `document.open`, an iframe): no message
received, « fenêtre non gardée », code 2;
buttons that navigate by script, a page where every control is covered, a list rebuilt by the click.
`test/sondes-geometrie-l1252.test.ts` measures the geometry on `test/fixtures/sondes/chevauche.html` (two buttons that cut each other,
the border of a group of mode icons over the « Sombre » icon, a ring over an icon: three findings, code 1, the group at −6 px) and on
`geometrie-propre.html` (tabs set at −1 px, buttons stuck together, a box drawn over a transparent input, links in a line of text, a
button cut away by `overflow`, a check box in a `legend`: no finding, the group at 8 px); the pure part (alpha, rings, bands, the 1 px
thickness, gaps, boxes of neighbouring lines, inline sides), 31 groups and 31 pairs with no cap, two pairs of namesakes, and a measure
cut by a navigation (code 3) are tested without a browser. The cases of the review of 18-12 are replayed on throwaway pages: two inline
ARIA buttons that cover each other by 20 px, a bordered `span` whose top border crosses two SVG icons, 31 bordered cards, a group in
`overflow: hidden` lower than its icons (and lists in `overflow: auto` or `overflow-x: hidden` that keep their measure).
The browser part is skipped, and says so, on a machine with no loadable Playwright.
