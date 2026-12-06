------------------------------ MODULE TryOnRun ------------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxVersion,
    Garments,
    AbortOnPhotoChange,
    AbortCheckBeforeSend,
    VersionCheckBeforeShow,
    PartialVersionCheck,
    RefundWhenNothingMade

ASSUME MaxVersion \in Nat /\ Garments \in 1..2
ASSUME \A g \in {AbortOnPhotoChange, AbortCheckBeforeSend, VersionCheckBeforeShow,
                 PartialVersionCheck, RefundWhenNothingMade} : g \in BOOLEAN

Versions == 0..MaxVersion
Views == {"front", "side"}
ViewStates == {"absent", "waiting", "working", "done", "error"}
NoLook == [w \in Views |-> "absent"]

VARIABLES
    pv,
    frontOn,
    sideOn,
    changedAt,
    busy,
    pc,
    r,
    running,
    passes,
    looks,
    inputs,
    charged,
    admitted,
    made,
    sentStale,
    shownStale

vars == <<pv, frontOn, sideOn, changedAt, busy, pc, r, running, passes, looks, inputs,
          charged, admitted, made, sentStale, shownStale>>

NoRun == [kind |-> "none", v |-> 0, lid |-> 0, order |-> <<>>, vi |-> 0, ticket |-> "none",
          aborted |-> FALSE, prev |-> "absent", worn |-> 0, err |-> "none", prevLook |-> NoLook]

Abortable == {"garment", "body", "connect", "job", "warmHem", "warmHemPartial"}
Sync == {"ticket", "stillCurrent", "shootViews", "viewStart", "afterLoop", "catch", "viewEnd",
         "settle", "afterSettle", "endRun"}
Holding == pc \in Sync \/ (pc \in Abortable /\ r.aborted)

DoneCount(look) == Cardinality({w \in Views : look[w] = "done"})
InOrder(w) == \E i \in 1..Len(r.order) : r.order[i] = w
View == r.order[r.vi]

Reusable(v, w) ==
    IF \E n \in 1..Garments : <<v, w, n>> \in passes
    THEN CHOOSE n \in 1..Garments : <<v, w, n>> \in passes /\ \A m \in 1..Garments : <<v, w, m>> \in passes => m <= n
    ELSE 0
Need(v, w) == Garments - Reusable(v, w)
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

Forget(ls, current) == [v \in Versions |-> IF v < current THEN NoLook ELSE ls[v]]

PhotoChanged(w) ==
    /\ pv < MaxVersion
    /\ pv' = pv + 1
    /\ changedAt' = [changedAt EXCEPT ![w] = pv + 1]
    /\ inputs' = {}
    /\ passes' = {p \in passes : p[1] = pv + 1}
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

Cancel ==
    /\ ~Holding /\ running /\ ~r.aborted
    /\ r' = [r EXCEPT !.aborted = TRUE]
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, pc, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

Evict ==
    /\ ~Holding /\ pc \in {"idle", "composite"}
    /\ \E p \in passes : passes' = passes \ {p}
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, pc, r, running, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

StartMake ==
    /\ ~Holding /\ ~busy /\ frontOn
    /\ LET order == IF looks[pv]["side"] /= "absent" /\ sideOn THEN <<"front", "side">> ELSE <<"front">>
       IN r' = [NoRun EXCEPT !.kind = "make", !.v = pv, !.lid = changedAt["front"], !.order = order,
                             !.prevLook = looks[pv]]
    /\ busy' = TRUE /\ pc' = "ticket"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

StartRetry ==
    /\ ~Holding /\ ~busy /\ pv \in inputs
    /\ \E w \in Views :
          /\ looks[pv][w] = "error"
          /\ r' = [NoRun EXCEPT !.kind = "retry", !.v = pv, !.lid = changedAt["front"], !.order = <<w>>]
    /\ busy' = TRUE /\ pc' = "ticket"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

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

