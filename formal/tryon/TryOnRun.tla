------------------------------ MODULE TryOnRun ------------------------------
(***************************************************************************)
(* FitRoom's try-on run in the browser, step by step as the code runs it.  *)
(*                                                                         *)
(* Code: web/src/tryon/shoot.ts (makeTryOnLook, retryTryOnView,            *)
(* addSideView, ticketFor, stillCurrent, shootViews, shootView, settle,    *)
(* keepPass, reusable, the photoVersion subscription), web/src/tryon/      *)
(* pass.ts (dressPass), web/src/tryon/space.ts (within, runSpace),         *)
(* web/src/look/shoot.ts (exclusive), web/src/state/looks.ts (start,       *)
(* setView, restore), web/src/account/gate.ts (admit, release) and, for    *)
(* the look ids of one outfit, api/_lib/ledger.ts (CHARGE_LUA,             *)
(* REFUND_LUA).                                                            *)
(*                                                                         *)
(* JavaScript runs one task at a time, and the code between two awaits     *)
(* runs to the end before anything else happens. Each run action below is *)
(* one such stretch of code, or the event that resumes one. While the run  *)
(* holds the thread (a synchronous stretch, or a continuation already      *)
(* queued as a microtask because its signal was aborted) the shopper can't *)
(* act: see Holding.                                                       *)
(*                                                                         *)
(* One tab, one outfit (so a look's key is its photoVersion), billing on.  *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxVersion,             \* photo changes explored: photoVersion goes 0..MaxVersion
    Garments,               \* garments in the outfit, dressed in turn (top, then bottoms)
    \* The guards. The code today: all TRUE. check.sh also runs broken variants (one guard
    \* FALSE each) to show each property can fail.
    AbortOnPhotoChange,     \* shoot.ts subscription: `running.controller.abort()` when photoVersion moves
    AbortCheckBeforeSend,   \* pass.ts dressPass `if (signal?.aborted) throw cancelledError()`, and
                            \* space.ts within's `if (signal?.aborted) return reject(...)` as runSpace connects
    VersionCheckBeforeShow, \* shoot.ts shootView, after warmHem: `if (input.version !== photoVersion) throw`
    PartialVersionCheck,    \* the same check on the partial-photo path, after its warmHem (finding F1's fix)
    RefundWhenNothingMade   \* shoot.ts settle: `release(ticket)` when doneCount(look) === 0

ASSUME MaxVersion \in Nat /\ Garments \in 1..2
ASSUME \A g \in {AbortOnPhotoChange, AbortCheckBeforeSend, VersionCheckBeforeShow,
                 PartialVersionCheck, RefundWhenNothingMade} : g \in BOOLEAN

Versions == 0..MaxVersion
Views == {"front", "side"}
ViewStates == {"absent", "waiting", "working", "done", "error"}
NoLook == [w \in Views |-> "absent"]

VARIABLES
    pv,         \* useApp photoVersion
    frontOn,    \* a front photo is on screen
    sideOn,     \* a side photo is on screen
    changedAt,  \* [view -> photoVersion when that photo was last replaced or removed]
    busy,       \* useLooks.busy /= null: exclusive's lock, one run at a time
    pc,         \* where the run is
    r,          \* the run's locals
    running,    \* shoot.ts `running` /= null (a shootViews in progress; its version is always r.v)
    passes,     \* shoot.ts `passes`: <<version, view, garments worn>> finished
    looks,      \* useLooks.looks: [version -> [view -> state]]; "absent" = not in the look's order
    inputs,     \* shoot.ts `inputs`: versions with a saved input (canRetryTryOn)
    charged,    \* the ledger's fr:{sub}:looks: look ids charged
    admitted,   \* gate.ts `admitted`: look ids this tab was admitted to
    made,       \* history: look ids a try-on photo was made for
    sentStale,  \* history: a photo went to the Space after it was replaced or removed
    shownStale  \* history: a photo made from a replaced or removed photo was put in its look

vars == <<pv, frontOn, sideOn, changedAt, busy, pc, r, running, passes, looks, inputs,
          charged, admitted, made, sentStale, shownStale>>

(* The run's locals. lid = the look id the run is charged under (lookId of the front photo and
   the garments: one outfit, so the photoVersion at which the front photo was last set). *)
NoRun == [kind |-> "none", v |-> 0, lid |-> 0, order |-> <<>>, vi |-> 0, ticket |-> "none",
          aborted |-> FALSE, prev |-> "absent", worn |-> 0, err |-> "none", prevLook |-> NoLook]

\* Awaits that end as soon as the run's signal aborts (within(..., signal), warmHemLock's listener).
Abortable == {"garment", "body", "connect", "job", "warmHem", "warmHemPartial"}
\* Synchronous stretches between two awaits, split into several steps here.
Sync == {"ticket", "stillCurrent", "shootViews", "viewStart", "afterLoop", "catch", "viewEnd",
         "settle", "afterSettle", "endRun"}
Holding == pc \in Sync \/ (pc \in Abortable /\ r.aborted)

DoneCount(look) == Cardinality({w \in Views : look[w] = "done"})
InOrder(w) == \E i \in 1..Len(r.order) : r.order[i] = w
View == r.order[r.vi]

\* shoot.ts reusable: the most garments already on this view from a finished pass.
Reusable(v, w) ==
    IF \E n \in 1..Garments : <<v, w, n>> \in passes
    THEN CHOOSE n \in 1..Garments : <<v, w, n>> \in passes /\ \A m \in 1..Garments : <<v, w, m>> \in passes => m <= n
    ELSE 0
Need(v, w) == Garments - Reusable(v, w)
\* shoot.ts passesNeeded (an order has at most two views)
PassesNeeded(v, order) == IF Len(order) = 1 THEN Need(v, order[1]) ELSE Need(v, order[1]) + Need(v, order[2])

TypeOK ==
    /\ pv \in Versions /\ frontOn \in BOOLEAN /\ sideOn \in BOOLEAN
    /\ changedAt \in [Views -> Versions]
    /\ busy \in BOOLEAN /\ (busy <=> pc /= "idle")
    /\ running \in BOOLEAN
    /\ passes \subseteq Versions \X Views \X (1..Garments)
    /\ looks \in [Versions -> [Views -> ViewStates]]
    /\ inputs \subseteq Versions
    /\ charged \subseteq Versions /\ admitted \subseteq Versions /\ made \subseteq Versions
    /\ sentStale \in BOOLEAN /\ shownStale \in BOOLEAN

-----------------------------------------------------------------------------
(* The shopper and the browser around the run. None of it can happen while the run holds
   the thread. *)

\* useApp setPhoto / removing a photo: photoVersion + 1, then shoot.ts's subscription.
\* Looks of photos already replaced: the Lookbook may still show the latest, but no step reads them
\* once their run is over, so the model forgets them (fewer states, the same behaviours of everything
\* the properties look at: the history flags keep what happened to them).
Forget(ls, current) == [v \in Versions |-> IF v < current THEN NoLook ELSE ls[v]]

PhotoChanged(w) ==
    /\ pv < MaxVersion
    /\ pv' = pv + 1
    /\ changedAt' = [changedAt EXCEPT ![w] = pv + 1]
    /\ inputs' = {}                                  \* every input holds an older version
    /\ passes' = {p \in passes : p[1] = pv + 1}      \* keeps only the new version's: none
    /\ r' = IF AbortOnPhotoChange /\ running THEN [r EXCEPT !.aborted = TRUE] ELSE r
    /\ looks' = IF busy THEN looks ELSE Forget(looks, pv + 1)

ChangeFront ==
    /\ ~Holding
    /\ \E on \in BOOLEAN : frontOn' = on
    /\ PhotoChanged("front")
    /\ UNCHANGED <<sideOn, busy, pc, running, charged, admitted, made, sentStale, shownStale>>

ChangeSide ==
    /\ ~Holding
    /\ \E on \in BOOLEAN : sideOn' = on
    /\ PhotoChanged("side")
    /\ UNCHANGED <<frontOn, busy, pc, running, charged, admitted, made, sentStale, shownStale>>

\* cancelTryOn: the Cancel link on the developing frame.
Cancel ==
    /\ ~Holding /\ running /\ ~r.aborted
    /\ r' = [r EXCEPT !.aborted = TRUE]
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, pc, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* keepPass drops the oldest finished pass past MAX_PASSES (16). Only keepPass drops passes, and it runs
\* as a pass is composited: between this outfit's runs (other outfits' passes filling the cache) or
\* while this run composites. Any of this outfit's passes may go then.
Evict ==
    /\ ~Holding /\ pc \in {"idle", "composite"}
    /\ \E p \in passes : passes' = passes \ {p}
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, pc, r, running, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* makeTryOnLook (Make my shots / Try On Again): exclusive takes the lock.
StartMake ==
    /\ ~Holding /\ ~busy /\ frontOn
    /\ LET order == IF looks[pv]["side"] /= "absent" /\ sideOn THEN <<"front", "side">> ELSE <<"front">>
       IN r' = [NoRun EXCEPT !.kind = "make", !.v = pv, !.lid = changedAt["front"], !.order = order,
                             !.prevLook = looks[pv]]
    /\ busy' = TRUE /\ pc' = "ticket"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* retryTryOnView: Retry on a photo that failed, while its photos are still on screen.
StartRetry ==
    /\ ~Holding /\ ~busy /\ pv \in inputs
    /\ \E w \in Views :
          /\ looks[pv][w] = "error"
          /\ r' = [NoRun EXCEPT !.kind = "retry", !.v = pv, !.lid = changedAt["front"], !.order = <<w>>]
    /\ busy' = TRUE /\ pc' = "ticket"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* addSideView: "Try your side photo too" (free: no ticket).
StartSide ==
    /\ ~Holding /\ ~busy /\ sideOn /\ pv \in inputs
    /\ looks[pv]["front"] /= "absent" /\ looks[pv]["side"] = "absent"
    /\ looks' = [looks EXCEPT ![pv]["side"] = "waiting"]
    /\ r' = [NoRun EXCEPT !.kind = "side", !.v = pv, !.lid = changedAt["front"], !.order = <<"side">>,
                          !.ticket = "free"]
    /\ busy' = TRUE /\ pc' = "shootViews"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, running, passes, inputs,
                   charged, admitted, made, sentStale, shownStale>>

