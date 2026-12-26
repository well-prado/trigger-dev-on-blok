# The MCP server

The app serves the tools of the original's own MCP server (4.9.10) at `POST /mcp`, under the same names and with the same arguments.
It is off by default there and here: `MCP_SERVER_ENABLED=true` turns it on. This is not the MCP server of the `trigger` CLI, which works
with this server as it is.

```sh
claude mcp add --transport http trigger https://<your server>/mcp
claude mcp login trigger
```

An agent signs in by OAuth, or comes in with a personal token (`--header "Authorization: Bearer tr_pat_..."`). It sees what
its person sees. Each tool is a workflow in `workflows/v1/mcp` that asks what the API's own route asks.
`mcp/find-environment@1` finds the environment and refuses any other person's. `contract/mcp-server.test.ts` asks both servers the same.

## Signing in

The server says where to sign in (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`), as the MCP
specification asks. An agent names itself by the address of a document about it (Claude Code does) or registers at `POST /oauth/register`;
it may be called back only on the person's own computer or at the addresses of the applications the original knows. `/oauth/authorize`
opens a page that shows who asks and what for, and nothing is given before the person agrees there. PKCE is always asked.

- An access token lasts an hour and is good for `/mcp` alone, not for the API. It opens the tools of the scopes that the person agreed to,
  32 in all; without any named, only those that read. The other tools say which scope they lack.
- Behind it is a personal token that nobody is told (`migrations/0045_agent_sign_in.postgres.sql`). It shows in the person's tokens, and to
  revoke it there ends the agent's access at once.
- What renews the access works once. When it comes back a second time, somebody copied it, and all of that sign-in ends. The same goes
  for the code.
- `list_environment_variables` answers only an agent that signed in and asked for `read:envvars`, and shows no secret.

`/orgs/:slug/settings/access` is where the owner of an organization says whether agents may come in at all, blocks the agent of a
member, and says which tools run without asking first. Those that delete or spend always ask, and so does every personal token.
`contract/mcp-oauth.test.ts` does all of this on both servers.

## Tools that change something

Each of them asks its person first, unless the organization says it need not. The first call fails with the address of a page of the
dashboard, `/mcp/confirm/:id`, which shows the tool, where it acts and its arguments; after the person approves it there, the same call
with the same arguments goes on, once. A question lasts ten minutes, and after a denial the agent may ask again in a minute. Secrets are
shown as a mark, and a call too long to be shown whole cannot be approved. The page also says what the call does (`queries/mcp/*-plan.sql`):
when that has changed since, the call asks anew, and what cannot be done is refused before anyone is asked. The node `mcp/confirm@1` does it,
one step in each workflow.

Taken so far, 72 of 74: `abort_bulk_action`, `activate_alert`, `activate_schedule`, `add_run_tags`, `archive_branch`, `archive_queue`, `batch_trigger_tasks`, `cancel_deployment`, `cancel_run`, `cancel_webhook_waiter`, `close_agent_chat`, `close_session`, `complete_waitpoint_token`, `create_alert`, `create_alert_group`, `create_branch`, `create_bulk_action`, `create_dashboard`, `create_project_in_org`, `create_prompt_override`, `create_schedule`, `deactivate_schedule`, `delete_alert`, `delete_dashboard`, `delete_playground_conversation`, `delete_project`, `delete_schedule`, `generate_webhook_secret`, `generate_webhook_verify_token`, `ignore_error`, `override_queue_concurrency`, `pause_environment`, `pause_queue`, `pause_webhook_endpoint`, `promote_deployment`, `promote_prompt_version`, `reactivate_prompt_override`, `remove_prompt_override`, `remove_webhook_secret`, `rename_project`, `replay_run`, `replay_run_to_environment`, `replay_webhook_delivery`, `reschedule_run`, `reset_queue_concurrency`, `reset_run_idempotency_key`, `resolve_alert`, `resolve_error`, `resume_environment`, `resume_queue`, `resume_webhook_endpoint`, `rollback_deployment`, `send_agent_message`, `set_dashboard_widgets`, `set_default_region`, `set_preview_auto_archive`, `set_webhook_secret`, `start_agent_chat`, `stop_alert`, `submit_feedback`, `trigger_task`, `unarchive_queue`, `ungroup_alert`, `unresolve_error`, `update_alert`, `update_dashboard`, `update_dashboard_widget`, `update_prompt_override`, `update_run_metadata`, `update_schedule`, `update_session`, `write_session_channel`.

## Tools that read

All 68. They take the arguments and the filters of the
original's. `contract/mcp-reads.test.ts` asks both servers the same.

A tool that waits (`wait_for_run_to_complete`, `read_run_stream`, `read_session_channel`) holds no connection to the database meanwhile.
`get_run_log_download` gives a link that is signed, lasts a minute and works once (`workflows/v1/runs/download-log`). What a webhook
compares a header with may be a secret, so filters are shown without it (`filter_shown`, `match_shown`). `search_docs` sends the words
of the search, and nothing else, to the search of trigger.dev/docs.

## What differs

- The original answers in prose, with what people wrote marked as untrusted. Ours answers the JSON of the API, without such marks.
- A chat (`start_agent_chat`) that is active already is refused before anyone is asked; the original asks, and then says so. A reply that takes
  more than 50 seconds goes on being read by the next call.
- `submit_feedback` keeps what was said in the table `mcp_feedback`, for whoever runs the server; the original sends it to its makers.
- A tool waits up to 50 seconds, not 60.
- `get_dashboard` gives every widget at once. `get_run_log_download` stops at 10,000 events, not 100,000.
- `list_tasks` has no count of the runs of the last day, `list_alert_channels` no latest delivery, `get_alert_details` no reading of this
  moment, and `get_prompt` neither the file of the prompt nor how many versions it has. `list_models` lists the catalogue of this server.
- `get_prompt` with a version that does not exist is an error here; the original answers with the prompt and says so.
- `search_logs` and `get_log` read the events in Postgres. The original refuses them while its events are kept there.

## What is missing

- `redeploy_deployment` and `deploy_tracked_branch`, which build on the original's own servers.
- Blocking an application for everybody at once: the original has no page for it either.
