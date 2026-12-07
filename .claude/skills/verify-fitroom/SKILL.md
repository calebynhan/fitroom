---
name: verify-fitroom
description: Use before saying any FitRoom change is done (fix, feature, refactor, styling, copy, dependency bump) and before opening or updating a pull request. Runs the end-to-end check on three devices (npm run verify) and the metric eval against its baseline (npm run eval), reads the screenshots and the table, fixes what fails, and puts both evidence paths in the PR.
---

# Verify FitRoom: done means evidence

A change is done when `npm run verify` and `npm run eval` pass, you have looked at verify's screenshots and the eval's
table, and the PR names both evidence folders. Unit tests and typecheck passing is not enough: the verifier drives the
real app in real browsers, and the eval holds the numbers (sizing, try-on scores) to their baseline.

## 1. Run the checks

    cd web && npm run verify

About two minutes. It starts vite dev itself and runs the shopper's path at 1440 px (Chromium), iPhone 13 (WebKit) and
Pixel 7 (Chromium), once with each fixture (web/e2e/lib/fixtures.mjs: the seated photo, then the standing one, whose
result caption must say the hem and sleeves are at the size; `--fixtures seated` for one): front photo, 178 cm / 72 kg,
black Crew Neck T-Shirt + beige Ultra Stretch Pants, try-on (the Space mocked), Download, axe on the start page and the result, console errors, and at 1440 px that the page itself doesn't
scroll. It needs no network: Google Fonts and drawn stand-ins for UNIQLO's product photos (a flat tee, sweater or pair
of pants in the colourway's colour) come from e2e/fixtures/network/, and any other request outside localhost is refused
and counted as a failure. Then it runs the rack journey on the same three devices (below). Exit 0 = pass, 1 = a check
failed, 2 = it couldn't run. The last lines give the rack's progress and name the folder:
`rack 3/3 devices · 8 of 8 steps required` (while steps are still being built, `· pending: ...`) and `PASS: 12/12 devices · evidence/<time>/report.json`.

### The rack journey and its gates

The rack (docs/design/rack/) is checked by e2e/lib/rack.mjs against a second vite with `VITE_RACK=1` and a mocked own
try-on server: choose a brand, add three pieces, try them on, the results arrive one by one, open a piece (its caption
must name what the locks set, "Hem, sleeves and width at M" on the mock), keep one,
and run out of try-ons. Billing is mocked in every rack context (e2e/lib/billing-mock.mjs: signed in, 8 free, a pack of
20 for $4.99).
Each step is a row in `report.json` (`steps[].status`: pass, fail or pending) and the numbers are in `devices[].rack`
and `rack` (the whole run). These are gated, on every device:

- **Taps from landing to the first photo** (`tapsToFirstPhoto`): at most the design's (9, e2e/fixtures/rack-design.json).
- **Seconds to the first result** (`secondsToFirstResult`, from the Try on tap to the first photo shown; mocked server,
  `--pass-ms` 1500): at most 10 s.
- **One by one** (`arrivals`, `maxPassesAtOnce`): results in rack order, at least half a pass apart, never two passes
  at once.
- **A way forward on every screen** (`waysForward[screen]`): something to tap besides the header and Back.
- **Paid try-ons** (`charges`, `paywall`): "Uses 3 of your 8 free try-ons" under Try on; one charge per piece and none
  given back when every piece made a photo; then, with the account out of try-ons, a Wear with is refused once and the
  line stops: "No try-ons left" in view, the "20 for $4.99" button, no card reading "Didn't work", no dialog left open,
  nothing more charged or given back. The refused charge's 402 is the one failed request the step expects
  (`seen.expect`); any other is still a failure.
