# Running it for real

The [README](../README.md) starts a server on your machine. This page is about what each part needs beyond that.

The commands name a database, as the server does: `export DATABASE_URL=postgres://...` saves writing `--db` each time.

## Who may sign in

Anybody with an address can sign in until `WHITELISTED_EMAILS` says who may, and `ADMIN_EMAILS` whose new accounts are admins. Both are
regular expressions for the whole address, as in the original, where `@example.com` alone means everybody there. Without `mail`, the
sign-in page says so, invites wait for people to sign in, and the operator hands over a link that works once, for an hour:

```sh
blokctl run workflows/people/sign-in-link@1 --input '{"body":{"email":"you@example.com"}}'
```

Without a mail connection, `blokctl dev` writes sign-in e-mails to `.blok/mail-outbox/`, and `blokctl serve` refuses to send them.
`bench/compare/port.yml` is a whole production setup: the server's image, its stores and its connections.

## Deploying tasks

`trigger deploy` builds the image on the machine that runs it and pushes it to your registry. It needs
`export DEPLOY_REGISTRY=registry.example.com/trigger`, and a server the build can reach (`blokctl dev --host 0.0.0.0`).
Images are for `linux/amd64`; set `DEPLOY_IMAGE_PLATFORM=linux/arm64` when your containers run on ARM.

Deployed tasks run in containers that Trigger.dev's own supervisor starts (`ghcr.io/triggerdotdev/supervisor`). Make a
worker group, and give the token it prints to the supervisor as `TRIGGER_WORKER_TOKEN`, with `TRIGGER_API_URL` set to this
server. Both the supervisor and the containers must reach `BLOK_PUBLIC_APP_URL`, so it cannot be `localhost`:

```sh
blokctl run workflows/worker-groups/create@1 --input '{"body":{"name":"main"}}' --db postgres://postgres@localhost/trigger_on_blok
```

The group's token is the only secret it checks: the supervisor's `MANAGED_WORKER_SECRET` is ignored.

Each group is a region: a run goes to the one its trigger names in `region`, else to its project's (`PUT
/api/v1/projects/<ref>/default-region`), else to the first group made. To make groups and replace their tokens through
Trigger.dev's admin API, let a person run the server:

```sh
blokctl run workflows/users/make-admin@1 --input '{"body":{"email":"you@example.com"}}' --db postgres://postgres@localhost/trigger_on_blok
```

`POST /admin/api/v1/workers/<id>/token` with `{"action": "rotate"}` gives a new token, and the old one still works for two days
(`graceSeconds`). So give the supervisors the new one, then end the old one with `{"action": "revoke-previous"}`.

## Large payloads

Payloads and outputs over 512 KB, and the memory of chats, are files. With nothing set up they stay in Postgres, up to 10 MB each,
and last as long as the database: runs and chats are never deleted. A busy server keeps them in an object store instead, as the
original does: any S3 will do, or BLOK's own. Set it up before the first runs, as files already kept are not moved.
Tasks and the browser write to it directly, so both must reach its `endpoint`.

```sh
blokctl objects serve --data ~/objects --listen 0.0.0.0:9100          # `blokctl objects keys add --data ~/objects` makes a key
blokctl connection add s3 --name s3 --field endpoint=http://<this machine>:9100 --field region=auto --field bucket=trigger \
  --field accessKeyId=... --field secretAccessKey=...