-----------------------------------------------------------------------------
(* The run. *)

\* ticketFor: no ticket when every pass is already made; else admit (gate.ts): no network when
\* this tab was admitted before, else POST /api/credits charge.
Ticket ==
    /\ pc = "ticket"
    /\ IF PassesNeeded(r.v, r.order) = 0
       THEN r' = [r EXCEPT !.ticket = "free"] /\ pc' = "stillCurrent"
       ELSE IF r.lid \in admitted
            THEN r' = [r EXCEPT !.ticket = "notcharged"] /\ pc' = "stillCurrent"
            ELSE pc' = "charging" /\ UNCHANGED r
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* The charge's answer (account.ts admit -> ledger CHARGE_LUA, atomic).
ChargeAnswered ==
    /\ pc = "charging"
    /\ \/ /\ r.lid \in charged                                 \* 'repeat': charged before
          /\ admitted' = admitted \cup {r.lid}
          /\ r' = [r EXCEPT !.ticket = "notcharged"] /\ pc' = "stillCurrent"
          /\ UNCHANGED charged
       \/ /\ r.lid \notin charged                              \* a free look, or a bought one
          /\ charged' = charged \cup {r.lid} /\ admitted' = admitted \cup {r.lid}
          /\ r' = [r EXCEPT !.ticket = "charged"] /\ pc' = "stillCurrent"
       \/ /\ pc' = "endRun" /\ UNCHANGED <<r, charged, admitted>> \* 401 / 402 / 503: a dialog, no run
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   made, sentStale, shownStale>>

