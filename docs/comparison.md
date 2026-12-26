# Against the official Trigger.dev

This server speaks the protocol of Trigger.dev's SDK, CLI, supervisor and runner, which stay unmodified. This page compares the two
servers, in the order [every BLOK port uses](https://github.com/well-prado/blok/blob/main/docs/guides/modular-projects.md#comparing-a-port-with-its-original).

## What is compared

| | |
|---|---|
| Original | Trigger.dev 4.9.10, its self-hosting images and Compose files |
| Port | This repository on BLOK 3.0.0-beta.34, as `blokctl serve` runs it; beta.37 for the half hour of steady load |
| Date and machine | 2026-12-25 and 26, a cloud container with 4 CPUs and 16 GB; one system up at a time, clients on the same machine |
| Stores | Postgres 14 and ClickHouse 26.2 with the original's settings, on both sides |

## Same work

The tests in `contract/` drive both servers with the official SDK and CLI, and a test must pass on the original first. Both sides had
what is off by default in the original turned on: sessions, webhooks, named limits, queue metrics and alerts on numbers. The port
does not do: billing, SSO, private networking, Vercel, the back office, the dashboard's own agent, trusted publishing, the hosted
builder and OIDC (which exists only on Trigger.dev's cloud). Its MCP server has 140 of the original's
142 tools ([mcp.md](mcp.md)).

The limits on requests, the same on both, were raised for this: they would hide what the server can do. Each request is still counted.
Its traces were in ClickHouse, as its documentation asks for production.

## Architecture

| | Official | On BLOK 3 |
|---|---|---|
| Containers of the server | 7: webapp, Postgres, ClickHouse, two Redis, MinIO, S2 | 4: BLOK, Postgres, ClickHouse, BLOK's object store |
| Queues, locks and streams | Redis and S2 | Postgres |
| Life of a run | TypeScript over Prisma and Redis scripts | SQL functions, called by workflows of a few steps |

The second Redis is there only for incoming webhooks.

## Code

Lines that are not blank, without tests, generated files and the pages, as `bench/compare/lines.sh` counted them on 2026-12-26.

| Official | Lines | On BLOK 3 | Lines |
|---|---:|---|---:|
| TypeScript of the webapp | 308,305 | TypeScript and JavaScript of the 143 nodes | 31,475 |
| TypeScript of 17 internal packages | 136,167 | The original's TRQL compiler, unchanged | 25,393 |
| Postgres schema and migrations | 12,017 | SQL, queries, functions and migrations | 13,011 |
| ClickHouse migrations | 2,131 | Contracts and workflows (JSON) | 71,663 |

The original does more: its webapp also has all that the list above leaves out. The JSON is data, one file for each behaviour, which
`blokctl check` verifies. Of the 2,041 steps in the 689 workflows, 65 % run nodes that
come ready-made with BLOK (`blokctl doctor --reuse`).

## How it was measured

Five rounds of each system, on new containers and empty stores each time, every other round in the opposite order. Each number is the
median of the rounds, and the lowest and the highest round are in parentheses.

## Memory, MiB

| | Official, 1 process | Official, 1 per CPU | On BLOK 3 |
|---|---:|---:|---:|
| At rest | 1516 (1277 to 1924) | 4246 (4133 to 4942) | 615 (587 to 657) |
| Peak | 3140 (3018 to 3674) | 8434 (8230 to 8834) | 1377 (1364 to 1423) |

By container:

| | Official, 1 process | Official, 1 per CPU | On BLOK 3 |
|---|---:|---:|---:|
| webapp: rest | 968 (708 to 1049) | 3586 (3483 to 3973) |  |
| webapp: peak | 1366 (1292 to 1462) | 4884 (4404 to 5105) |  |
| s2: rest | 32 (26 to 35) | 32 (30 to 34) |  |
| s2: peak | 36 (32 to 44) | 40 (32 to 42) |  |
| postgres: rest | 86 (79 to 126) | 144 (122 to 171) | 173 (164 to 185) |
| postgres: peak | 127 (125 to 198) | 296 (283 to 388) | 588 (561 to 607) |
| clickhouse: rest | 205 (201 to 333) | 206 (200 to 333) | 176 (173 to 178) |
| clickhouse: peak | 1329 (1293 to 1627) | 2775 (2671 to 3240) | 413 (384 to 444) |
| redis: rest | 5 (5 to 6) | 8 (7 to 9) |  |
| redis: peak | 20 (19 to 20) | 23 (21 to 25) |  |
| minio: rest | 234 (226 to 367) | 284 (277 to 416) |  |
| minio: peak | 250 (246 to 314) | 348 (342 to 412) |  |
| webhook-redis: rest | 5 (5 to 10) | 5 (5 to 10) |  |
| webhook-redis: peak | 4 (4 to 10) | 5 (5 to 10) |  |
| server: rest |  |  | 230 (215 to 254) |
| server: peak |  |  | 348 (337 to 361) |
| objects: rest |  |  | 42 (23 to 48) |
| objects: peak |  |  | 38 (23 to 47) |

Not counted, on either side: the image registry, the mail server, the supervisor and the containers of tasks.

## Speed

32 clients, each waiting for its answer. The bench plays the supervisor and the code of a run that ends at once. Work per second:

| | Official, 1 process | Official, 1 per CPU | On BLOK 3 |
|---|---:|---:|---:|
| Runs taken, started and ended, one environment | 45 (36 to 47) | 31 (25 to 35) | 143 (125 to 150) |
| Runs taken, started and ended, 20 environments | 43 (31 to 45) | 34 (27 to 34) | 170 (148 to 187) |
| Triggers | 148 (116 to 156) | 120 (104 to 123) | 544 (468 to 613) |
| Runs read | 267 (211 to 285) | 220 (185 to 251) | 1681 (1576 to 1732) |
| Lists of 25 runs | 126 (97 to 128) | 82 (75 to 97) | 499 (400 to 517) |
| Failed calls | 0 | 0 | 0 |

Milliseconds:

| | Official, 1 process | Official, 1 per CPU | On BLOK 3 |
|---|---:|---:|---:|
| Trigger to supervisor, p50 | 193 (170 to 212) | 150 (148 to 152) | 13.8 (13.4 to 14.6) |
| Trigger to supervisor, p95 | 340 (327 to 345) | 299 (285 to 324) | 23.3 (15.4 to 25.5) |
| Trigger to supervisor, p99 | 354 (349 to 398) | 339 (333 to 762) | 74.8 (73.1 to 78.2) |
| Trigger, p50 | 211 (201 to 271) | 257 (248 to 293) | 56.9 (49.6 to 65.1) |
| Trigger, p95 | 280 (258 to 350) | 424 (390 to 514) | 87.9 (76.4 to 107) |
| Trigger, p99 | 354 (312 to 425) | 528 (514 to 660) | 105 (90.8 to 128) |
| A batch of 100, p50 | 96.9 (90.9 to 134) | 192 (164 to 201) | 72.3 (60.5 to 83.2) |
| A batch of 100, p95 | 150 (118 to 167) | 262 (250 to 338) | 101 (95.4 to 105) |
| A batch of 100, p99 | 150 (118 to 167) | 262 (250 to 338) | 101 (95.4 to 105) |
| Read a run, p50 | 115 (108 to 148) | 141 (120 to 155) | 17.5 (16.6 to 18.6) |
| Read a run, p95 | 163 (149 to 206) | 254 (213 to 314) | 33.1 (32.4 to 35.9) |
| Read a run, p99 | 235 (208 to 290) | 367 (291 to 410) | 45.3 (42.8 to 46.5) |
| List runs, p50 | 250 (240 to 318) | 364 (317 to 397) | 62.2 (59.3 to 76.5) |
| List runs, p95 | 322 (316 to 456) | 613 (512 to 699) | 86.1 (84.5 to 110) |
| List runs, p99 | 385 (370 to 560) | 864 (608 to 1109) | 104 (99.2 to 138) |

The port counts each request against its limit in Postgres, where the original does it in Redis.

CPU, in seconds of all the containers together:

| | Official, 1 process | Official, 1 per CPU | On BLOK 3 |
|---|---:|---:|---:|
| At rest, a minute | 16.7 (15.4 to 19) | 46.8 (43.8 to 50.3) | 15.6 (14.5 to 17.5) |
| 100 runs one by one | 42.4 (39.3 to 47.9) | 71.8 (67.7 to 84.3) | 17.4 (16.7 to 18.7) |
| Queue filled and emptied | 278 (264 to 337) | 464 (426 to 572) | 94.5 (86.5 to 103) |
| The same, many environments | 295 (288 to 393) | 442 (434 to 552) | 80.9 (77.6 to 95.6) |
| Triggers | 113 (110 to 142) | 158 (153 to 182) | 31 (27.3 to 35.6) |
| Batches | 3.1 (2.8 to 4.5) | 7.5 | 1.6 (1.1 to 2.2) |
| Reads | 60.8 (58.4 to 75.7) | 84.6 (76.2 to 101) | 9.4 (8.9 to 10.2) |
| Lists | 29.1 (28.9 to 37.2) | 48.2 (40.7 to 51.7) | 7.3 (7.1 to 9.3) |

The queue is 3,000 runs, the triggers and reads 5,000 each, the lists 1,000. At rest both use about the same.

MiB on disk after it all:

| | Official, 1 process | Official, 1 per CPU | On BLOK 3 |
|---|---:|---:|---:|
| postgres | 190 (190 to 191) | 192 | 507 (502 to 510) |
| clickhouse | 1855 (1831 to 1972) | 4023 (3876 to 4277) | 146 (137 to 150) |

The port uses more of Postgres, which keeps its queues, its streams and BLOK's own journal there.

## Half an hour of a steady load

20 triggers and as many reads a second for 30 minutes, sent on time whether or not the last ones were answered, with every run taken,
started and ended: 36,000 runs on each side. No call failed on either side.

| | Official, 1 process | On BLOK 3 |
|---|---:|---:|
| Trigger, ms (p50 / p95 / p99) | 78 / 310 / 449 | **9 / 21 / 29** |
| The same p50, first and 30th minute | 37, 244 | **8, 9** |
| Trigger to supervisor, ms | 383 / 855 / 1472 | **31 / 57 / 62** |
| Read a run, ms | 46 / 189 / 279 | **5 / 12 / 19** |
| List runs, ms | 76 / 237 / 328 | **11 / 23 / 33** |
| CPU of all the containers, s | 5746 | **3046** |
| Memory at the start and at the end, MiB | 1424, 4025 | **671, 2194** |
| ClickHouse on disk at the end, MiB | 4906 | **2056** |
| Postgres on disk at the end, MiB | **365** | 696 |

Measured on 2026-12-26 with BLOK 3.0.0-beta.37. The port's p50 stayed between 7 and 11. The memory that grows is mostly ClickHouse's on both sides.

The port loses on the disk of Postgres, which holds its queues and streams, and what BLOK keeps of each request. The day before, on beta.34, it was 1,875 MiB,
and the official's numbers were close to these. Most of that was BLOK's own history and journal, not the runs, so beta.37 writes less of both,
and `blok.json` keeps them for 1 and 7 days, where BLOK's default is 30.

## With much history

The lists once read the whole history of an environment to show one page. With 200,000 runs in one environment, on this server:

| | Before | After |
|---|---:|---:|
| List runs, ms | 270 | about 9 |
| List the ones that failed, ms | 110 | about 9 |
| List the ones queued, ms | 140 | about 3 |
| List tokens (100,000 of them), ms | 190 | about 5 |

A filter that matches nothing still reads the index of its whole period: 100 to 190 ms. The original was not measured with that much.

## With the clients on another machine

The same bench on 2026-12-25 on two Azure machines (Standard_D4s_v5, 4 CPUs and 16 GB, network disks): one holds the
system, the other makes the calls (`CLIENT` and `BENCH_HOST` of `bench/compare/run.sh`). One round of each, so small differences may be chance.

| | Official, 1 process | Official, 1 per CPU | On BLOK 3 |
|---|---:|---:|---:|
| Memory at rest, peak, MiB | 1364, 2641 | 4142, 6738 | **562, 1291** |
| Trigger to supervisor, ms (p50 / p95 / p99) | 163 / 343 / 558 | 157 / 287 / 469 | **28 / 46 / 366** |
| Runs taken, started and ended, per second | 41 | 26 | **61** |
| Triggers per second | 151 | 92 | **172** |
| Trigger, ms | 206 / **261 / 439** | 323 / 636 / 1076 | **173** / 305 / 640 |
| Runs read per second | 262 | 219 | **620** |
| Lists of 25 runs per second | 124 | 89 | **188** |
| CPU of 3,000 runs queued, then run, s | 314 | 531 | **165** |
| CPU of Postgres in it, s | **38** | 44 | 92 |
| Postgres and ClickHouse on disk after it all, MiB | 1013 | 2318 | **588** |

No call failed. This was before the port's functions kept their plans, which is where it was behind: the slowest triggers and the CPU of
Postgres. It was not measured here again.

## Time to build

From the project's tracker: the clock starts with the first issue of the server under way and ends with the dashboard's. Several AI agents
worked at the same time, most of it on one machine, and a person approved the plan and the first merges.

| | Hours from the start |
|---|---:|
| First issue under way, 2026-12-24 13:47 UTC | 0 |
| Accounts and API, run engine, `trigger dev`, deploys, realtime, traces, runs in containers | 8 h 50 min |
| Dashboard | 9 h 39 min |
| Batches, sessions, queries and reports | 10 h 02 min |

Of the 89 issues, 49 were not in the plan: what was found missing on the way, mostly by reading the original's routes and documentation
again. Those took more hours after these, and some are open.

## Tests

`contract/` holds what both servers must answer, `tests/` the rules of the run engine in SQL, and each node has its own.
[Tests](testing.md) says how to run them.

## Repeat it

```sh
bench/compare/run.sh
```

It needs Docker with Compose, git and Bun, and takes about 20 minutes a round. `ROUNDS=5` repeats it in alternating order, and
`SOAK=1800 RATE=20` measures the steady load. `SYSTEMS="official-1 port"` picks the systems, and `RUNS`,
`DRAIN` and `CLIENTS` set the load. The first run on a machine also downloads the images. `CLIENT` makes the calls from a second machine.

## What this does not say

- **It compares two systems, not Node.js with Rust or Trigger.dev with BLOK.** Much of the difference is where the work is done: the
  port decides and answers in a few SQL calls, where the original goes between Postgres, Redis and its own code.
- One machine ran the clients and all the stores too. More processes made the original slower here, because they shared 4 CPUs with
  everything else. With a machine for each part, that would change.
- Runs did nothing. A real task takes longer to start its container than either server takes to hand it out.
- The steady load ran once on each side, and for half an hour: it does not show what happens in days.
- "Trigger.dev" is a name of its makers, who did not take part in this.
