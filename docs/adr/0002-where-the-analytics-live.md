# ADR 0002: traces stay in Postgres, free queries go to ClickHouse

Status: accepted (2026-12-24).

## Context

Trigger.dev keeps runs in Postgres, copies them to ClickHouse, and keeps spans, logs and metrics only in ClickHouse. Without
ClickHouse it does not start. Ours has kept everything in Postgres so far. Still to come are TRQL (queries a person writes), the
dashboards made of them, and `trigger report`, which asks its questions in TRQL too.

The choices: Postgres for all, ClickHouse as the original does, or the segments BLOK writes for its own logs (`blok-logs`,
a Tantivy index a day).

## What we measured

10 million events of 1 million runs over 7 days, half of them in one environment: `bench/events/run.sh`. One machine of 4
cores, each store alone on it, all data in memory after a first, unmeasured question. Postgres 16 with 1 GB of buffers,
ClickHouse 26.2 held to 4 GB. Medians in ms:

| | Postgres | ClickHouse | Segments |
|---|---|---|---|
| The events of a trace | 0.8 | 13 | 0.4 |
| Newest errors with a word, one day | 4 | 35 | 1.1 |
| A rare word, 7 days | 6 | 15 | 0.7 |
| Runs per hour and status, 7 days (500,000 runs) | 231 | 14 | cannot |
| p50 and p95 of each task, 7 days (500,000 runs) | 447 | 24 | cannot |
| One attribute summed by another, 7 days (5 million events) | 7,692 | 87 | cannot |
| The same, one day | 1,022 | 23 | cannot |
| The same, 7 days of a small environment (263,000 events) | 578 | 15 | cannot |
| On disk | 4.7 GB | 0.8 GB | 2.8 GB |
| Events written a second, 4 writers, 1,000 at a time | 88,800 | 22,900 | not measured so |

- ClickHouse waits up to its flush time for each insert to be safe (`wait_for_async_insert`), so with 4 writers it shows that wait and
  not what it can take in.
- In Postgres the rare word needs a `MATERIALIZED` step: left to itself it reads 14 s of history.
- The segments took 10 million events in 17 s and 97 s more to index them. They only find lines: nothing is counted or
  summed. One process at a time writes a folder.
- ClickHouse takes 0.7 to 0.9 GB of memory with this data.

## Decision

- **Runs, spans and logs stay in Postgres.** What the dashboard and the API ask all day (a run, its trace, its logs, a list) is
  faster there, is written in the same place as the run, and needs no second store.
- **TRQL, its dashboards and `trigger report` use ClickHouse**, as a second store that a server may go without. The numbers say so
  for large environments, and TRQL itself does: people write ClickHouse's functions in it (`quantile`, `toStartOfHour`), so
  on Postgres each of them would have to be made again, and none would be exactly the same.
- ClickHouse holds copies only. Postgres stays the truth, and the copy can be made again from it.
- Without a `clickhouse` connection those routes say what is missing, and all the rest works.

## What follows

- Changes of runs are copied by a job, not by reading Postgres' log as the original does: no replication slot that fills the disk
  when nobody reads it.
- The segments would be the best place for logs if they could also count by a label; BLOK has an issue for that.

## Which of the original's two traces ours is

The original keeps traces in Postgres when a person hosts it, and in ClickHouse on its own cloud. The same routes answer
differently, and `contract/traces.test.ts` runs against both (`OFFICIAL_SPANS=clickhouse_v2` for the second, here and in
`official/up.sh`). Ours follows Postgres in every one of these, because ClickHouse tells less, or tells what helps nobody:

| `/api/v1/runs/:id/trace` and `/events` | Postgres, and ours | ClickHouse |
|---|---|---|
| Why a run failed or was cancelled, on its own span | told | an empty list |
| An event at the very moment its span starts | told | dropped |
| Attributes of a span, and when a wait for another attempt ends | told | only on the route of the span |
| `taskSlug`, `environmentType`, `idempotencyKey`, an attempt's `entityType` | told | missing |
| The stack of an error, on the route of its span | only the lines of the person's code | all of it, the SDK's lines too |
| `kind` of an event | as it was sent | always `UNSPECIFIED` |
| `duration` in a trace | milliseconds | nanoseconds |
| The attempt a process left open when its memory ran out | ends with the error | open until the run ends |
| Whose run a wait for a cached run is, once it ended | the run that waits | the run waited for |

Both agree on the tree, the order, the states, the calls to models and what they cost, and who may read what. A program made for
their cloud that reads `duration` finds milliseconds here, as on any server a person hosts.
