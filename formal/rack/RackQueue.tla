------------------------------ MODULE RackQueue ------------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Pieces,
    MaxVersion,
    MaxEdits,
    WaitForRunEnd,
    IgnoreCancelledResult,
    ResetOnPhotoChange,
    RetryWhenHidden,
    PumpOnVisible,
    StopOnRefusal

ASSUME Pieces \subseteq Nat /\ 0 \notin Pieces /\ MaxVersion \in Nat /\ MaxEdits \in Nat
ASSUME \A g \in {WaitForRunEnd, IgnoreCancelledResult, ResetOnPhotoChange, RetryWhenHidden, PumpOnVisible, StopOnRefusal} :
          g \in BOOLEAN

Versions == 0..MaxVersion
Looks == Pieces \X Versions
Phases == {"none", "charge", "pass", "settle"}

VARIABLES
    pv,
    hidden,
    pieces,
    edits,
    runOn,
    cur,
    q,
    fin,
    failed,
    stopped,
    doneV,
    active,
    waitVisible,
    run,
    charged,
    admitted,
    made,
    swallowed,
    cancelledFailed,
    hiddenFailed,
    refusedFailed

vars == <<pv, hidden, pieces, edits, runOn, cur, q, fin, failed, stopped, doneV, active, waitVisible,
          run, charged, admitted, made, swallowed, cancelledFailed, hiddenFailed, refusedFailed>>

NoActive == [p |-> 0, cancelled |-> FALSE, hidden |-> FALSE]
NoRun == [p |-> 0, v |-> 0, phase |-> "none", aborted |-> FALSE, ticket |-> "none", madeIt |-> FALSE,
          hiddenSeen |-> FALSE, refused |-> FALSE]

Busy == run.phase /= "none"

SeqOf(S) == [i \in 1..Cardinality(S) |-> CHOOSE x \in S : Cardinality({y \in S : y < x}) = i - 1]
Range(s) == {s[i] : i \in 1..Len(s)}
Without(s, k) == SelectSeq(s, LAMBDA x : x /= k)
HeadOr(s) == IF Len(s) = 0 THEN 0 ELSE Head(s)
TailOr(s) == IF Len(s) = 0 THEN <<>> ELSE Tail(s)

TypeOK ==
    /\ pv \in Versions /\ hidden \in BOOLEAN
    /\ pieces \subseteq Pieces /\ edits \in 0..MaxEdits
    /\ runOn \in BOOLEAN /\ cur \in Pieces \cup {0} /\ Range(q) \subseteq Pieces
    /\ fin \subseteq Pieces /\ failed \subseteq fin /\ stopped \in BOOLEAN
    /\ doneV \in [Pieces -> Versions]
    /\ active.p \in Pieces \cup {0} /\ active.cancelled \in BOOLEAN /\ active.hidden \in BOOLEAN
    /\ waitVisible \in BOOLEAN
    /\ run.p \in Pieces \cup {0} /\ run.v \in Versions /\ run.phase \in Phases
    /\ run.ticket \in {"none", "free", "paid"}
    /\ charged \subseteq Looks /\ admitted \subseteq Looks /\ made \subseteq Looks
    /\ swallowed \in BOOLEAN /\ cancelledFailed \in BOOLEAN /\ hiddenFailed \in BOOLEAN /\ refusedFailed \in BOOLEAN

-----------------------------------------------------------------------------

Apply(nPv, nHidden, nPieces, nOn, nCur, nQ, nFin, nFailed, nStopped, nDoneV, act, wv, rn) ==
    LET cancelNow == act.p /= 0 /\ ~act.cancelled /\ (~nOn \/ nCur /= act.p)
        act2 == IF cancelNow THEN [act EXCEPT !.cancelled = TRUE] ELSE act
        rn2 == IF cancelNow /\ rn.phase = "pass" THEN [rn EXCEPT !.aborted = TRUE] ELSE rn
        free == IF WaitForRunEnd THEN act2.p = 0 ELSE act2.p = 0 \/ act2.cancelled
        pump == nOn /\ nCur /= 0 /\ nCur \in nPieces /\ free /\ ~(wv /\ nHidden)
    IN /\ pv' = nPv /\ hidden' = nHidden /\ pieces' = nPieces
       /\ runOn' = nOn /\ cur' = nCur /\ q' = nQ /\ fin' = nFin /\ failed' = nFailed
       /\ stopped' = nStopped /\ doneV' = nDoneV
       /\ IF pump /\ rn2.phase /= "none"
          THEN /\ swallowed' = TRUE
               /\ active' = act2 /\ waitVisible' = wv /\ run' = rn2
          ELSE /\ UNCHANGED swallowed
               /\ IF pump
                  THEN /\ active' = [p |-> nCur, cancelled |-> FALSE, hidden |-> nHidden]
                       /\ waitVisible' = FALSE
                       /\ run' = [NoRun EXCEPT !.p = nCur, !.v = nPv, !.phase = "charge", !.hiddenSeen = nHidden]
                  ELSE /\ active' = act2 /\ waitVisible' = wv /\ run' = rn2