\* stillCurrent: the photos changed while the account was checked -> give the look back, send nothing.
StillCurrent ==
    /\ pc = "stillCurrent"
    /\ IF r.v = pv
       THEN /\ pc' = "shootViews"
            /\ IF r.kind = "make"         \* inputs.set + useLooks start (every view waiting)
               THEN /\ inputs' = inputs \cup {r.v}
                    /\ looks' = [looks EXCEPT ![r.v] = [w \in Views |-> IF InOrder(w) THEN "waiting" ELSE "absent"]]
               ELSE UNCHANGED <<inputs, looks>>
            /\ UNCHANGED admitted
       ELSE /\ admitted' = IF r.ticket = "free" THEN admitted ELSE admitted \ {r.lid}   \* release
            /\ pc' = IF r.ticket = "charged" THEN "staleRefund" ELSE "endRun"
            /\ UNCHANGED <<inputs, looks>>
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, charged, made, sentStale, shownStale>>

\* The refund's answer (REFUND_LUA; assumed within REFUND_WINDOW_MS and reachable).
RefundAnswered ==
    /\ pc \in {"staleRefund", "settleRefund"}
    /\ charged' = charged \ {r.lid}
    /\ pc' = IF pc = "staleRefund" THEN "endRun" ELSE "afterSettle"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   admitted, made, sentStale, shownStale>>

