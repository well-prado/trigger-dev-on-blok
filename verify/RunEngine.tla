----------------------------- MODULE RunEngine -----------------------------
(***************************************************************************)
(* One run of the engine (migrations/0009 and 0014): its attempts, what it *)
(* waits for, its checkpoints, the runners that carry it and the clock.    *)
(* An action is one transaction. A transaction of the engine locks the     *)
(* run's row first, so it is one step here; completing a waitpoint is two  *)
(* steps, because it reads who waits before it can lock the run.           *)
(*                                                                         *)
(* A runner may die, or be paused and speak much later, at any moment. The *)
(* clock may give up a runner that is alive. A request may act and its     *)
(* answer never arrive.                                                    *)
(*                                                                         *)
(* Not here: DELAYED, RUN_CREATED and TTLs (they come before the first     *)
(* attempt and only lead to QUEUED or FINISHED), queues and their limits,  *)
(* batches, children of canceled runs. A saved runner is taken as stopped. *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Waitpoints,
  MaxAttempts,
  MaxLost,      \* takes that never start before the run is given up (10 in the engine)
  Mutation      \* "none", or the name of the rule that is taken out

VARIABLES
  st, snap, attempt, lost,
  saved,        \* the run has a checkpoint
  waits,        \* per waitpoint: "none", "open" (it holds the run) or "told" (it ended, and the snapshot `at` says so)
  done,         \* waitpoints completed
  completing,   \* per waitpoint: "no", or what its completion saw: "waited" or "unseen", then "go" or "stay"
  runners,      \* those that may still speak
  resumed,      \* the snapshot in which the run last went on from a checkpoint
  rogue         \* a runner of an old attempt decided about a newer one

vars == <<st, snap, attempt, lost, saved, waits, done, completing, runners, rogue, resumed>>

States == {"QUEUED", "PENDING_EXECUTING", "EXECUTING", "EXECUTING_WITH_WAITPOINTS", "SUSPENDED", "PENDING_CANCEL", "FINISHED"}
Waiting == {"EXECUTING_WITH_WAITPOINTS", "SUSPENDED"}
Nothing == [is |-> "none", by |-> 0, at |-> 0]

Without(rule) == Mutation = rule
Open == {w \in Waitpoints : waits[w].is = "open"}

Init ==
  /\ st = "QUEUED" /\ snap = 1 /\ attempt = 0 /\ lost = 0 /\ saved = FALSE
  /\ waits = [w \in Waitpoints |-> Nothing]
  /\ done = {} /\ completing = [w \in Waitpoints |-> "no"]
  /\ runners = {} /\ resumed = 0 /\ rogue = FALSE

----------------------------------------------------------------------------
(* after_run_move: what every move does besides itself. *)

Dropped(to) ==  \* the waits of an attempt end with it
  IF ~Without("drop-waits") /\ (to \in {"FINISHED", "PENDING_CANCEL"} \/ (st = "EXECUTING_WITH_WAITPOINTS" /\ to = "QUEUED"))
  THEN [w \in Waitpoints |-> IF waits[w].is = "open" THEN Nothing ELSE waits[w]]
  ELSE waits

Carried ==  \* what ended the wait of a saved run stays with it
  IF saved /\ ~Without("carry-waits")
  THEN [w \in Waitpoints |-> IF waits[w].is = "told" /\ waits[w].at = snap THEN [waits[w] EXCEPT !.at = snap + 1] ELSE waits[w]]
  ELSE waits

Move(to) == st' = to /\ snap' = snap + 1

\* continue_run, over the waits `ws` and the completed `ds`, when the run is at `s` with snapshot `n`.
GoesOn(ws, ds, s) == s \in Waiting /\ \A w \in Waitpoints : ws[w].is = "open" => w \in ds
Continue(ws, ds, s, n) ==
  IF GoesOn(ws, ds, s)
  THEN /\ st' = IF s = "SUSPENDED" THEN "QUEUED" ELSE "EXECUTING"
       /\ snap' = n + 1
       /\ waits' = [w \in Waitpoints |-> IF ws[w].is = "open" THEN [ws[w] EXCEPT !.is = "told", !.at = n + 1] ELSE ws[w]]
  ELSE st' = s /\ snap' = n /\ waits' = ws

ToldAt(n, ws) == {w \in Waitpoints : ws[w].is = "told" /\ ws[w].at = n}

----------------------------------------------------------------------------
(* What the runners and the supervisor ask for. *)

Taken(r) == r.seen = snap \/ Without("taken-snapshot")
Latest(r) == r.seen = snap \/ Without("latest-snapshot")
Gone(r) == runners \ {r}
Now(r, new) == Gone(r) \cup {new}

Take ==  \* take_runs
  /\ st = "QUEUED" /\ Move("PENDING_EXECUTING") /\ waits' = Carried
  /\ runners' = runners \cup {[id |-> snap + 1, is |-> "taken", seen |-> snap + 1, attempt |-> attempt, restored |-> FALSE, told |-> {}]}
  /\ UNCHANGED <<attempt, lost, saved, done, completing, rogue, resumed>>

Start(r) ==  \* start-attempt, by a new runner or by one that tries again
  /\ r.is \in {"taken", "again"} /\ (r.is = "taken" => ~saved)
  /\ IF Taken(r) /\ st \in {"PENDING_EXECUTING", "EXECUTING"} /\ attempt < MaxAttempts
     THEN /\ Move("EXECUTING") /\ attempt' = attempt + 1 /\ saved' = FALSE
          /\ runners' \in {Gone(r), Now(r, [r EXCEPT !.is = "running", !.seen = snap + 1, !.attempt = attempt + 1])}
     ELSE runners' = Gone(r) /\ UNCHANGED <<st, snap, attempt, saved>>
  /\ UNCHANGED <<lost, waits, done, completing, rogue, resumed>>

Restore(r) ==  \* continue_suspended_run; asked again, it answers the same
  /\ r.is = "taken" /\ (saved \/ resumed = snap \/ r.restored)
  /\ LET asks == [r EXCEPT !.restored = TRUE]
         runs(n, ws) == [asks EXCEPT !.is = "running", !.seen = n, !.told = ToldAt(n, ws)]
     IN IF Taken(r) /\ st = "PENDING_EXECUTING" /\ saved
        THEN /\ Move("EXECUTING") /\ saved' = FALSE /\ waits' = Carried /\ resumed' = snap + 1
             /\ runners' \in {Now(r, asks), Now(r, runs(snap + 1, Carried))}
        ELSE /\ runners' = IF st = "EXECUTING" /\ resumed = snap /\ (snap = r.seen + 1 \/ Without("taken-snapshot")) THEN Now(r, runs(snap, waits)) ELSE Gone(r)
             /\ UNCHANGED <<st, snap, saved, waits, resumed>>
  /\ UNCHANGED <<attempt, lost, done, completing, rogue>>

GiveBack(r) ==  \* give_back_run, for want of room or because the checkpoint is lost
  /\ r.is = "taken" /\ runners' = Gone(r)
  /\ \E useless \in {FALSE, saved} :
       IF Taken(r) /\ st = "PENDING_EXECUTING"
       THEN LET over == IF useless THEN attempt >= MaxAttempts ELSE lost >= MaxLost
            IN /\ Move(IF over THEN "FINISHED" ELSE "QUEUED")
               /\ lost' = IF useless THEN 0 ELSE IF over THEN lost ELSE lost + 1
               /\ saved' = (saved /\ ~useless /\ ~over)
               /\ waits' = IF saved' THEN Carried ELSE waits
       ELSE UNCHANGED <<st, snap, lost, saved, waits>>
  /\ UNCHANGED <<attempt, done, completing, rogue, resumed>>

Block(r, w) ==  \* block_run. It names the run and not a snapshot, as the original does, so an old runner may ask too
  /\ r.is = "running" /\ waits[w].is = "none" /\ st \in {"EXECUTING", "EXECUTING_WITH_WAITPOINTS"}
  /\ completing[w] = "no" \/ Without("waitpoint-lock")
  /\ Continue([waits EXCEPT ![w] = [is |-> "open", by |-> attempt, at |-> 0]], done, "EXECUTING_WITH_WAITPOINTS", snap + 1)
  /\ UNCHANGED <<attempt, lost, saved, done, completing, runners, rogue, resumed>>

Look(r) ==  \* the runner asks where its run is, and stops when it went on without it
  /\ r.is = "running" /\ r.seen # snap
  /\ runners' = IF st \in {"EXECUTING", "EXECUTING_WITH_WAITPOINTS"} /\ attempt = r.attempt THEN Now(r, [r EXCEPT !.seen = snap]) ELSE Gone(r)
  /\ UNCHANGED <<st, snap, attempt, lost, saved, waits, done, completing, rogue, resumed>>

Suspend(r) ==  \* suspend_run. Refused, the copy is thrown away and the runner goes on
  /\ r.is = "running" /\ Latest(r)
  /\ st = "EXECUTING_WITH_WAITPOINTS" \/ (Without("suspend-state") /\ st = "EXECUTING")
  /\ Move("SUSPENDED") /\ saved' = TRUE /\ runners' = Gone(r)
  /\ UNCHANGED <<attempt, lost, waits, done, completing, rogue, resumed>>

End(r) ==  \* end-attempt: the run ends, goes back to its queue, or tries again in the same runner
  /\ r.is = "running"
  /\ IF (Latest(r) /\ st \in {"EXECUTING", "EXECUTING_WITH_WAITPOINTS", "PENDING_CANCEL"}) \/ Without("allowed-moves")
     THEN \E to \in IF st = "PENDING_CANCEL" \/ attempt >= MaxAttempts THEN {"FINISHED"} ELSE {"FINISHED", "QUEUED", "EXECUTING"} :
            /\ st = "EXECUTING_WITH_WAITPOINTS" => to # "EXECUTING"
            /\ Move(to) /\ waits' = Dropped(to)
            /\ rogue' = (rogue \/ r.attempt # attempt)
            /\ runners' = IF to = "EXECUTING" THEN Now(r, [r EXCEPT !.is = "again", !.seen = snap + 1]) ELSE Gone(r)
     ELSE runners' = Gone(r) /\ UNCHANGED <<st, snap, waits, rogue, resumed>>
  /\ UNCHANGED <<attempt, lost, saved, done, completing, resumed>>

Die(r) == runners' = Gone(r) /\ UNCHANGED <<st, snap, attempt, lost, saved, waits, done, completing, rogue, resumed>>

----------------------------------------------------------------------------
(* What happens with no runner. *)

Clock ==  \* advance_time: nobody was heard from in time
  /\ st \in {"PENDING_EXECUTING", "EXECUTING", "EXECUTING_WITH_WAITPOINTS", "PENDING_CANCEL"}
  /\ Without("silent-attempts") => st \in {"PENDING_EXECUTING", "PENDING_CANCEL"}
  /\ LET to == CASE st = "PENDING_EXECUTING" -> IF lost >= MaxLost THEN "FINISHED" ELSE "QUEUED"
                 [] st = "PENDING_CANCEL" -> "FINISHED"
                 [] OTHER -> IF attempt < MaxAttempts THEN "QUEUED" ELSE "FINISHED"
     IN /\ Move(to)
        /\ lost' = IF st = "PENDING_EXECUTING" /\ to = "QUEUED" THEN lost + 1 ELSE lost
        /\ saved' = (saved /\ to # "FINISHED")
        /\ waits' = IF st = "PENDING_EXECUTING" /\ to = "QUEUED" THEN Carried ELSE Dropped(to)
  /\ UNCHANGED <<attempt, done, completing, runners, rogue, resumed>>

Cancel ==  \* cancel_runs
  /\ st \notin {"FINISHED", "PENDING_CANCEL"}
  /\ LET to == IF st \in {"QUEUED", "SUSPENDED"} THEN "FINISHED" ELSE "PENDING_CANCEL" IN Move(to) /\ waits' = Dropped(to)
  /\ saved' = FALSE
  /\ UNCHANGED <<attempt, lost, done, completing, runners, rogue, resumed>>

CompleteBegin(w) ==  \* the waitpoint's row is written, and its trigger reads who waits
  /\ w \notin done /\ completing[w] = "no"
  /\ completing' = [completing EXCEPT ![w] = IF waits[w].is = "open" THEN "waited" ELSE "unseen"]
  /\ UNCHANGED <<st, snap, attempt, lost, saved, waits, done, runners, rogue, resumed>>

CompleteEnd(w) ==  \* continue_run holds the run until the commit
  /\ completing[w] \in {"waited", "unseen"}
  /\ completing[w] = "waited" => ~Without("run-lock")
  /\ completing' = [completing EXCEPT ![w] = "no"] /\ done' = done \cup {w}
  /\ IF completing[w] = "waited" THEN Continue(waits, done', st, snap) ELSE UNCHANGED <<st, snap, waits>>
  /\ UNCHANGED <<attempt, lost, saved, runners, rogue, resumed>>

\* With no lock on the run, two completions decide at the same time, each before the other's commit.
CompleteDecide(w) ==
  /\ Without("run-lock") /\ completing[w] = "waited"
  /\ completing' = [completing EXCEPT ![w] = IF GoesOn(waits, done \cup {w}, st) THEN "go" ELSE "stay"]
  /\ UNCHANGED <<st, snap, attempt, lost, saved, waits, done, runners, rogue, resumed>>
CompleteStore(w) ==
  /\ completing[w] \in {"go", "stay"}
  /\ completing' = [completing EXCEPT ![w] = "no"] /\ done' = done \cup {w}
  /\ IF completing[w] = "go" THEN Continue(waits, done', st, snap) ELSE UNCHANGED <<st, snap, waits>>
  /\ UNCHANGED <<attempt, lost, saved, runners, rogue, resumed>>

Complete(w) == CompleteBegin(w) \/ CompleteEnd(w) \/ CompleteDecide(w) \/ CompleteStore(w)

----------------------------------------------------------------------------
Next ==
  \/ Take \/ Clock \/ Cancel
  \/ \E w \in Waitpoints : Complete(w)
  \/ \E r \in runners : Start(r) \/ Restore(r) \/ GiveBack(r) \/ Look(r) \/ Suspend(r) \/ End(r) \/ Die(r) \/ \E w \in Waitpoints : Block(r, w)

\* Somebody asks for runs, the clock ticks and what is waited for ends. No runner is trusted to do anything.
Spec == Init /\ [][Next]_vars /\ WF_vars(Take) /\ WF_vars(Clock) /\ \A w \in Waitpoints : WF_vars(Complete(w))

----------------------------------------------------------------------------
TypeOK == st \in States /\ attempt \in 0..MaxAttempts /\ lost \in 0..MaxLost /\ saved \in BOOLEAN

\* A run waits exactly while something holds it: it never sleeps through the end of its wait.
WaitsForSomething == st \in Waiting <=> Open \ done # {}

\* Nothing an earlier attempt waited for holds a later one.
OwnWaits == \A w \in Open : waits[w].by = attempt

\* One attempt is carried by one runner, also after a checkpoint is restored.
OneRunner == \A r, s \in runners : (r.is = "running" /\ s.is = "running" /\ r.attempt = s.attempt) => r = s

\* Only the runner of the current attempt says how it ended.
NoRogue == ~rogue

\* A restored runner learns what it was waiting for.
RestoredKnows == \A r \in runners : (r.is = "running" /\ r.restored) => r.told # {}

\* A run that ended stays ended, and every run ends.
StaysEnded == [][st # "FINISHED"]_<<st, snap>>
Ends == <>(st = "FINISHED")
=============================================================================
