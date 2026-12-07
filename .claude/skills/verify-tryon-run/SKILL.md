---
name: verify-tryon-run
description: Use when a change touches how a try-on runs in the browser (web/src/tryon/shoot.ts, tryon/pass.ts dressPass, tryon/space.ts within or runSpace, look/shoot.ts exclusive, state/looks.ts, account/gate.ts admit or release, or the ledger's charge/refund) or how the rack queues them (web/src/rack/runner.ts, line.ts, rack.ts). Model-checks every order of the shopper's actions and the runs' async steps (TLA+, npm run formal) against the promises - a replaced or removed photo is never sent to the try-on Space, nothing made from one is put in its look, every look still charged made a photo, and the rack runs one try-on at a time, never counts a cancelled one as failed, never shows a result of an old photo and never stalls - and says how to keep the models in step with the code.
---

# Verify the try-on run (TLA+)

Tests check the orders of events someone thought to write. This check covers every order the model allows, in its
bounds: the shopper replacing or removing photos, cancelling, retrying, adding the side photo, and evicting cached
passes, interleaved with each await of a run (the charge, the garment photo, landmarks, crop, connect, the Space job,
compositing, the hem warm-up, the refund).

## The promises

| Property | In plain words | The harm if it breaks |
|---|---|---|
| `NoStaleSend` | Once the shopper replaces or removes a photo, it is never sent to the try-on Space. | A third party (the public FASHN Space, which caches uploads) gets a photo the shopper took back. CLAUDE.md, "Their photos are theirs". |
| `NoStaleShown` | No try-on photo made from a replaced or removed photo is put into its look after the change. | The Lookbook shows the latest look (marked out of date) after photos change, so a photo of the old picture appears after the shopper removed it. |
| `ChargedHasPhoto` | When no try-on is running, every look still charged to the account made a photo. | The shopper pays a look for nothing (CLAUDE.md, Paid try-ons: "A look that makes no photo ... is given back"). |

## When to run it

When a change touches any covered code (table below), and before saying such a change is done (with the
`verify-fitroom` skill, not instead of it). To see whether the covered code changed since the model was last checked
against it (the working tree against the sync commit, so uncommitted changes count):

    git diff --stat 4f106cc536beab5ae7f2dafee5107a0a93a65070 -- web/src/tryon/shoot.ts web/src/tryon/pass.ts \
      web/src/tryon/space.ts web/src/look/shoot.ts web/src/state/looks.ts web/src/account/gate.ts api/_lib/ledger.ts

Any output means: read that diff (without `--stat`) against the tables below and update the model before trusting a
pass. A pass on a model that no longer describes the code proves nothing.

## Run it

    npm run formal        # repo root, ~1 min; Java 11+; TLC (pinned in formal/tlc.sh) from ~/.cache/tlaplus/ when there
                          # (the cloud setup script puts it there), else downloaded once into formal/.tools/

It runs TLC on formal/tryon/TryOnRun.tla six times (then the rack's queue model, below) and prints one row per case, with what it expected and got
(`pass`, or the property TLC found violated):

| Case | Expected today |
|---|---|
| `code`: the code as it is, all three properties | pass (about 1.8 million states) |
| `broken-no-abort`, `broken-no-send-check`, `broken-no-show-check`, `broken-no-partial-check`, `broken-no-refund`: one guard removed each | the property that guard keeps, violated |

The broken variants keep the check honest: if one passes, the model no longer reaches the case its guard exists for,
and a pass on the real code means nothing. The script exits 1 when any row is not as expected. Logs, counterexamples
and the generated .cfg files: formal/tryon/out/ (gitignored).

Bounds: up to 2 photo changes (front or side, replaced or removed), 2 garments, the front and side views, one tab,
one outfit, billing on.

## Read a result

Read every result with the `/statechart` skill (pstack): a violation becomes its shortest path in plain words, a pass
a chart of how the run moves between states. Then tell it in the code's words with the table below, step by step.

**A real bug or a modelling error?** A counterexample is real only if JavaScript can run its steps in that order.
Check each step against the code:

1. While the run holds the thread (`Holding`: pc in `Sync`, or in `Abortable` with the signal aborted), no shopper
   step may happen. A trace that puts one there is a modelling error in `Holding`.
2. Every pc the run waits at must be an `await` in the code, and every `await` on the path must be a pc. A missing
   pc hides orders; an extra one invents them.
3. A wait is abortable only if the code passes the signal (`within(..., signal)`, warmHemLock's listener). Crop,
   composite and the landmark race in `found ??=` are not.
4. If a step's effect differs from the code (what is cleared, checked or set), the model is wrong.

If every step holds, it is a finding: report it with the trace in the code's words. Do not weaken the property or the
model until it passes, and change product code only when the user asks.

## Keep the model in step with the code

When a change is intended, update the model in the same change:

- A new or moved `await` on the run's path: add or move a pc (put it in `Abortable` only if the signal ends it).
- A new place that sends a photo (any upload, prefetch or request carrying `input.photos` or a pass made from them):
  a step that sets `sentStale` like `Submitted`.
- A new place that puts a photo in a look (`setView` with `kind: 'done'`): a step that uses `Show`.
- A guard removed or weakened: set its constant to FALSE in `CODE` in check.sh (and say so in the guards table). A
  guard moved: move it in the model. A new guard: a constant, a row in the guards table and a `broken-*` case.
- A finding fixed in the code: make the model match, with the fix as a guard (TRUE in `CODE`) and a `broken-*` case
  that removes it; `code` keeps checking every property (F1 below: `PartialVersionCheck`, `broken-no-partial-check`).

Then run `npm run formal`, and only once every row is as expected and you have confirmed the model describes the
code at the new commit, move the sync commit in this file (the `git diff` above and the record below) to it.

## What the model covers

| Model | Code |
|---|---|
| `ChangeFront`, `ChangeSide`, `PhotoChanged` | useApp setPhoto (photoVersion + 1) and shoot.ts's `useApp.subscribe`: drops `inputs`, `passes`, aborts `running` |
| `Cancel` | shoot.ts `cancelTryOn` |
| `Evict` | `keepPass` dropping the oldest of `MAX_PASSES`: any of this outfit's passes, between runs (other outfits filling the cache) or while this run composites |
| `Forget` | not code: once a version's run is over nothing reads its look again, so the model drops it (fewer states; the history flags keep what the properties need) |
| `StartMake`, `StartRetry`, `StartSide` | `makeTryOnLook`, `retryTryOnView`, `addSideView`; `busy` = look/shoot.ts `exclusive` |
| `Ticket`, `ChargeAnswered` | `ticketFor`, gate.ts `admit`, api/credits.ts -> account.ts `admit` -> ledger `CHARGE_LUA` |
| `StillCurrent`, `RefundAnswered` | `stillCurrent`, gate.ts `release`, ledger `REFUND_LUA` |
| `ShootViews`, `ViewEnd` | `shootViews` (new AbortController = `running`, the stop rule, `finally running = null`) |
| `ViewStart` | `shootView` up to its first await (`previous`, `reusable`, "working") |
| `GarmentLoaded/Failed`, `BodyFound`, `Rejected` | `within(garmentPhoto(...))`, `within(body)`, within's up-front check and abort listener |
| `Cropped`, `Submitted`, `ConnectFailed` | pass.ts `dressPass` (frameFor, cropImage, the abort check), space.ts `runSpace` (connect, `app.submit`) |
| `JobDone/Failed`, `Composited`, `CompositeFailed` | the job's messages and download; `compositePass`; `keepPass` |
| `AfterLoop`, `HemBodyFound`, `HemWarmed` | `found ??= ...`, `warmHem`, the version check, `setView(done)` |
| `Catch`, `PartialWarmed` | shootView's catch: "Stopped: your photos changed.", the partial photo (after its version check), the kept earlier photo |
| `Settle`, `AfterSettle`, `EndRun` | `settle`, the reshoot's `restore`, exclusive's `finally` |

Guards (constants; check.sh's `CODE` holds the code's values):

| Constant | Code | Today |
|---|---|---|
| `AbortOnPhotoChange` | shoot.ts subscription: `if (running && running.version !== state.photoVersion) running.controller.abort()` | TRUE |
| `AbortCheckBeforeSend` | pass.ts dressPass `if (signal?.aborted) throw cancelledError()` + space.ts within `if (signal?.aborted) return reject(...)` | TRUE |
| `VersionCheckBeforeShow` | shoot.ts shootView, after warmHem: `if (input.version !== useApp.getState().photoVersion) throw cancelledError()` | TRUE |
| `PartialVersionCheck` | shoot.ts shootView's catch, after the partial photo's `warmHem`: the partial only if `input.version === useApp.getState().photoVersion`, else `PHOTOS_CHANGED` | TRUE (F1's fix) |
| `RefundWhenNothingMade` | shoot.ts settle: `if (ticket !== 'free' && doneCount(...) === 0) await release(ticket)` | TRUE |

Not covered: other tabs or devices on the same account (two tabs trying the same look share one charge, and the one
that charged gives it back if its own run fails, even if the other's made a photo), sign-in changes clearing
`admitted`, refunds that fail or come after REFUND_WINDOW_MS (documented: the look stays charged), the ledger
forgetting looks after LOOK_MEMORY_S, changing the outfit mid-run, the OpenAI engine (look/shoot.ts `makeLook`),
the ChatGPT plugin, /api/photoreal, and anything about the photo's pixels. A pass covers the model within its bounds,
not the whole app.

## The rack's queue (formal/rack/RackQueue.tla)

The rack (web/src/rack/) runs many try-ons one after another. Each one is the run above, unchanged (`makeTryOnLook`
for one piece); this second model treats a run as three waits (the charge, the pass, the settle) and checks the queue
around it: what the shopper does to the line (Stop, Resume, Next, Retry, add or remove a piece, start again), the tab
going hidden and back, and photo changes, in every order against those waits. "Wear with" (a top and bottoms tried on
together, step 3) is one more key in the same line.

| Property | In plain words | The harm if it breaks |
|---|---|---|
| `NoSwallowedStart` | The rack never starts a try-on while one is still running. | `exclusive` ignores the second call, the piece reads "Didn't work" and nothing ran. |
| `CancelledNotFailed` | A try-on the shopper stopped, moved past or removed, or that a photo change cut short, never marks its piece "Didn't work". | The shopper sees a failure they didn't have, and Retry for a piece that only waited. |
| `NoStaleResult` | Every piece the wall shows as tried on was made from the current photo. | A photo of the old picture (or a card with no photo) after the shopper changed it. |
| `ChargedHasPhoto` | When nothing runs, every charged look made a photo. | A piece paid for nothing. |
| `NoStall` | While the line has a current piece, the tab is visible and nothing runs, a try-on starts. | The wall says "1 of 3" for ever. |
| `NoHiddenFailure` | A try-on that failed while the tab was hidden is not counted as failed (it runs again when the tab is back). | Phones cut connections in the background: every piece left running in a pocket would read "Didn't work". |
| `RefusedNotFailed` | A piece whose charge was refused (signed out, no try-ons left) is never marked "Didn't work": the line stops with it back in front. | Every piece after the last free one reads "Didn't work" and each one asks to pay again. |

| Model | Code |
|---|---|
| `StartRun`, `StopRun`, `ResumeRun`, `NextPiece`, `RetryPiece`, `AddPiece`, `RemovePiece` | rack.ts `start`, `stop`, `resume`, `next`, `retry`, `toggle` / `addPieces` (a `?rack=` link), `remove` with line.ts's pure functions; removing a piece also removes the looks made with it (rack.ts `keysWith`), which the model's `RemovePiece` of that key covers |
| `WearWith`, `FirstLine` | rack.ts `wearWith` with line.ts `firstInLine`: a look (top + bottoms, key `<top>+<bottom>`) is a new key put first in line, after the one running; a look already in the line or made is not added again |
| `Apply` (after every change of the line or pieces) | runner.ts's `useRack.subscribe` -> `reconcile` (cancel the active run when its piece is no longer current) -> `pump`; the model's `nCur \in nPieces` is runner.ts `targetOf` (a key whose pieces are gone is finished as not tried, never left current) |
| `ChangePhoto` | shoot.ts's subscription (aborts a running pass) and rack.ts's `useApp.subscribe` (`dropRun`) |
| `Hide`, `Show` | runner.ts `onVisibility` (`active.hidden`, `pump`) |
| `ChargeAnswered`, `ChargeRefused` | makeTryOnLook's `ticketFor` + `stillCurrent` (not abortable: `cancelTryOn` only aborts `running`); a refusal is `admit` returning null, which opens the sign-in or buy dialog: runner.ts `tryOnPiece` watches `useAccount`'s dialog during the run and answers `{ kind: 'paywall', need }` (`run.refused`) |
| `PassEnds` | `shootViews` (abortable; a photo only if not aborted) |
| `Settle` | `settle` (refund when nothing was made), `exclusive`'s `finally`, then runner.ts's handler in the same microtasks |

| Constant (guard) | Code | Today |
|---|---|---|
| `WaitForRunEnd` | runner.ts pump: `if (!run?.cur \|\| active \|\| ...) return` (a cancelled run is still `active` until it ends) | TRUE |
| `IgnoreCancelledResult` | runner.ts handler: `if (mine.cancelled \|\| ... \|\| now?.cur !== mine.key) { reconcile(); return; }` | TRUE |
| `ResetOnPhotoChange` | rack.ts `useApp.subscribe`: `dropRun` when photoVersion changes | TRUE |
| `RetryWhenHidden` | runner.ts handler: a failure with `mine.hidden \|\| hidden()` sets `waitVisible` and keeps the piece current | TRUE |
| `PumpOnVisible` | runner.ts `onVisibility`: `pump()` when the tab is visible again | TRUE |
| `StopOnRefusal` | runner.ts handler: `if (outcome.kind === 'paywall')` (before the hidden-tab check) -> rack.ts `paywalled` (`stopLine`, `paywall`); rack.ts's `useAccount.subscribe` resumes once the account can pay (`ResumeRun`) | TRUE |

`npm run formal` runs it after the try-on model: `code` (every property, about 2.6 million states) and one
`broken-*` case per guard, each expected to break the property that guard keeps (without `ResetOnPhotoChange` the
first to break is `CancelledNotFailed`, the aborted try-on counted as failed; `broken-no-reset-stale` checks
`NoStaleResult` alone). The broken cases run on one TLC worker, so the first violation found is the same every run;
with several workers it can be either of two found at the same depth. Bounds: 3 pieces, one photo
change, 2 adds or removes. When runner.ts, line.ts or rack.ts change, check the diff against these tables the same way
as the run's (`git diff <sync commit> -- web/src/rack/runner.ts web/src/rack/line.ts web/src/rack/rack.ts`).

Not covered by the queue model: what happens inside a run (the model above), the wall's own rendering, other tabs,
and how the account comes to pay again (signing in, buying: the model's `ResumeRun` stands for the resume that follows).

Known, by design: Stop, Next-away or Remove during a run's charge can't cancel it (`running` is set after the
charge); the run finishes with its photo, keeps its charge, the rack ignores the result, and the piece's next run
reuses that photo for free (`ChargedHasPhoto` holds).

## Findings

**F1 (fixed in 7910fd6): a partial photo of a replaced photo was put in its look.** In shootView's catch, when a pass
failed after an earlier one worked (`worn.length > 0`, not a cancel), the code awaited `warmHem(...)` (up to 4 s) and
then put the partial photo in the look with no version check. TLC's trace: the top pass finishes; the bottoms pass fails
(the Space is busy, or its garment photo won't load); while the partial's hem warms up the shopper replaces the front
photo (the subscription aborts the run, so warmHem ends at once); the partial photo made from the old picture went into
the look, which the Lookbook shows marked out of date, and the look stayed charged. The success path had the check
(`VersionCheckBeforeShow`); the partial path did not. Now it does (`PartialVersionCheck`): the view becomes "Stopped:
your photos changed." and settle gives the look back. Tests: shoot.test.ts "shows no partial photo of a photo that was
replaced while its hem was worked out" and "gives the look back when its only photo was a partial one of a photo
replaced before it was shown"; `broken-no-partial-check` shows the model still reaches the case.

## Coverage record

- Files: web/src/tryon/shoot.ts (makeTryOnLook, retryTryOnView, addSideView, ticketFor, stillCurrent, settle,
  shootViews, shootView, warmHem, keepPass, reusable, passesNeeded, cancelTryOn, the useApp subscription),
  web/src/tryon/pass.ts (dressPass), web/src/tryon/space.ts (within, runSpace), web/src/look/shoot.ts (exclusive),
  web/src/state/looks.ts (start, setView, addView, restore, doneCount), web/src/account/gate.ts (admit, release),
  api/_lib/ledger.ts (CHARGE_LUA, REFUND_LUA).
- Model: formal/tryon/TryOnRun.tla; runner: formal/tryon/check.sh (TLC v1.7.4, jar sha256 pinned in formal/tlc.sh).
- Rack queue: formal/rack/RackQueue.tla + formal/rack/check.sh; files web/src/rack/runner.ts (reconcile, pump, the
  handler, onVisibility, targetOf), line.ts (firstInLine), rack.ts (start, stop, resume, next, retry, toggle,
  addPieces, wearWith, remove, finished, dropRun).
  Sync commit: step 4 of the rack (2026-12-06: `StopOnRefusal`, `RefusedNotFailed`; step 3 added `WearWith`; 3053b1c,
  step 2, the first).
- Sync commit: 4f106cc536beab5ae7f2dafee5107a0a93a65070 (the own-top preset, 2026-12-06: prepareTop in primePhoto's place; the model was checked against the code
  there). Before that: ab68e56 (priming, 2026-12-06: primePhoto before the top pass's crop and the restore after its composite,
  both non-abortable and in the same waits as the model's `crop` and `composite`; the model was checked against the
  code there). Before that: 7910fd6 (the F1 fix). Since then, all non-abortable and in waits the model already has:
  prepareTop (presetHem.ts: the own top set to one length, then primePhoto) in place of primePhoto, in the crop's wait;
  toneOf and the keepTop decodes inside dressPass, in the composite's wait.