- **Words per screen** (`words[screen]`: count, design, budget, the words): at most the design's count + 10%, rounded
  up, counted by e2e/lib/words.mjs the same way on the design and the app (visible text and empty placeholders;
  product and brand data marked `data-catalog` don't count).

`RACK_REQUIRED` (e2e/lib/rack-journey.mjs) lists the steps that must pass; the rest are reported "pending" with what
they were missing, and never count as passed. A change that builds a step adds it to `RACK_REQUIRED` in the same PR;
the list only grows. Never loosen a gate to pass it (a word over budget means a word comes off the screen). When the
design changes, copy it to docs/design/rack/ and run `node e2e/rack-design.mjs` (from web/) to measure it again;
e2e/lib/rack-journey.test.mjs fails when the measurements and the design files disagree.

Then, from the repo root:

    npm run eval

Under 10 s. It runs every vitest suite (web, and api + scripts + evals), the sizing sweep (the shipped size pick and
fit card over 34 items x the audit's 100 bodies) and metrics.ts on verify's fixtures, compares each number with
evals/baseline.json and prints a table. Exit 0 = nothing gated is worse, 1 = something is, 2 = it couldn't run.
Capabilities ("size up looks roomier" on the seated fixture, the drawn standing photo and the real standing try-on; the
width lock setting the standing try-on's sides) are recorded with their targets and never fail; say in the PR if one
moved. Information rows ("a 1-SD error changes the size", tops and pants) are shown
without a target or a comparison: only a better body measurement lowers them, and "Between S and M" is gated instead. What each metric is and which way is better: evals/metrics.mjs.

- A WORSE row is a regression: fix the code. Only when the change is meant to move that number (a test removed on
  purpose, a fixture replaced, a better scorer) run `npm run eval -- --update-baseline --accept-worse <id>` (the ids
  are in evals/baseline.json), commit evals/baseline.json in the same change, and say in the PR which numbers moved and
  why. A better number needs no flag. It always refuses while a count of failures isn't 0.
- NOT MEASURED on a gated row is a failure too: the step broke (see the logs in evals/evidence/<time>/).
- Also the unit checks for what you touched: `cd web && npm test && npm run typecheck && npm run build`; from the repo
  root `npm test && npm run typecheck` when `api/` or `scripts/` changed.
- Options: `--devices desktop,iphone13,pixel7`, `--journeys shopper,rack` (one of them while you iterate; the PR needs
  both), `--url <deployment>` (with `--journeys shopper`: a deployment is built without the rack) (a Vercel preview or the live URL, no vite),
  `--headed`, `--pass-ms <ms>` (how long a mocked pass takes), `--record-network` (save the fixtures again: fonts
  fetched from Google, product photos drawn from catalog.json by e2e/lib/stand-ins.mjs, never fetched from UNIQLO; a
  run of fewer devices, fixtures or journeys only adds what is missing and keeps every recorded file as it is: Google
  answers a fresh font CSS with other file names, which the rest of the run never fetched).

## 2. Read the screenshots

Open every one with the Read tool, not just report.json: `web/evidence/<time>/<device>-NN-<step>.png` for desktop,
iphone13 and pixel7 (start, photo, measurements, outfit, developing, result; the phones also result-full-page), and
`<device>-download-fitroom-front.jpg`; the standing fixture's are `<device>-standing-NN-<step>.png` and
`<device>-standing-download-fitroom-front.jpg`; the rack's are `<device>-rack-NN-<screen>.png` (and
`<device>-rack-NN-pending-<step>.png` where the built part ends). Check that:

- the result is the shopper's own photo (same face, pose and background) wearing the black tee and beige trousers;
- on the standing photo, the hem and sleeve ends sit where the caption's size puts them, with no step, smear or band
  at their edges (enlarge the download around them: at full size an artifact a few pixels wide is easy to miss);
- the right item, colour and size are selected (product photos are the drawn stand-ins: the garment's shape in that
  colour), and captions, notes and errors read correctly;
- nothing is cut off, overlapping, unstyled or blank (images still loading, empty space to scroll into);
- the three devices agree wherever your change could make them differ;
- the rack's screens match the design's (docs/design/rack/: the phone and desktop prototypes, the states board): the
  same few words, one button at the bottom on a phone, nothing a shopper could read as a dead end;
- the piece screen (`*-rack-NN-piece.png`) shows the photo whole (the person head to feet, no letterbox bars), the
  size to buy marked in the chips, and the fit rows; the kept list (`*-rack-NN-kept.png`; on desktop the rail beside
  the wall) has the kept piece with its Buy link, the Total, Share and Save photos. The mocked server draws the same
  black tee for every top and leaves bottoms as they were: judge the flow there, the garments with `verify --server`;
- the free line (`*-rack-NN-free-try-ons.png`) sits under the Try on button, and the paywall (`*-rack-NN-out-of-try-ons.png`)
  shows "No try-ons left" and the pack's button at the top of the wall, on a phone too (the wall scrolls it into view).

A passing report with a wrong-looking screenshot is a failure.

## 3. Fix anything that fails

In `report.json`: `failures` (whole run and per device), `steps[].error`, `consoleErrors`, `pageErrors`,
`failedRequests` (`sameOrigin: true` ones count), `axe[].violations`, `spaceMock.problems` and `network.problems`. A
failed step also leaves `<device>-NN-failed-<step>.png` showing where it stopped.

- Before fixing a bug, follow the CLAUDE.md rule: restate it in your own words, then check git log, past PRs and
  docs/quality-audit.md.
- Fix the app, not the check. Don't loosen a check or raise a timeout to get past a failure. Add to
  `IGNORED_CONSOLE` (web/e2e/lib/flow.mjs) only for a message that truly isn't an error, with its reason.
- If the check is out of date because the app changed on purpose (a renamed button, a new step), update
  web/e2e/lib/flow.mjs in the same change and say why.
- `network: no fixture for <url>`: the app now loads a photo or font the fixtures don't have (another item shown, a new
  font weight). From a machine with internet (for the fonts): `npm run verify -- --record-network`, look at the new
  stand-ins, then commit e2e/fixtures/network/ (a run of every device that passes keeps exactly the files it used). `network: blocked <url>`: the app reaches a new
  host; mock it (as e2e/lib/space-mock.mjs does the Space) or, for static files, add the host to FIXTURE_HOSTS in
  e2e/lib/network-fixtures.mjs.
- Run it again until it passes, then read the new screenshots.

## 4. List the evidence

In the PR body (and in your reply to the user, instead of just "done"):

    ## Evidence
    `npm run verify`: PASS 12/12 (1440 px Chromium, iPhone 13 WebKit, Pixel 7 Chromium; seated + standing + dark + rack), exit 0
    Rack: <k> of 8 steps required (pending: ...); taps to the first photo <n> (design 9); first result <s> s; words per screen <screen n/budget, ...>
    Evidence: web/evidence/<time>/ (report.json, screenshots, downloads)
    Screenshots read: <one line on what they show, and anything that looked off>
    `npm run eval`: PASS, none worse than baseline; capabilities <roomier x.xx, drawn x.xx, standing x.xx, width n/2> (exit 0)
    Eval evidence: evals/evidence/<time>/ (table.txt, report.json, logs)

Both evidence folders are gitignored, so the paths are local to the machine that ran them. When the change is visual, say which
screenshots show it (attach them to the PR on GitHub when you can).

## The real Space

`npm run verify:live` runs the first device with the seated photo against the real FASHN Space: it uploads e2e/fixtures/person.png to a
public Space that keeps uploads, and spends 2 of the network's ~3 free GPU passes a day. Run it only when the change
touches the Space integration (tryon/space.ts, @gradio/client, what is sent or how results come back) or the user
asks; say so before running it.

## Keep the feature map current

docs/feature-map.md lists every shopper-facing feature: how to reach it, how to control it (selectors, flags,
fixtures) and its traps. When a change adds, removes, renames or moves a feature, or changes a selector, flag,
fixture, storage key or trap listed there, update its entry in the same change, with how you checked it ([verify],
[browser] with the date, or [not checked] and why). Read the map first when you need to drive a part of the app that
verify doesn't cover.

## What it doesn't cover

Side photo, size comparison, imperial units, share links and saved outfits, paid try-ons, the ChatGPT plugin, the
live URL (unless `--url`). For a change there, also check it by hand in a browser (docs/feature-map.md says how to reach and control each) or extend web/e2e/lib/flow.mjs, and
say what was and wasn't checked.
