# ADR 0003: The dashboard is the original's pages, converted

The screens of Trigger.dev 4.9.10 are Remix routes under Apache 2.0. We keep their components and replace what is behind
them, so a person who knows the original finds the same screens, and a newer version is a new run of a tool.

## How a page gets here

`client/convert/convert.ts` reads a checkout of the original. For each route in `client/convert/routes.ts` it takes the
component and all it reaches, drops loaders, actions and server code, and writes the result to `client/src/dashboard/`. The
type of what a loader gave goes to `data.gen.ts`, so a prop our server sends with another shape fails `tsc`. The few
functions of Remix the pages call are answered over Inertia by `client/src/dashboard/remix/`.

The server's half is one workflow per page or action in `workflows/v1/dashboard/`, with its SQL in `queries/dashboard/` and the
functions of `migrations/01*_dashboard*.sql`. Actions answer in JSON: `{ toast, redirectTo }`, or `{ problem: { message, fields } }`.

```sh
git clone --depth 1 -b v4.9.10 https://github.com/triggerdotdev/trigger.dev ref && (cd ref && pnpm install && pnpm run generate)
cd client && bun convert/convert.ts ../ref
```

## What the tool does not solve

It stops and names what it cannot turn. What is left to a person:

- **Every loader and action.** They are Prisma, Redis and ClickHouse; ours are SQL on our own tables.
- **Parts of Trigger.dev's own cloud**, replaced by files of ours (those with no notice in their first line): its logo and the
  sign-in page's pictures, the docs panel, feedback, the banners of billing, the AI assistant.
- **Text that names Trigger.dev as the server a person is on**: the files listed in `RENAMED`. The SDK and the CLI keep their name.
- **A few small edits** (`PATCHES`, each with its reason), mostly types of React 19. One that no longer matches fails the run.
- **Remix behaviour with no equal in Inertia**: which data is asked again after a write (`shouldRevalidate`), nested routes,
  fetchers. `remix/index.tsx` does it for the pages we have; a page that uses another function of Remix fails `tsc`.

## Where we differ on purpose

- Roles (owner, admin, developer) are always there; the original has them only with a plugin of its cloud. So are the
  organization's MFA rules, enforced on pages, personal tokens and CLI logins.
- Branches of dev and preview, API keys with an expiry and IP ranges, and alerts work as in the original's cloud.
- Webhooks, prompts, models, questions and dashboards are always there; the original turns some of them on for each organization.
- What calls to models cost is kept in Postgres too (`llm_calls`), so the pages of prompts and models work without ClickHouse.
  Questions and dashboards ask ClickHouse and say so when there is none (ADR 0002).
- The page of logs is read from Postgres (`logs_page`), from the same rows as the traces, so it reaches back the 7 days those are
  kept; the original keeps a table of its own for it in ClickHouse. Each answer reads 20,000 rows at most and says how far it
  came, and the page goes on by itself as the original's does. A search also finds a nested name by its whole path (`order.items`).
- The limits of concurrency can be raised on the page up to `MAX_ENVIRONMENT_CONCURRENCY`; the original sells them by the fifty.
- A run replayed to another environment takes a copy of its payload's file along; the original's points at the first one's.
- A chat of the playground is read from a channel of its own, told by a trigger when a record is stored, and not by asking again.
- The charts of queues need ClickHouse (`ANALYTICS_STORE=clickhouse`); how many wait now, and why one waits, always come from Postgres.
- Alerts on measures (the original's `ALERTS_ENABLED`) are there whenever ClickHouse is; without it the page lists the channels
  alone, as the original's does with the flag off. The rules a person's changes follow are in `migrations/0122`, tested in `tests/`.
- A language model writes queries, filters, schedules and payloads as in the original, but is asked once for an answer of a given
  shape, with all it may need, where the original gives it tools and up to five turns. A query is checked, and written once more
  when it is refused. The page gets the answer whole, not word by word. `contract/assistant.ts` plays both for the tests.
- The history of session upgrades names who changed a threshold through the API too, by the name or the last four characters of the key.
- The rate limits on the page of limits are ours: those of `rateLimits` in `blok.json` and of `buffers/accept`. A batch may send
  7,500 requests at once and 2,500 more every 10 seconds; the original's default is 1,200 and 100.
- Not here: billing, SSO, private networking, Vercel and the AI assistant (out of scope). The pages of billing lead to the
  organization, as on a server of one's own with the original, and the pages of integrations show what it shows there without a
  GitHub App and Vercel credentials: how the project is built, which is kept for the build server that is not here.
- Not here either, because a server of one's own with the original has none of them: signing in with OIDC tokens and support access
  (their cloud only), the audit log and security notices (their plugins), usage (billing), and trusted publishing (their build
  server). The page of remote MCP access is off there by default, and
  waits for signing in to the MCP server by OAuth ([mcp.md](../mcp.md)).

## How it is checked

`contract/dashboard.test.ts` presses the buttons in Chromium and asks the API whether it happened: runs, waitpoints, queues,
schedules, variables, keys, errors, deployments, chats, bulk actions, prompts, models, questions, dashboards, people, roles, MFA
and the CLI's sign-in. Then it opens every page of the four environments and fails if any threw or answered 5xx.
`contract/dashboard-links.test.ts` follows every link of the menus and pages, and fails if one leads nowhere.
`contract/dashboard-webhooks.test.ts` and `contract/dashboard-logs.test.ts` do the same for webhooks and logs, and
`dashboard-agents`, `dashboard-alerts`, `dashboard-assistant`, `dashboard-buffered`, `dashboard-queue-metrics`,
`dashboard-replays` and `dashboard-session-upgrades` for what their names say. Every node of `nodes/v1/dashboard/` has its own
cases.