Ticket ==
    /\ pc = "ticket"
    /\ IF PassesNeeded(r.v, r.order) = 0
       THEN r' = [r EXCEPT !.ticket = "free"] /\ pc' = "stillCurrent"
       ELSE IF r.lid \in admitted
            THEN r' = [r EXCEPT !.ticket = "notcharged"] /\ pc' = "stillCurrent"
            ELSE pc' = "charging" /\ UNCHANGED r
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

ChargeAnswered ==
    /\ pc = "charging"
    /\ \/ /\ r.lid \in charged
          /\ admitted' = admitted \cup {r.lid}
          /\ r' = [r EXCEPT !.ticket = "notcharged"] /\ pc' = "stillCurrent"
          /\ UNCHANGED charged
       \/ /\ r.lid \notin charged
          /\ charged' = charged \cup {r.lid} /\ admitted' = admitted \cup {r.lid}
          /\ r' = [r EXCEPT !.ticket = "charged"] /\ pc' = "stillCurrent"
       \/ /\ pc' = "endRun" /\ UNCHANGED <<r, charged, admitted>>
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   made, sentStale, shownStale>>

StillCurrent ==
    /\ pc = "stillCurrent"
    /\ IF r.v = pv
       THEN /\ pc' = "shootViews"
            /\ IF r.kind = "make"
               THEN /\ inputs' = inputs \cup {r.v}
                    /\ looks' = [looks EXCEPT ![r.v] = [w \in Views |-> IF InOrder(w) THEN "waiting" ELSE "absent"]]
               ELSE UNCHANGED <<inputs, looks>>
            /\ UNCHANGED admitted
       ELSE /\ admitted' = IF r.ticket = "free" THEN admitted ELSE admitted \ {r.lid}
            /\ pc' = IF r.ticket = "charged" THEN "staleRefund" ELSE "endRun"
            /\ UNCHANGED <<inputs, looks>>
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, charged, made, sentStale, shownStale>>

RefundAnswered ==
    /\ pc \in {"staleRefund", "settleRefund"}
    /\ charged' = charged \ {r.lid}
    /\ pc' = IF pc = "staleRefund" THEN "endRun" ELSE "afterSettle"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   admitted, made, sentStale, shownStale>>

ShootViews ==
    /\ pc = "shootViews"
    /\ running' = TRUE
    /\ r' = [r EXCEPT !.aborted = FALSE, !.vi = 1]
    /\ pc' = "viewStart"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

ViewStart ==
    /\ pc = "viewStart"
    /\ LET n == Reusable(r.v, View)
       IN /\ r' = [r EXCEPT !.prev = looks[r.v][View], !.worn = n, !.err = "none"]
          /\ pc' = IF n = Garments THEN "afterLoop" ELSE "garment"
    /\ looks' = [looks EXCEPT ![r.v][View] = "working"]
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, inputs,
                   charged, admitted, made, sentStale, shownStale>>

Rejected ==
    /\ pc \in Abortable \ {"warmHem", "warmHemPartial"} /\ r.aborted
    /\ r' = [r EXCEPT !.err = "cancel"] /\ pc' = "catch"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

Moves(from, to) ==
    /\ pc = from /\ pc' = to
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

Fails(from, e) ==
    /\ pc = from /\ r' = [r EXCEPT !.err = e] /\ pc' = "catch"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

GarmentLoaded == ~r.aborted /\ Moves("garment", "body")
GarmentFailed == ~r.aborted /\ Fails("garment", "fail")
BodyFound     == ~r.aborted /\ Moves("body", "crop")

Cropped ==
    /\ pc = "crop"
    /\ IF r.aborted /\ AbortCheckBeforeSend
       THEN r' = [r EXCEPT !.err = "cancel"] /\ pc' = "catch"
       ELSE UNCHANGED r /\ pc' = IF r.aborted THEN "connectBlind" ELSE "connect"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>

Submitted ==
    /\ \/ pc = "connect" /\ ~r.aborted
       \/ pc = "connectBlind"
    /\ sentStale' = (sentStale \/ changedAt[View] > r.v)
    /\ pc' = "job"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, admitted, made, shownStale>>