Keep(nPieces, nOn, nCur, nQ, nFin, nFailed, nStopped) ==
    Apply(pv, hidden, nPieces, nOn, nCur, nQ, nFin, nFailed, nStopped, doneV, active, waitVisible, run)

AddLine(k) ==
    IF k = cur \/ k \in Range(q) \/ k \in fin THEN <<cur, q>>
    ELSE IF cur = 0 /\ ~stopped THEN <<k, q>>
    ELSE <<cur, Append(q, k)>>

FirstLine(k) ==
    IF k = cur \/ k \in Range(q) \/ k \in fin THEN <<cur, q>>
    ELSE IF cur = 0 /\ ~stopped THEN <<k, q>>
    ELSE <<cur, <<k>> \o q>>

-----------------------------------------------------------------------------

AddPiece ==
    /\ edits < MaxEdits
    /\ \E k \in Pieces \ pieces :
          LET l == IF runOn THEN AddLine(k) ELSE <<cur, q>>
          IN Keep(pieces \cup {k}, runOn, l[1], l[2], fin, failed, stopped)
    /\ edits' = edits + 1
    /\ UNCHANGED <<charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

RemovePiece ==
    /\ edits < MaxEdits
    /\ \E k \in pieces :
          LET nq == Without(q, k)
              nCur == IF cur = k THEN (IF stopped THEN 0 ELSE HeadOr(nq)) ELSE cur
              nq2 == IF cur = k /\ ~stopped THEN TailOr(nq) ELSE nq
          IN IF runOn
             THEN Keep(pieces \ {k}, runOn, nCur, nq2, fin \ {k}, failed \ {k}, stopped)
             ELSE Keep(pieces \ {k}, runOn, cur, q, fin, failed, stopped)
    /\ edits' = edits + 1
    /\ UNCHANGED <<charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

WearWith ==
    /\ runOn /\ edits < MaxEdits
    /\ \E k \in Pieces \ pieces :
          LET l == FirstLine(k)
          IN Keep(pieces \cup {k}, runOn, l[1], l[2], fin, failed, stopped)
    /\ edits' = edits + 1
    /\ UNCHANGED <<charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

StartRun ==
    /\ ~runOn /\ pieces /= {}
    /\ LET s == SeqOf(pieces)
       IN Keep(pieces, TRUE, Head(s), Tail(s), {}, {}, FALSE)
    /\ UNCHANGED <<edits, charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

StopRun ==
    /\ runOn /\ ~stopped
    /\ Keep(pieces, runOn, 0, IF cur = 0 THEN q ELSE <<cur>> \o q, fin, failed, TRUE)
    /\ UNCHANGED <<edits, charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

ResumeRun ==
    /\ runOn /\ stopped
    /\ Keep(pieces, runOn, HeadOr(q), TailOr(q), fin, failed, FALSE)
    /\ UNCHANGED <<edits, charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

NextPiece ==
    /\ runOn
    /\ \E k \in Range(q) : Keep(pieces, runOn, cur, <<k>> \o Without(q, k), fin, failed, stopped)
    /\ UNCHANGED <<edits, charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

RetryPiece ==
    /\ runOn
    /\ \E k \in failed :
          IF cur /= 0 \/ stopped
          THEN Keep(pieces, runOn, cur, <<k>> \o q, fin \ {k}, failed \ {k}, stopped)
          ELSE Keep(pieces, runOn, k, q, fin \ {k}, failed \ {k}, stopped)
    /\ UNCHANGED <<edits, charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

ChangePhoto ==
    /\ pv < MaxVersion
    /\ LET rn == IF run.phase = "pass" THEN [run EXCEPT !.aborted = TRUE] ELSE run
       IN IF ResetOnPhotoChange /\ runOn
          THEN Apply(pv + 1, hidden, pieces, FALSE, 0, <<>>, {}, {}, FALSE, doneV, active, waitVisible, rn)
          ELSE Apply(pv + 1, hidden, pieces, runOn, cur, q, fin, failed, stopped, doneV, active, waitVisible, rn)
    /\ UNCHANGED <<edits, charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

Hide ==
    /\ ~hidden
    /\ hidden' = TRUE
    /\ active' = IF active.p /= 0 THEN [active EXCEPT !.hidden = TRUE] ELSE active
    /\ run' = IF Busy THEN [run EXCEPT !.hiddenSeen = TRUE] ELSE run
    /\ UNCHANGED <<pv, pieces, edits, runOn, cur, q, fin, failed, stopped, doneV, waitVisible,
                   charged, admitted, made, swallowed, cancelledFailed, hiddenFailed, refusedFailed>>

Show ==
    /\ hidden
    /\ IF PumpOnVisible
       THEN Apply(pv, FALSE, pieces, runOn, cur, q, fin, failed, stopped, doneV, active, waitVisible, run)
       ELSE /\ hidden' = FALSE
            /\ UNCHANGED <<pv, pieces, runOn, cur, q, fin, failed, stopped, doneV, active, waitVisible,
                           run, swallowed>>
    /\ UNCHANGED <<edits, charged, admitted, made, cancelledFailed, hiddenFailed, refusedFailed>>

