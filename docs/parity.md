# The API, answer by answer

[comparison.md](comparison.md) measures the two servers. This page says how their answers were compared, request by request, and what
still differs. The original is Trigger.dev 4.9.10, self-hosted and unmodified.

## How

```sh
bun contract/parity/routes.ts <checkout of the original>       # its routes, and why each one not found here is left out
cd contract
TARGET=official bun account.ts && TARGET=official bun parity/probe.ts official.json
TARGET=blok     bun account.ts && TARGET=blok     bun parity/probe.ts blok.json
bun parity/diff.ts official.json blok.json                     # every kind of difference, and how often
```

`probe.ts` makes the same world on a server (runs in each state, a batch, tokens, schedules, deployments, a second organization) and
sends each route about 30 requests: with each kind of key, with one that belongs to somebody else, with no body, with each field
missing, empty or of a wrong type, with every other method. Many of these no SDK would send: they look for what a server lets pass.

## Routes

The original answers 365 pairs of a method and a path. 240 are here and 125 are not, each with its reason in `LEFT_OUT` of
[`routes.ts`](../contract/parity/routes.ts): 52 are the back office of Trigger.dev's staff, 32 are a GET that only refuses the method,
26 belong to its cloud (billing, trusted publishing, Vercel, the dashboard's agent), and the rest are the hosted builder and the
secret proxy, which is off by default. The script fails when a route is neither here nor there.

## Answers (2026-12-25)

| | |
|---|---:|
| Requests sent to each server | 6,986 |
| Same status | 6,287 (90%) |
| Same class of status (2xx, 4xx, 5xx) | 6,745 (97%) |
| Accepted by both | 1,080 |
| ... and every field of the original's answer is in ours, with its type | 1,047 (97%) |

## What the comparison found, now fixed

- `debounce` was accepted and ignored: every trigger made its own run. It now keeps one delayed run, in both modes and with `maxDelay`.
- Options of a trigger that cannot be met were accepted: a version that does not exist, a queue or a task the version does not have.
- Bodies the original refuses were accepted in metadata, bulk actions, waitpoints, deployments and others.
- `GET /api/v1/runs/:runId/metadata` was missing.
- Public tokens could pause a queue, change its limits and send batches of a task, if their scopes allowed it. The original takes only a secret key there.
- Old names of time zones, such as `Asia/Calcutta`, were refused by schedules.
- A new waitpoint token came without the `x-trigger-jwt` header, so the SDK made one more call.

Then by running 25 whole pieces of work on the official SDK and CLI, the same code on both servers (`contract/use-cases`):

- What a run set in its metadata just before it ended was lost, for itself, its parent and its root.
- A payload or an output with a NUL, or with an emoji cut in half, made the list of its environment's runs answer 500, and stopped the copy of every run to the analytics.
- When two calls waited for one idempotency key at the same instant, one could answer 500.

## What still differs, on purpose

| Difference | Original | Here |
|---|---|---|
| Another method on a route | 405, or the action itself, or 400, or 500: it depends on the route | 405 with no body |
| No body, or `null`, where only optional fields are asked | 400 on some routes | the same as `{}`: BLOK's host reads it so |
| A delay, a time limit or a date sent as `true`, `null` or a list | read as a date of 1970 or 2001 | 400 |
| `metadata` sent as JSON inside a text, with no `metadataType` | stays a text | becomes the object |
| Something that is not there, asked with a public token for another | 404 | 403, or the reverse |
| Requests that end in an error 500 there | 500 | 2xx, 400 or 404 |
| Words of the messages about a wrong body | Zod's | BLOK's, with the field and what was expected |
| `shortcode` of an environment in a schedule, `isTruncated` in a trace | present | absent; the SDK declares neither in the answers it reads |
| Fields added here | | `triggerFunction` and `batchId` in lists of runs, `runs` in a batch of v2 |
| Half of an emoji in a payload or output | comes back as it was sent | `�`, the sign for a lost character; the code of the run still gets it as it was |
| Large files whose name has a `/` that is not encoded | accepted | 404; the SDK always encodes it |
