# Tests

Before a push: `blokctl check --db <postgres>`, `blokctl test --db <postgres>`, `blokctl doctor --reuse --min 60`
and `(cd client && bunx tsc -p .)`, and the rules of the run engine on a database of their own:
`TEST_DATABASE=postgres://postgres@localhost/postgres bun test tests`.
After a change to what a run's moves do, change the model with it and run `verify/run.sh` (Java 11 or newer).

## Contract tests

The contract tests use the official SDK and CLI from the outside, and run against either server. They
must pass on the official one first, so a failure on ours is a gap and not a wrong test.

```sh
official/up.sh                            # official server on http://localhost:8030 (Docker)
cd contract && bun install
TARGET=official bun account.ts            # an account, a project and its keys
TARGET=official bun test                  # every test
TARGET=official bun test -t "batch"       # the tests with "batch" in the name
```

`TARGET=blok` runs the same tests against this repository's server. `RUNNER=supervisor bun test runs.test.ts` runs the
example's deployed version through a supervisor instead of `trigger dev`; deploy `contract/example` to production first.
`alerts.test.ts` receives webhooks: set `ALERTS_TO` to an address of this machine that is not a private one, as the
servers call no other. Start our server with `ALERT_EVALUATION_CADENCE_CAP_SEC=5`, or it asks its alerts once a minute.
`SLOW=1` adds its test that waits for the servers to look for new errors, about 10 minutes.

`dashboard.test.ts` and `dashboard-webhooks.test.ts` press the buttons of our dashboard in a browser. Once: `bunx playwright-core install chromium` (or `CHROMIUM=<path>`),
then `TARGET=blok bun account.ts && TARGET=blok bun dashboard-scenario.ts` for the runs it looks at.

`slack.test.ts` plays Slack itself: `contract/slack.ts` says what our server needs for it.

One test fails on the official 4.9.10, by a fault of its own: a public token for one use works only the first time any
such token of an environment is used. Here each token works once, as its documentation says.

## Sandboxes

`contract/cloud.ts` answers the same API with this machine's Docker, for tests:

```sh
CLOUD_TOKEN=x CLOUD_HOST=<this machine, from a container> bun contract/cloud.ts      # then SANDBOX_CLOUD=http://...:3080
RUNNER=supervisor SANDBOX_CLOUD=http://...:3080 bun test runs.test.ts sandboxes.test.ts
```

`TARGET=blok bun waiting.ts` measures there what a waiting run costs and how fast runs start and go on (`ENGINE=podman` and
`DISK=<the agent's folder>/sandboxes` with the real ones).

Those are plain containers, which keep nothing in. With the real BLOK Cloud, `SANDBOX_REAL=1` also runs code that tries to reach
the machine, the panel, a cloud's metadata and another sandbox.

`contract/machine/run.sh` sets up a whole server on a clean Ubuntu 24.04 machine, ARM or x86, against the real BLOK Cloud.