\* shootViews: a new AbortController becomes `running`.
ShootViews ==
    /\ pc = "shootViews"
    /\ running' = TRUE
    /\ r' = [r EXCEPT !.aborted = FALSE, !.vi = 1]
    /\ pc' = "viewStart"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* shootView's start: previous, reused, "working".
ViewStart ==
    /\ pc = "viewStart"
    /\ LET n == Reusable(r.v, View)
       IN /\ r' = [r EXCEPT !.prev = looks[r.v][View], !.worn = n, !.err = "none"]
          /\ pc' = IF n = Garments THEN "afterLoop" ELSE "garment"
    /\ looks' = [looks EXCEPT ![r.v][View] = "working"]
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* An abortable await rejects as soon as the signal aborts (within's listener, or its up-front check
\* on entry); the catch is a microtask, so nothing else happens first. warmHem resolves instead.
Rejected ==
    /\ pc \in Abortable \ {"warmHem", "warmHemPartial"} /\ r.aborted
    /\ r' = [r EXCEPT !.err = "cancel"] /\ pc' = "catch"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* Steps that only move pc (an await ended normally).
Moves(from, to) ==
    /\ pc = from /\ pc' = to
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

Fails(from, e) ==
    /\ pc = from /\ r' = [r EXCEPT !.err = e] /\ pc' = "catch"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

GarmentLoaded == ~r.aborted /\ Moves("garment", "body")       \* within(garmentPhoto(...), signal)
GarmentFailed == ~r.aborted /\ Fails("garment", "fail")
BodyFound     == ~r.aborted /\ Moves("body", "crop")          \* landmarks, or null after BODY_WAIT_MS

\* dressPass: frameFor + cropImage end (not abortable), then the abort check, then runSpace connects. The front's top
\* pass first awaits primePhoto (prime.ts, not abortable) and checks the signal: the same wait, the same check.
Cropped ==
    /\ pc = "crop"
    /\ IF r.aborted /\ AbortCheckBeforeSend
       THEN r' = [r EXCEPT !.err = "cancel"] /\ pc' = "catch"
       ELSE UNCHANGED r /\ pc' = IF r.aborted THEN "connectBlind" ELSE "connect"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* runSpace: connected, then app.submit(...) in the same stretch: the photo leaves the device.
