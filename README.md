# trigger-dev-on-blok

A self-hosted server for background tasks that the [Trigger.dev](https://trigger.dev) 4.9.10 SDK and CLI can use unchanged, rebuilt on
[BLOK 3](https://github.com/well-prado/blok). You keep your tasks, your `trigger.config.ts` and the official packages, and point them here.

**This is not an official Trigger.dev project**, and its makers took no part in it. Trigger.dev is theirs, under Apache 2.0. We rebuilt its server
to find out what BLOK lacked for a system this large, and to measure one against the other. The dashboard is the original's own pages, converted.

![A run that started three others, on the page of its trace](docs/images/run.png)

## Try it

It needs Docker.

```sh
git clone https://github.com/well-prado/trigger-dev-on-blok && cd trigger-dev-on-blok
echo "SECRET=$(openssl rand -hex 32)" > .env
docker compose up --build -d --wait
docker compose exec server blokctl run workflows/people/sign-in-link@1 --input '{"body":{"email":"you@example.com"}}'
```

The last command prints a link that signs you in once. Make a project there, then, in the folder of your tasks:

```sh
npx trigger.dev@4.9.10 login --api-url http://localhost:3000
npx trigger.dev@4.9.10 dev
```

This runs tasks on your machine with `trigger dev`. [Running it for real](docs/operate.md) has the rest: who may sign in, deployed tasks,
large payloads, alerts in Slack, queries with ClickHouse, the MCP server and the help of a language model.

To change the server itself you need [`blokctl`](https://github.com/well-prado/blok) 3.0.0-beta.38 or newer, Bun and Postgres 14 or newer:

```sh
blokctl connection add secret --name token-key --field secret=$(openssl rand -hex 32)
(cd client && bun install)
BLOK_PUBLIC_APP_URL=http://localhost:3000 blokctl dev --workers --db postgres://postgres@localhost/trigger_on_blok
```

## What works

Tasks, retries, schedules, batches, queues and their concurrency, waits and tokens, `trigger dev`, `trigger deploy`, preview branches,
realtime, streams, sessions and chats, incoming webhooks, alerts, errors, queries in TRQL, the dashboard and the MCP server.

- **The official SDK is the test.** 25 pieces of work that products do run on both servers with the official packages, and pass on both.
- **We compared 6,986 raw requests** on the two servers: 90% got the same status and 97% the same class of status. [What differs](docs/parity.md).
- **Of the original's 365 routes, 240 are here.** The other 125 are listed with a reason each: mostly its back office and its cloud.

Not here: billing, SSO, private networking, Vercel, the dashboard's own agent, trusted publishing and the hosted builder.

## Measured against the original

Same machine with 4 CPUs, same calls, 2026-12-25; the median of five rounds, and one half hour for the disk. The official server ran as one process, which was its fastest setup here.

| | Official 4.9.10 | This server |
|---|---:|---:|
| Runs taken, started and ended, per second | 45 | **143** |
| Triggers per second | 148 | **544** |
| From a trigger to the supervisor, p50 | 193 ms | **13.8 ms** |
| Memory at rest, all containers | 1,516 MiB | **615 MiB** |
| Postgres on disk after half an hour at 20 runs a second | **365 MiB** | 696 MiB |

This compares two systems, not two languages or two companies. The runs did nothing, and the clients shared the machine with the servers.
[The whole comparison](docs/comparison.md) has every number, where this server loses, and the command that repeats it.

## How it is made

| | |
|---|---|
| `workflows/` | One JSON file for each route: who may call it, what it reads, what it does |
| `queries/`, `migrations/` | The SQL. The life of a run is a set of functions in Postgres |
| `nodes/` | The steps that BLOK did not have, in TypeScript, each with its contract and its tests |
| `client/` | The dashboard |
| `contract/`, `tests/`, `verify/` | Tests with the official SDK, tests of the rules, and a model of a run's life in TLA+ |

[Where things are](docs/map.md) goes into detail, [Tests](docs/testing.md) says how to run them, and [`docs/adr/`](docs/adr) holds the decisions and the numbers behind them.

Most of the code was written by AI agents, with a person who approved the plan and the first merges.

## Licence

[Apache 2.0](LICENSE), as the original. [NOTICE](NOTICE) says which files come from it. Trigger.dev is a trademark of its owners.
