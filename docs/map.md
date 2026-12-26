# Where things are

| Path | What it holds |
|---|---|
| `workflows/`, `queries/`, `migrations/` | The server: one workflow per route, its SQL and its tables |
| `nodes/` | The nodes no built-in covers: `tokens/*`, `runs/*`, `schedules/*`, `batches/*`, `workers/*`; `auth` and `mail` are BLOK's blocks |
| `blok.json` `access` | Who may call each route: a rule by name, checked against the scopes of the key or token |
| `migrations/0009_run_engine.postgres.sql` | The run engine: which state may follow which, and what each move starts |
| `migrations/0013_deployments.postgres.sql` | Deployments: from a build to the version new runs get |
| `migrations/0014_supervisors.postgres.sql` | Worker groups: handing out deployed runs, checkpoints and runs given back |
| `migrations/0015_realtime.postgres.sql` | Following runs live: a run as the client's columns, what changed since it last asked, and who is told |
| `migrations/0016_streams.postgres.sql` | Streams: what a run writes, what is sent to it, and one look at either for a reader that follows it |
| `migrations/0017_waitpoint_tokens.postgres.sql` | The tokens a run waits for, as the API shows them |
| `migrations/0018_sandboxes.postgres.sql` | Deployed runs in sandboxes of BLOK Cloud: what is asked of it, and what its events mean for a run |
| `migrations/0021_errors.postgres.sql` | Failed runs in groups of the same error, and what people say of a group |
| `migrations/0022_alerts.postgres.sql` | Alerts: the channels of a project, what is told to each, and when an error is news |
| `migrations/0023_sessions.postgres.sql` | Sessions: a conversation that outlives its runs, its two channels, and the run that answers it |
| `migrations/0024_packets.postgres.sql` | Large payloads and outputs: where each is kept, and who may have its link |
| `migrations/0025_signals.postgres.sql` | Signals: a small message to every run of an environment, and the one that moves a reply to a newer version |
| `migrations/0032_webhooks.postgres.sql` | Webhooks that come in: the addresses a project declares, what came to each, who got it, and the runs that wait for one |
| `migrations/0033_monitoring_alerts.postgres.sql` | Monitoring alerts: which is evaluated next, by whom, and what each answer writes and tells |
| `migrations/0035_buffered_tasks.postgres.sql` | Buffered tasks: the windows items wait in, and the run each window becomes |
| `tests/` | The rules of them all, tried on the database: every move, calls that meet, silent workers |
| `verify/` | The life of a run as a TLA+ model, tried in every order of events. `verify/run.sh` checks it, and that each rule taken out breaks a promise |
| `client/` | The dashboard: the original's pages, converted ([ADR 0003](adr/0003-the-dashboard.md)) |
| `workflows/v1/dashboard/`, `queries/dashboard/`, `migrations/01*` | What its pages show and do |
| `docs/adr/` | Decisions, with the numbers behind them |
| `bench/events/` | 10 million events in three stores, behind `docs/adr/0002` |
| `contract/parity/` | Sends 6,986 requests to both servers and compares the answers: [what differs](parity.md) |
| `contract/use-cases/` | 25 pieces of work a product would do, run on both servers by `use-cases.test.ts` |
| `contract/all.sh` | Runs the test files side by side, each with an account of its own |
| `bench/compare/` | The official release against this server, measured by one command: [the numbers](comparison.md) |
| `official/` | Starts the official release the tests are checked against |
| `contract/example/` | The Trigger.dev project the tests run |
| `contract/*.test.ts` | The tests |
| `contract/measure.ts` | What `bench/compare/run.sh` asks of each server |
| `contract/crash.ts` | Kills our server again and again under load, then counts the runs |
| `contract/isolation.test.ts` | One organization asks every route for what belongs to another |
| `contract/chat/` | The chat of Trigger.dev's own quick start, its files unchanged, with a fake model (`contract/model.ts`) |
| `contract/deployer.ts` | Deploys by hand, without building an image |
| `contract/supervisor.ts` | A supervisor driven by hand; stop the real one before `supervisor.test.ts` |
| `contract/worker.ts` | A small worker that speaks the engine protocol, to try a run's life step by step |