\* connectBlind (broken variant only): the abort came before within was called, and nothing checks it.
Submitted ==
    /\ \/ pc = "connect" /\ ~r.aborted
       \/ pc = "connectBlind"
    /\ sentStale' = (sentStale \/ changedAt[View] > r.v)
    /\ pc' = "job"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, admitted, made, shownStale>>

ConnectFailed == ~r.aborted /\ Fails("connect", "fail")
JobDone       == ~r.aborted /\ Moves("job", "composite")      \* result downloaded
JobFailed     == ~r.aborted /\ (Fails("job", "fail") \/ Fails("job", "quota"))

\* compositePass ends (not abortable), then a primed top pass's restore (not abortable; a failure is CompositeFailed);
\* keepPass, worn + 1, next garment or done.
Composited ==
    /\ pc = "composite"
    /\ passes' = passes \cup {<<r.v, View, r.worn + 1>>}
    /\ r' = [r EXCEPT !.worn = r.worn + 1]
    /\ pc' = IF r.worn + 1 = Garments THEN "afterLoop" ELSE "garment"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>
CompositeFailed == Fails("composite", "fail")

\* Every garment on: `found ??= ...` may wait for the landmarks (not abortable), then warmHem.
AfterLoop ==
    /\ pc = "afterLoop"
    /\ IF r.aborted THEN pc' = "warmHem" ELSE pc' \in {"hemBody", "warmHem"}
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>
HemBodyFound == Moves("hemBody", "warmHem")

\* looks.setView(key, view, done): a try-on photo is put in the look.
Show(w) ==
    /\ looks' = [looks EXCEPT ![r.v][w] = "done"]
    /\ made' = made \cup {r.lid}
    /\ shownStale' = (shownStale \/ changedAt[w] > r.v)

\* warmHem ends (on its own, or at once when the signal aborts); the version check; the photo.
HemWarmed ==
    /\ pc = "warmHem"
    /\ IF VersionCheckBeforeShow /\ r.v /= pv
       THEN r' = [r EXCEPT !.err = "cancel"] /\ pc' = "catch" /\ UNCHANGED <<looks, made, shownStale>>
       ELSE r' = [r EXCEPT !.err = "none"] /\ pc' = "viewEnd" /\ Show(View)
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, inputs,
                   charged, admitted, sentStale>>

\* shootView's catch.
Catch ==
    /\ pc = "catch"
    /\ IF r.aborted /\ r.v /= pv                    \* "Stopped: your photos changed."
       THEN looks' = [looks EXCEPT ![r.v][View] = "error"] /\ pc' = "viewEnd" /\ UNCHANGED <<made, shownStale>>
       ELSE IF r.worn > 0                           \* a partial photo
            THEN IF r.err /= "cancel"
                 THEN pc' = "warmHemPartial" /\ UNCHANGED <<looks, made, shownStale>>
                 ELSE pc' = "viewEnd" /\ Show(View)
            ELSE IF r.prev = "done"                 \* a retry that made nothing keeps the photo there
                 THEN looks' = [looks EXCEPT ![r.v][View] = "done"] /\ pc' = "viewEnd" /\ UNCHANGED <<made, shownStale>>
                 ELSE looks' = [looks EXCEPT ![r.v][View] = "error"] /\ pc' = "viewEnd" /\ UNCHANGED <<made, shownStale>>
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, inputs,
                   charged, admitted, sentStale>>

\* The partial photo's warmHem ends; the version check (PartialVersionCheck); the partial photo.
PartialWarmed ==
    /\ pc = "warmHemPartial"
    /\ pc' = "viewEnd"
    /\ IF PartialVersionCheck /\ r.v /= pv
       THEN looks' = [looks EXCEPT ![r.v][View] = "error"] /\ UNCHANGED <<made, shownStale>>
       ELSE Show(View)
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, inputs,
                   charged, admitted, sentStale>>