-----------------------------------------------------------------------------

ChargeAnswered ==
    /\ run.phase = "charge"
    /\ LET look == <<run.p, run.v>>
           paid == look \notin admitted
       IN /\ charged' = IF paid THEN charged \cup {look} ELSE charged
          /\ admitted' = admitted \cup {look}
          /\ run' = [run EXCEPT !.ticket = IF paid THEN "paid" ELSE "free",
                                !.phase = IF run.v = pv THEN "pass" ELSE "settle"]
    /\ UNCHANGED <<pv, hidden, pieces, edits, runOn, cur, q, fin, failed, stopped, doneV, active, waitVisible,
                   made, swallowed, cancelledFailed, hiddenFailed, refusedFailed>>

ChargeRefused ==
    /\ run.phase = "charge"
    /\ run' = [run EXCEPT !.phase = "settle", !.refused = TRUE]
    /\ UNCHANGED <<pv, hidden, pieces, edits, runOn, cur, q, fin, failed, stopped, doneV, active, waitVisible,
                   charged, admitted, made, swallowed, cancelledFailed, hiddenFailed, refusedFailed>>

PassEnds ==
    /\ run.phase = "pass"
    /\ \E ok \in BOOLEAN :
          LET photo == ok /\ ~run.aborted
          IN /\ run' = [run EXCEPT !.phase = "settle", !.madeIt = photo]
             /\ made' = IF photo THEN made \cup {<<run.p, run.v>>} ELSE made
    /\ UNCHANGED <<pv, hidden, pieces, edits, runOn, cur, q, fin, failed, stopped, doneV, active, waitVisible,
                   charged, admitted, swallowed, cancelledFailed, hiddenFailed, refusedFailed>>

Settle ==
    /\ run.phase = "settle"
    /\ LET look == <<run.p, run.v>>
           refund == run.ticket = "paid" /\ ~run.madeIt
           ignore == IgnoreCancelledResult /\ (active.cancelled \/ ~runOn \/ cur /= run.p)
           paywall == StopOnRefusal /\ ~ignore /\ run.refused /\ runOn /\ cur = run.p
           later == ~ignore /\ ~paywall /\ ~run.madeIt /\ RetryWhenHidden /\ (active.hidden \/ hidden)
           finish == ~ignore /\ ~paywall /\ ~later /\ runOn /\ cur = run.p
           nq == q
       IN /\ charged' = IF refund THEN charged \ {look} ELSE charged
          /\ admitted' = IF refund THEN admitted \ {look} ELSE admitted
          /\ cancelledFailed' = (cancelledFailed \/ (finish /\ ~run.madeIt /\ (run.aborted \/ active.cancelled)))
          /\ hiddenFailed' = (hiddenFailed \/ (finish /\ ~run.madeIt /\ run.hiddenSeen))
          /\ refusedFailed' = (refusedFailed \/ (finish /\ run.refused))
          /\ IF paywall
             THEN Apply(pv, hidden, pieces, runOn, 0, <<run.p>> \o q, fin, failed, TRUE, doneV, NoActive, waitVisible, NoRun)
             ELSE IF finish
             THEN Apply(pv, hidden, pieces, runOn, HeadOr(nq), TailOr(nq), fin \cup {run.p},
                        IF run.madeIt THEN failed \ {run.p} ELSE failed \cup {run.p}, stopped,
                        [doneV EXCEPT ![run.p] = run.v], NoActive, waitVisible, NoRun)
             ELSE Apply(pv, hidden, pieces, runOn, cur, q, fin, failed, stopped, doneV, NoActive,
                        waitVisible \/ later, NoRun)
    /\ UNCHANGED <<edits, made>>

-----------------------------------------------------------------------------

Init ==
    /\ pv = 0 /\ hidden = FALSE /\ pieces = Pieces /\ edits = 0
    /\ runOn = FALSE /\ cur = 0 /\ q = <<>> /\ fin = {} /\ failed = {} /\ stopped = FALSE
    /\ doneV = [k \in Pieces |-> 0]
    /\ active = NoActive /\ waitVisible = FALSE /\ run = NoRun
    /\ charged = {} /\ admitted = {} /\ made = {}
    /\ swallowed = FALSE /\ cancelledFailed = FALSE /\ hiddenFailed = FALSE /\ refusedFailed = FALSE

Next ==
    \/ AddPiece \/ WearWith \/ RemovePiece \/ StartRun \/ StopRun \/ ResumeRun \/ NextPiece \/ RetryPiece
    \/ ChangePhoto \/ Hide \/ Show
    \/ ChargeAnswered \/ ChargeRefused \/ PassEnds \/ Settle

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

NoSwallowedStart == ~swallowed

CancelledNotFailed == ~cancelledFailed

NoHiddenFailure == ~hiddenFailed

RefusedNotFailed == ~refusedFailed

NoStaleResult == \A k \in fin \ failed : doneV[k] = pv

ChargedHasPhoto == ~Busy => charged \subseteq made

NoStall == ~(runOn /\ cur /= 0 /\ active.p = 0 /\ ~(waitVisible /\ hidden))

=============================================================================
