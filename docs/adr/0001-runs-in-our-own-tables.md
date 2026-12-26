# ADR 0001: a task run lives in our own tables, not in a BLOK durable run

Status: accepted (2026-12-24).

## Context

The official SDK, CLI and supervisor expect exact run states and a snapshot id that changes with each state.
They ask for the next run, start it and complete it over HTTP, and need the new state in the answer. BLOK
could hold that state in two ways:

- **A. Our own tables.** A run is a row, and each move is one transaction: update the row only if it is still
  in the expected state and snapshot, and insert the new snapshot.
- **B. A BLOK durable run per task run.** The workflow waits for a signal for each move and writes the same rows.

## What we measured

Both ran the same life of a run (trigger, dequeue, start, wait, suspend, resume, finish: 7 moves) on BLOK
3.0.0-beta.25 and Postgres 16, with server, database and 50 clients on one 4-CPU cloud container. Two
interleaved rounds each: 1,000 runs for A and 200 for B.

| | A. Own tables | B. Durable runs |
|---|---|---|
| Moves per second | 2,872 and 3,189 | 270 and 272 |
| Time of a move, p50 | 15.9 and 14.9 ms | 184 and 180 ms |
| Time of a move, p95 | 28.7 and 22.8 ms | 236 and 245 ms |
| Database log written per run | 4.0 KB | 89 KB |

B's time ends when the client sees the new state by reading the table every 5 ms, since a signal does not
answer with it. That reading adds at most a few milliseconds and some load on the database.

We also killed the server with `kill -9` three seconds into 4,000 runs of A and started it again. Clients repeated the requests
that lost their answer. All 4,000 runs finished with exactly 28,000 snapshots. Nine repeated moves had already been
committed and were refused by the snapshot check. The same test on B is not comparable: the test client gave its trigger no
idempotency key, so a repeated trigger made a second run.

## Decision

A. Our tables hold the state of a task run, and the snapshot id guards every move.

BLOK durable runs do the work around it, where a crash must not lose a step and nobody waits for the answer:
finishing a deployment, sending alerts, processing a batch.

## Consequences

- Every move goes through one SQL shape, so a forbidden move is refused in one place.
- A client that repeats a move gets a conflict, and must be answered with the current snapshot, as the official server does.
- Timers (waits, retries, delays, lost heartbeats) are due times in our tables, claimed by a worker. BLOK does not do it for us.