ConnectFailed == ~r.aborted /\ Fails("connect", "fail")
JobDone       == ~r.aborted /\ Moves("job", "composite")
JobFailed     == ~r.aborted /\ (Fails("job", "fail") \/ Fails("job", "quota"))

Composited ==
    /\ pc = "composite"
    /\ passes' = passes \cup {<<r.v, View, r.worn + 1>>}
    /\ r' = [r EXCEPT !.worn = r.worn + 1]
    /\ pc' = IF r.worn + 1 = Garments THEN "afterLoop" ELSE "garment"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>
CompositeFailed == Fails("composite", "fail")

AfterLoop ==
    /\ pc = "afterLoop"
    /\ IF r.aborted THEN pc' = "warmHem" ELSE pc' \in {"hemBody", "warmHem"}
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, admitted, made, sentStale, shownStale>>
HemBodyFound == Moves("hemBody", "warmHem")

Show(w) ==
    /\ looks' = [looks EXCEPT ![r.v][w] = "done"]
    /\ made' = made \cup {r.lid}
    /\ shownStale' = (shownStale \/ changedAt[w] > r.v)

HemWarmed ==
    /\ pc = "warmHem"
    /\ IF VersionCheckBeforeShow /\ r.v /= pv
       THEN r' = [r EXCEPT !.err = "cancel"] /\ pc' = "catch" /\ UNCHANGED <<looks, made, shownStale>>
       ELSE r' = [r EXCEPT !.err = "none"] /\ pc' = "viewEnd" /\ Show(View)
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, running, passes, inputs,
                   charged, admitted, sentStale>>

Catch ==
    /\ pc = "catch"
    /\ IF r.aborted /\ r.v /= pv
       THEN looks' = [looks EXCEPT ![r.v][View] = "error"] /\ pc' = "viewEnd" /\ UNCHANGED <<made, shownStale>>
       ELSE IF r.worn > 0
            THEN IF r.err /= "cancel"
                 THEN pc' = "warmHemPartial" /\ UNCHANGED <<looks, made, shownStale>>
                 ELSE pc' = "viewEnd" /\ Show(View)
            ELSE IF r.prev = "done"
                 THEN looks' = [looks EXCEPT ![r.v][View] = "done"] /\ pc' = "viewEnd" /\ UNCHANGED <<made, shownStale>>
                 ELSE looks' = [looks EXCEPT ![r.v][View] = "error"] /\ pc' = "viewEnd" /\ UNCHANGED <<made, shownStale>>
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, inputs,
                   charged, admitted, sentStale>>

PartialWarmed ==
    /\ pc = "warmHemPartial"
    /\ pc' = "viewEnd"
    /\ IF PartialVersionCheck /\ r.v /= pv
       THEN looks' = [looks EXCEPT ![r.v][View] = "error"] /\ UNCHANGED <<made, shownStale>>
       ELSE Show(View)
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, inputs,
                   charged, admitted, sentStale>>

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

Settle ==
    /\ pc = "settle"
    /\ IF RefundWhenNothingMade /\ r.ticket /= "free" /\ DoneCount(looks[r.v]) = 0
       THEN /\ admitted' = admitted \ {r.lid}
            /\ pc' = IF r.ticket = "charged" THEN "settleRefund" ELSE "afterSettle"
       ELSE pc' = "afterSettle" /\ UNCHANGED admitted
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, looks, inputs,
                   charged, made, sentStale, shownStale>>

AfterSettle ==
    /\ pc = "afterSettle"
    /\ looks' = IF r.kind = "make" /\ DoneCount(r.prevLook) > 0 /\ DoneCount(looks[r.v]) = 0
                THEN [looks EXCEPT ![r.v] = r.prevLook] ELSE looks
    /\ pc' = "endRun"
    /\ UNCHANGED <<pv, frontOn, sideOn, changedAt, busy, r, running, passes, inputs,
                   charged, admitted, made, sentStale, shownStale>>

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

NoStaleSend == ~sentStale

NoStaleShown == ~shownStale

ChargedHasPhoto == pc = "idle" => charged \subseteq made

=============================================================================