\* shootViews' loop: next view, or stop (quota, cancelled, aborted) and mark the rest; finally
\* `running = null`.
ViewEnd ==
    /\ pc = "viewEnd"
    /\ LET stop == r.err \in {"quota", "cancel"} \/ r.aborted
       IN IF ~stop /\ r.vi < Len(r.order)
          THEN r' = [r EXCEPT !.vi = r.vi + 1] /\ pc' = "viewStart" /\ UNCHANGED <<looks, running>>
          ELSE /\ looks' = [looks EXCEPT ![r.v] =
                              [w \in Views |-> IF stop /\ (\E i \in (r.vi + 1)..Len(r.order) : r.order[i] = w)
                                                  /\ looks[r.v][w] /= "done"
                                               THEN "error" ELSE looks[r.v][w]]]
               /\ running' = FALSE
               /\ pc' = IF r.kind = "side" THEN "endRun" ELSE "settle"
               /\ UNCHANGED r
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, passes, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* settle: give the look back when the try-on made no photo at all.
Settle ==
    /\ pc = "settle"
    /\ IF RefundWhenNothingMade /\ r.ticket /= "free" /\ DoneCount(looks[r.v]) = 0
       THEN /\ admitted' = admitted \ {r.lid}
            /\ pc' = IF r.ticket = "charged" THEN "settleRefund" ELSE "afterSettle"
       ELSE pc' = "afterSettle" /\ UNCHANGED admitted
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, made, sentStale, shownStale>>

\* makeTryOnLook: a reshoot that made nothing puts the earlier photos back.
AfterSettle ==
    /\ pc = "afterSettle"
    /\ looks' = IF r.kind = "make" /\ DoneCount(r.prevLook) > 0 /\ DoneCount(looks[r.v]) = 0
                THEN [looks EXCEPT ![r.v] = r.prevLook] ELSE looks
    /\ pc' = "endRun"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, inputs,
                   charged, admitted, made, sentStale, shownStale>>

\* exclusive's finally: the lock is released.
EndRun ==
    /\ pc = "endRun"
    /\ busy' = FALSE /\ pc' = "idle" /\ r' = NoRun
    /\ looks' = Forget(looks, pv)
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, running, passes, inputs,
                   charged, admitted, made, sentStale, shownStale>>

-----------------------------------------------------------------------------
Init ==
    /\ pv = 0 /\ frontOn = TRUE /\ sideOn \in BOOLEAN
    /\ changedAt = [w \in Views |-> 0]
    /\ busy = FALSE /\ pc = "idle" /\ r = NoRun /\ running = FALSE
    /\ passes = {} /\ looks = [v \in Versions |-> NoLook] /\ inputs = {}
    /\ charged = {} /\ admitted = {} /\ made = {}
    /\ sentStale = FALSE /\ shownStale = FALSE

Shopper == ChangeFront \/ ChangeSide \/ Cancel \/ Evict \/ StartMake \/ StartRetry \/ StartSide

Run ==
    \/ Ticket \/ ChargeAnswered \/ StillCurrent \/ RefundAnswered \/ ShootViews \/ ViewStart
    \/ Rejected \/ GarmentLoaded \/ GarmentFailed \/ BodyFound \/ Cropped \/ Submitted
    \/ ConnectFailed \/ JobDone \/ JobFailed \/ Composited \/ CompositeFailed \/ AfterLoop
    \/ HemBodyFound \/ HemWarmed \/ Catch \/ PartialWarmed \/ ViewEnd \/ Settle \/ AfterSettle
    \/ EndRun

Next == Shopper \/ Run

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* The properties. *)

\* A photo the shopper replaced or removed never goes to the try-on Space afterwards.
NoStaleSend == ~sentStale

\* No try-on photo made from a photo the shopper replaced or removed is put in its look afterwards
\* (the Lookbook shows the latest look, marked out of date, after the photos change).
NoStaleShown == ~shownStale

\* When no try-on is running, every look still charged to the account made a photo.
ChargedHasPhoto == pc = "idle" => charged \subseteq made

=============================================================================