```

## Slack

For alerts in Slack, make a Slack app with the redirect URL `<this server>/integrations/slack/callback`, the bot scopes
`channels:read groups:read im:read mpim:read chat:write chat:write.public` and the same user scopes but the last. Each
organization then connects its own workspace.

```sh
export SLACK_CLIENT_ID=...
blokctl connection add http --name slack-app --field authorization="Basic $(printf %s "$SLACK_CLIENT_ID:<client secret>" | base64 -w0)"
```

## Without a supervisor: sandboxes of BLOK Cloud

With `SANDBOX_TEAM` set, the server gives each deployed run a sandbox of BLOK Cloud itself, and needs no supervisor. A run that
waits for more than 5 seconds has its sandbox frozen to disk, and goes on later with its memory. A sandbox whose run is over
waits 25 seconds for another of the same deployment and machine, which then starts at once.

```sh
blokctl connection add http --name sandbox-cloud --field authorization="Bearer <token of the team>"
SANDBOX_CLOUD=https://<panel> SANDBOX_TEAM=team_... blokctl serve --workers ...
```

A run may write 2 GB beside its image; `SANDBOX_DISK_MB` changes that, and a host takes in only as many sandboxes as could all fill
theirs. When a run finds no room, a sandbox that only waits for another run ends and makes some.

Measured on one machine of 4 cores with `contract/waiting.ts`, 8 runs that wait for a token, the official 4.9.10 self-hosted beside ours in
sandboxes of BLOK Cloud (gVisor, held to the CPU of their machine preset, which the official's Docker supervisor does not do by default):

| p50 | Official | Ours |
| --- | --- | --- |
| First start of a run | 1.9 s | 4.0 s |
| Start of the next run | 2.1 s | 0.55 s |
| Containers left per waiting run | 1, with 113 MiB | none; 105 MiB on disk |
| Going on after the wait | 0.19 s, it was never put away | 2.0 s, up to 1 s of it until the server looks |

Without `DEPLOY_REGISTRY`, images go to the team's registry there too: the first deploy of a project makes its repository, and
`trigger deploy --local-build` gets a login for an hour.

Set `BLOK_JOURNAL_KEY` as well (32 bytes in base64): BLOK keeps the steps of a request until it ends, and those that start a
task hold the project's variables. Once it ends they are hidden (`redact` in `blok.json`).

Traces and logs of runs are kept for 7 days, in tables of one day each.

## Questions in TRQL, with ClickHouse

`POST /api/v1/query` (`query.execute()` of the SDK, `trigger` CLI and MCP) reads a copy of the runs in ClickHouse 26.2 or newer,
which the server makes and keeps by itself, about a second behind. Without it that route answers 503 and all the rest works
([ADR 0002](adr/0002-where-the-analytics-live.md)).

```sh
blokctl connection add clickhouse --name clickhouse --field url=http://localhost:8123 --field user=default --field password=...
ANALYTICS_STORE=clickhouse blokctl serve --workers ...
```

A key reads its own environment: the last 7 days unless told, 30 at most, 10,000 rows, 10 seconds, 3 questions at a time for a project.
The compiler in `nodes/v1/trql/lib/tsql` is the original's own. Monitoring alerts ask their questions there too, so they
need it; `ALERT_EVALUATION_CADENCE_CAP_SEC` asks more often than each kind of alert does by itself.

The same copy holds what happened in each queue (`concurrency_metrics`, `env_metrics`), what the runs measure with
`otel.metrics` (`metrics`), and what `trigger report health` and `GET /api/v1/reports/health` conclude from all of it.
`query.dashboards` of the SDK keeps an organization's own dashboards of such questions.

## An MCP server for agents

`MCP_SERVER_ENABLED=true` lets an agent read an organization's runs, tasks, schedules, errors and the rest at `/mcp`, and change
them once its person agrees. It signs in by OAuth, or with a personal access token. It is off by default, as in the original. [mcp.md](mcp.md) says which tools there are.

## A language model that writes for a person

The dashboard can write a query and give it a name, filter runs, fill in a schedule and write a payload to test a task with, all from
words. It needs OpenAI, or anything that speaks its `/chat/completions`, and the name of a model. Without them the pages say
what is missing. Each person may ask 30 times in ten minutes.

```sh
blokctl connection add openai --name openai --field apiKey=... # and --field apiBase=... for another provider
AI_RUN_FILTER_MODEL=gpt-4o-mini blokctl serve --workers ...
```

What it is told is in `templates/prompts/`: the tables of TRQL, the names of an environment's tasks, queues, versions and tags, and for a
payload the schema of the task or else its source file. That leaves the server, so set it only for a provider you trust with it.

A small model is enough: `claude-haiku-5-5`, through Anthropic's `/chat/completions`, wrote right queries, titles, filters, schedules and payloads for
the questions we asked on 2026-12-26. OpenAI's own models were not tried. `contract/assistant-real.ts` asks a real model those questions again.

## Limits

`MAX_ENVIRONMENT_CONCURRENCY` is the most the page of concurrency lets a person give an environment.

`API_KEY_ALLOW_PRIVATE_IP_RANGES=true` lets an API key be limited to addresses of a private network, for a server that is called from inside one.
Behind a proxy the caller's address is what the proxy puts in `X-Forwarded-For`.

How many requests a caller may make is in `rateLimits` of `blok.json`, with the original's numbers.

## On BLOK Cloud

`blokctl cloud deploy` builds the server's image by itself, dashboard included. It has to stay awake (`--tier always-on`): it looks at
its schedules, delays and waiting runs every second. Put the connections in `.blok/connections.cloud.secret.json`, which git ignores and
the panel seals: at least `token-key`, and `mail` for people to sign in.

```sh
blokctl cloud login --url https://<panel>
blokctl cloud deploy --tier always-on --env BLOK_PUBLIC_APP_URL=https://<the server's address> --env WHITELISTED_EMAILS=@example.com
```
