// Written by `blokctl check` from the migrated database (ADR 0046). Do not edit.
export interface QueryRows {
  "alert-channels/project": {
    "id": string;
  };
  "alert-channels/project-by-slug": {
    "id": string;
  };
  "alert-channels/save": {
    "id": string | null;
    "sealedSecret": string | null;
  };
  "alert-channels/show": {
    "channel": unknown | null;
  };
  "alerts/facts": {
    "facts": unknown | null;
    "sealedSecret": string;
    "slackSender": string | null;
    "slackOwner": string | null;
    "slackUrl": string | null;
  };
  "alerts/refused": {
  };
  "alerts/sent": {
  };
  "alerts/take": {
    "id": string | null;
  };
  "alerts/watch-errors": {
    "looked": boolean | null;
  };
  "analytics/state": {
    "ready": boolean | null;
  };
  "batches/add-items": {
    "accepted": number | null;
    "deduplicated": number | null;
  };
  "batches/count-ended": {
    "id": string;
    "counted": string | null;
  };
  "batches/create": {
    "id": string;
    "answer": string | null;
    "claims": string | null;
  };
  "batches/find": {
    "runCount": number;
    "aborted": boolean | null;
  };
  "batches/get": {
    "batch": string | null;
  };
  "batches/get-counts": {
    "batch": string | null;
  };
  "batches/results": {
    "results": string | null;
  };
  "batches/seal": {
    "justSealed": boolean | null;
    "answer": string | null;
  };
  "batches/sent": {
    "answer": string | null;
    "claims": string | null;
    "runIds": unknown | null;
  };
  "batches/wait-for": {
    "id": string;
  };
  "branches/archive": {
    "id": string | null;
    "invalid": boolean | null;
    "unknown": boolean | null;
  };
  "branches/create": {
    "problem": string | null;
    "id": string | null;
    "taken": boolean | null;
    "name": string | null;
  };
  "branches/list": {
    "answer": unknown | null;
  };
  "branches/named": {
    "invalid": boolean | null;
  };
  "branches/place": {
    "projectId": string;
    "person": string | null;
    "wrongKey": string | null;
    "type": string | null;
  };
  "buffers/add": {
    "added": string | null;
  };
  "buffers/close-due": {
    "closed": number | null;
  };
  "buffers/find-task": {
    "isKnown": boolean | null;
    "buffer": unknown | null;
    "windows": number | null;
    "items": number | null;
  };
  "bulk-actions/abort": {
    "was": string;
  };
  "bulk-actions/create": {
    "id": string | null;
    "status": number | null;
    "shouldRetry": string | null;
    "answer": unknown | null;
  };
  "bulk-actions/get": {
    "shown": unknown | null;
  };
  "bulk-actions/list": {
    "page": unknown | null;
  };
  "bulk-actions/process": {
    "more": boolean | null;
  };
  "cli-logins/approve": {
    "callbackPort": number | null;
  };
  "cli-logins/create": {
    "approval": string | null;
  };
  "cli-logins/exchange": {
    "token": string | null;
  };
  "cli-logins/get": {
    "approved": boolean | null;
    "startedMinutesAgo": number | null;
  };
  "concurrency-limits/change": {
    "done": unknown | null;
  };
  "concurrency-limits/get": {
    "found": unknown | null;
  };
  "concurrency-limits/list": {
    "limits": unknown | null;
  };
  "dashboard/abort-bulk-action": {
    "toast": unknown | null;
  };
  "dashboard/access-page": {
    "page": unknown | null;
    "path": string | null;
  };
  "dashboard/access-tools": {
    "tools": unknown | null;
  };
  "dashboard/account": {
    "page": unknown | null;
  };
  "dashboard/account-security": {
    "page": unknown | null;
  };
  "dashboard/account-tokens": {
    "page": unknown | null;
  };
  "dashboard/add-variables": {
    "done": number | null;
  };
  "dashboard/after-logout": {
    "path": string | null;
  };
  "dashboard/agent": {
    "page": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/alert-channels": {
    "shown": unknown | null;
  };
  "dashboard/alert-to-draft": {
    "place": unknown | null;
    "channels": Array<unknown> | null;
  };
  "dashboard/answer-invite": {
    "problem": string | null;
    "said": string | null;
    "goesTo": string | null;
    "organizationId": string | null;
  };
  "dashboard/api-key": {
    "page": unknown | null;
  };
  "dashboard/api-key-answer": {
    "answer": unknown | null;
  };
  "dashboard/api-keys": {
    "page": unknown | null;
  };
  "dashboard/archive-branch": {
    "problem": string | null;
    "said": string | null;
  };
  "dashboard/archive-idle-branches": {
    "archived": number | null;
  };
  "dashboard/archive-problem": {
    "answer": unknown | null;
  };
  "dashboard/asked-channel": {
    "forms": unknown | null;
  };
  "dashboard/asked-error-alerts": {
    "projectId": string | null;
    "problem": string | null;
    "channels": unknown | null;
  };
  "dashboard/asked-variable-change": {
    "problem": string | null;
    "variables": unknown | null;
  };
  "dashboard/batch": {
    "page": unknown | null;
  };
  "dashboard/batches": {
    "page": unknown | null;
  };
  "dashboard/branch-answer": {
    "answer": unknown | null;
  };
  "dashboard/branch-kind": {
    "type": string | null;
    "made": unknown | null;
  };
  "dashboard/branches": {
    "page": unknown | null;
  };
  "dashboard/bulk-action": {
    "page": unknown | null;
  };
  "dashboard/bulk-action-files": {
    "id": string | null;
    "from": string | null;
    "to": string | null;
  };
  "dashboard/bulk-action-mail": {
    "to": string;
    "id": string;
    "path": string | null;
    "started": string | null;
    "completed": string | null;
    "total": number;
    "succeeded": number;
    "failed": number;
    "done": string | null;
    "action": string | null;
  };
  "dashboard/bulk-action-panel": {
    "panel": unknown | null;
  };
  "dashboard/bulk-action-progress": {
    "progress": unknown | null;
  };
  "dashboard/bulk-actions": {
    "page": unknown | null;
  };
  "dashboard/cancel-webhook-waiter": {
    "cancelled": string | null;
  };
  "dashboard/change-access": {
    "invalid": boolean | null;
    "answer": unknown | null;
  };
  "dashboard/change-account": {
    "success": boolean | null;
    "error": string | null;
    "to": string | null;
  };
  "dashboard/change-alert": {
    "toast": unknown | null;
    "problem": string | null;
  };
  "dashboard/change-api-keys": {
    "problem": string | null;
    "said": string | null;
    "name": string | null;
  };
  "dashboard/change-archiving": {
    "answer": unknown | null;
  };
  "dashboard/change-build-settings": {
    "toast": unknown | null;
  };
  "dashboard/change-channel": {
    "toast": unknown | null;
    "leads": string | null;
    "problem": unknown | null;
  };
  "dashboard/change-conversation": {
    "id": string | null;
  };
  "dashboard/change-error": {
    "found": boolean | null;
  };
  "dashboard/change-old-alert": {
    "status": number | null;
    "body": string | null;
  };
  "dashboard/change-organization": {
    "problem": unknown | null;
    "toast": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/change-project": {
    "problem": unknown | null;
    "toast": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/change-prompt": {
    "missing": string | null;
    "problem": string | null;
    "path": string | null;
  };
  "dashboard/change-role": {
    "problem": string | null;
    "ok": boolean | null;
  };
  "dashboard/change-security": {
    "toast": unknown | null;
    "redirectTo": string | null;
  };
  "dashboard/change-templates": {
    "label": string | null;
    "done": boolean | null;
  };
  "dashboard/change-threshold": {
    "problem": string | null;
    "said": string | null;
    "sign_threshold_changes": unknown | null;
  };
  "dashboard/change-variables": {
    "problem": string | null;
    "toast": unknown | null;
  };
  "dashboard/change-webhook-secret": {
    "change_webhook_secret": unknown | null;
  };
  "dashboard/change-widgets": {
    "done": unknown | null;
  };
  "dashboard/channel-form": {
    "shown": unknown | null;
  };
  "dashboard/chat-going-on": {
    "chat": string | null;
  };
  "dashboard/check-token": {
    "problem": unknown | null;
  };
  "dashboard/children-statuses": {
    "runs": unknown | null;
  };
  "dashboard/choose-region": {
    "problem": string | null;
    "said": string | null;
  };
  "dashboard/cli-approved": {
    "location": string | null;
    "answer": unknown | null;
  };
  "dashboard/cli-login": {
    "page": unknown | null;
  };
  "dashboard/close-session": {
    "said": string | null;
    "status": number | null;
  };
  "dashboard/compare-models": {
    "page": unknown | null;
  };
  "dashboard/complete-waitpoint": {
    "id": string;
    "valid": boolean | null;
    "said": string | null;
  };
  "dashboard/confirm-email-change": {
    "message": string | null;
    "type": string | null;
    "goesTo": string | null;
    "old": string | null;
    "new": string | null;
    "changedUserId": string | null;
  };
  "dashboard/create-branch": {
    "problem": string | null;
    "existed": boolean | null;
    "name": string | null;
    "path": string | null;
  };
  "dashboard/create-dashboard": {
    "id": string;
  };
  "dashboard/create-token": {
    "id": string;
    "name": string;
    "obfuscatedToken": string;
    "expiresAt": string | null;
  };
  "dashboard/dashboard": {
    "dashboard": unknown | null;
    "tasks": unknown | null;
    "history": unknown | null;
  };
  "dashboard/dashboard-choices": {
    "tasks": unknown | null;
    "models": unknown | null;
    "prompts": unknown | null;
    "operations": unknown | null;
    "providers": unknown | null;
  };
  "dashboard/delete-dashboard": {
    "title": string | null;
  };
  "dashboard/deliveries-to-send": {
    "kind": string | null;
    "deliveries": unknown | null;
  };
  "dashboard/delivery": {
    "shown": unknown | null;
    "event": string | null;
  };
  "dashboard/delivery-to-send": {
    "event": string | null;
    "headers": unknown;
    "verifier": unknown;
  };
  "dashboard/deployment": {
    "page": unknown | null;
  };
  "dashboard/deployment-activity": {
    "activity": unknown | null;
  };
  "dashboard/deployment-branches": {
    "branches": unknown | null;
  };
  "dashboard/deployments": {
    "page": unknown | null;
  };
  "dashboard/drop-error-alerts": {
    "dropped": number | null;
  };
  "dashboard/edit-alert": {
    "status": number | null;
    "problem": string | null;
    "leads": string | null;
  };
  "dashboard/ended-sessions": {
    "id": string;
    "expiresAt": number | null;
  };
  "dashboard/environment": {
    "id": string | null;
    "type": string | null;
    "slug": string | null;
    "projectId": string | null;
    "organizationId": string | null;
    "isLockedOut": boolean | null;
  };
  "dashboard/environment-limits": {
    "page": unknown | null;
  };
  "dashboard/environment-path": {
    "path": string | null;
  };
  "dashboard/error": {
    "page": unknown | null;
  };
  "dashboard/error-alerts": {
    "shown": unknown | null;
  };
  "dashboard/errors": {
    "page": unknown | null;
  };
  "dashboard/filter-choices": {
    "tasks": unknown | null;
    "queues": unknown | null;
    "versions": unknown | null;
    "tags": unknown | null;
  };
  "dashboard/finished-bulk-action": {
    "id": string;
  };
  "dashboard/free-run-key": {
    "id": string;
  };
  "dashboard/give-dev-environments": {
  };
  "dashboard/home": {
    "path": string | null;
  };
  "dashboard/invite-people": {
    "problem": string | null;
    "sent": unknown | null;
    "said": string | null;
    "organization": string;
    "inviter": string | null;
    "goesTo": string | null;
  };
  "dashboard/invites": {
    "invites": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/keep-question": {
    "id": string | null;
  };
  "dashboard/keep-webhook-secret": {
    "said": unknown | null;
  };
  "dashboard/limits": {
    "page": unknown | null;
  };
  "dashboard/list-path": {
    "path": string | null;
  };
  "dashboard/listed-alerts": {
    "listed": unknown | null;
    "since": number | null;
    "away": string | null;
  };
  "dashboard/live-deliveries": {
    "shown": unknown | null;
  };
  "dashboard/log": {
    "log": string | null;
    "about": string | null;
  };
  "dashboard/login-asked": {
    "send": unknown | null;
  };
  "dashboard/login-look": {
    "next": string | null;
    "error": string | null;
    "email": string | null;
    "method": string | null;
    "goesTo": string | null;
  };
  "dashboard/login-sent": {
    "goesTo": string | null;
    "email": string | null;
    "sent": boolean | null;
    "send": unknown | null;
    "error": string | null;
  };
  "dashboard/logs": {
    "page": unknown | null;
    "error": string | null;
  };
  "dashboard/made-organization": {
  };
  "dashboard/make-alert": {
    "status": number | null;
    "body": string | null;
  };
  "dashboard/manage-deployment": {
    "said": string | null;
    "problem": string | null;
    "sign_threshold_changes": unknown | null;
  };
  "dashboard/manage-queue": {
    "done": string | null;
    "problem": string | null;
    "goesTo": string | null;
  };
  "dashboard/manage-schedule": {
    "problem": string | null;
    "path": string | null;
  };
  "dashboard/mcp-confirmation": {
    "page": unknown | null;
  };
  "dashboard/mfa-needed": {
    "toast": unknown | null;
  };
  "dashboard/mfa-page": {
    "path": string | null;
  };
  "dashboard/mfa-setup": {
    "page": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/mfa-verify": {
    "page": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/missing-dev-environments": {
    "projectId": string | null;
    "memberId": string | null;
  };
  "dashboard/model-use": {
    "metrics": unknown | null;
  };
  "dashboard/model-uses": {
    "popular": unknown | null;
    "mine": unknown | null;
    "sparklines": unknown | null;
  };
  "dashboard/monitoring-alert": {
    "opened": unknown | null;
  };
  "dashboard/monitoring-alerts": {
    "listed": unknown | null;
    "since": number | null;
    "leads": string | null;
  };
  "dashboard/name-question": {
    "title": string | null;
  };
  "dashboard/new-alert-form": {
    "shown": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/new-organization": {
    "page": unknown | null;
  };
  "dashboard/new-project": {
    "page": unknown | null;
  };
  "dashboard/new-tasks": {
    "events": unknown | null;
  };
  "dashboard/no-notices": {
    "notices": unknown | null;
  };
  "dashboard/old-alerts": {
    "shown": unknown | null;
    "away": string | null;
  };
  "dashboard/one-code": {
    "code": string | null;
  };
  "dashboard/open-invite": {
    "toast": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/organization": {
    "id": string;
    "memberId": string;
    "role": string;
    "isLockedOut": boolean | null;
  };
  "dashboard/organization-security": {
    "page": unknown | null;
  };
  "dashboard/organization-settings": {
    "page": unknown | null;
    "projects": unknown | null;
  };
  "dashboard/page-behind": {
    "path": string | null;
  };
  "dashboard/pending-email": {
    "page": unknown | null;
  };
  "dashboard/person-environment": {
    "id": string;
    "type": string;
    "projectId": string;
    "organizationId": string;
    "path": string | null;
    "isLockedOut": boolean | null;
  };
  "dashboard/person-project": {
    "id": string;
    "organizationId": string;
    "isLockedOut": boolean | null;
  };
  "dashboard/person-run": {
    "id": string;
    "environmentId": string;
    "projectId": string;
    "environmentType": string;
    "path": string | null;
    "isLockedOut": boolean | null;
  };
  "dashboard/playground": {
    "page": unknown | null;
  };
  "dashboard/playground-agent": {
    "page": unknown | null;
  };
  "dashboard/presence": {
    "events": unknown | null;
  };
  "dashboard/project-address": {
    "path": string | null;
  };
  "dashboard/project-channels": {
    "shown": unknown | null;
  };
  "dashboard/project-deployment": {
    "environmentId": string;
  };
  "dashboard/project-integrations": {
    "page": unknown | null;
  };
  "dashboard/project-of-environment": {
    "id": string;
  };
  "dashboard/prompt": {
    "prompt": unknown | null;
    "versions": unknown | null;
    "current": unknown | null;
    "override": unknown | null;
    "models": unknown | null;
    "operations": unknown | null;
    "providers": unknown | null;
  };
  "dashboard/prompt-generations": {
    "generations": unknown | null;
    "pagination": unknown | null;
  };
  "dashboard/prompts": {
    "page": unknown | null;
  };
  "dashboard/question-history": {
    "history": unknown | null;
    "canWatch": boolean | null;
  };
  "dashboard/question-to-name": {
    "query": string | null;
  };
  "dashboard/queue": {
    "page": unknown | null;
  };
  "dashboard/queue-keys": {
    "loadedAt": number | null;
    "rows": unknown | null;
  };
  "dashboard/queue-names": {
    "queues": unknown | null;
    "currentPage": number | null;
    "hasMore": boolean | null;
    "hasFilters": boolean | null;
  };
  "dashboard/queue-window": {
    "from": number | null;
    "to": number | null;
    "environment": unknown | null;
    "page": number | null;
  };
  "dashboard/queues": {
    "page": unknown | null;
    "names": unknown | null;
    "from": number | null;
    "to": number | null;
  };
  "dashboard/regions": {
    "page": unknown | null;
  };
  "dashboard/remember-environment": {
    "remember_environment": unknown | null;
  };
  "dashboard/remove-member": {
    "problem": string | null;
    "said": string | null;
    "goesTo": string | null;
  };
  "dashboard/rename-dashboard": {
    "dashboard": unknown | null;
  };
  "dashboard/renew-invite": {
    "email": string;
    "token": string;
    "organization": string;
    "inviter": string | null;
    "goesTo": string | null;
  };
  "dashboard/replace-root-key": {
    "said": string | null;
  };
  "dashboard/replay-form": {
    "concurrencyKey": string | null;
    "maxAttempts": number | null;
    "maxDurationSeconds": number | null;
    "machinePreset": string | null;
    "region": string | null;
    "regions": unknown | null;
    "ttlSeconds": number | null;
    "idempotencyKey": string | null;
    "runTags": Array<unknown>;
    "payload": string | null;
    "payloadType": string;
    "buffer": unknown | null;
    "queue": string;
    "metadata": string | null;
    "metadataType": string;
    "defaultTaskQueue": unknown | null;
    "latestVersions": unknown | null;
    "currentVersion": string | null;
    "taskInCurrentVersion": boolean | null;
    "disableVersionSelection": boolean | null;
    "environment": unknown | null;
    "environments": unknown | null;
    "environmentId": string;
  };
  "dashboard/revoke-invite": {
    "email": string;
    "goesTo": string | null;
  };
  "dashboard/revoke-token": {
    "id": string;
  };
  "dashboard/roles": {
    "page": unknown | null;
  };
  "dashboard/root": {
    "root": unknown | null;
  };
  "dashboard/root-key": {
    "sealed": string;
    "prefix": string | null;
    "id": string;
  };
  "dashboard/run": {
    "run": unknown | null;
    "alertsEnabled": boolean | null;
    "runsList": unknown | null;
    "isAgentRun": boolean | null;
    "isTruncated": boolean | null;
    "spans": string | null;
  };
  "dashboard/run-address": {
    "path": string | null;
    "toast": unknown | null;
  };
  "dashboard/run-changes": {
    "events": unknown | null;
    "ended": boolean | null;
    "mark": string | null;
  };
  "dashboard/run-leads": {
    "isHere": boolean | null;
    "path": string | null;
  };
  "dashboard/run-status": {
    "isFinished": boolean | null;
    "startedAt": string | null;
    "completedAt": string | null;
  };
  "dashboard/run-tags": {
    "tags": unknown | null;
    "hasMore": boolean | null;
    "hasFilters": boolean | null;
  };
  "dashboard/run-waiting": {
    "unchanged": boolean | null;
    "countsOnly": boolean | null;
    "facts": unknown | null;
    "waiting": unknown | null;
    "queue": string;
    "environment": unknown | null;
  };
  "dashboard/runs": {
    "page": unknown | null;
  };
  "dashboard/runs-live": {
    "runs": unknown | null;
    "count": number | null;
    "since": number | null;
  };
  "dashboard/runs-sample": {
    "runs": unknown | null;
  };
  "dashboard/saved-schedule": {
    "message": string | null;
    "toast": unknown | null;
    "path": string | null;
  };
  "dashboard/schedule": {
    "schedule": unknown | null;
    "runs": unknown | null;
    "loadedAt": number | null;
    "path": string | null;
  };
  "dashboard/schedule-asked": {
    "window": string | null;
    "id": string | null;
    "key": string | null;
  };
  "dashboard/schedule-form": {
    "form": unknown | null;
    "goesTo": string | null;
    "found": boolean | null;
  };
  "dashboard/schedule-place": {
    "id": string;
  };
  "dashboard/sealed-alert-channels": {
    "id": string;
    "secret": string;
  };
  "dashboard/sealed-project-channels": {
    "id": string;
    "secret": string;
  };
  "dashboard/session": {
    "page": unknown | null;
  };
  "dashboard/session-look": {
    "answer": unknown | null;
  };
  "dashboard/session-of-run": {
    "id": string;
  };
  "dashboard/session-runs": {
    "page": unknown | null;
  };
  "dashboard/session-seconds": {
    "seconds": number;
  };
  "dashboard/session-upgrades": {
    "page": unknown | null;
    "otherwise": string | null;
  };
  "dashboard/sessions": {
    "page": unknown | null;
  };
  "dashboard/set-environment-limit": {
    "problem": string | null;
  };
  "dashboard/shell": {
    "root": unknown | null;
    "organization": unknown | null;
    "environment": unknown | null;
    "moved": boolean | null;
    "projectId": string | null;
    "environmentId": string | null;
  };
  "dashboard/short-address": {
    "path": string | null;
  };
  "dashboard/slack": {
    "page": unknown | null;
  };
  "dashboard/span": {
    "alertsEnabled": boolean | null;
    "type": string | null;
    "run": unknown | null;
    "context": string | null;
    "waitFacts": unknown | null;
    "waiting": unknown | null;
    "environment": unknown | null;
    "queue": string | null;
    "queueMetrics": unknown | null;
    "currentVersion": string | null;
    "spans": string | null;
    "waitpoint": unknown | null;
    "prompt": unknown | null;
    "triggeredRuns": unknown | null;
  };
  "dashboard/spend-link": {
    "email": string | null;
  };
  "dashboard/start-bulk-action": {
    "id": string | null;
    "toast": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/start-conversation": {
    "problem": string | null;
    "run": string | null;
    "conversation": string | null;
  };
  "dashboard/started-run": {
    "spanId": string;
    "path": string | null;
  };
  "dashboard/take-question-slot": {
    "slot": string | null;
    "environment": unknown | null;
    "names": unknown | null;
  };
  "dashboard/task": {
    "ofKind": boolean | null;
    "goesTo": string | null;
    "page": unknown | null;
    "schedules": unknown | null;
  };
  "dashboard/task-names": {
    "tasks": unknown | null;
  };
  "dashboard/task-source": {
    "files": string | null;
  };
  "dashboard/task-webhooks": {
    "shown": unknown | null;
  };
  "dashboard/tasks": {
    "page": unknown | null;
  };
  "dashboard/team": {
    "page": unknown | null;
    "settings": unknown | null;
  };
  "dashboard/test-answer": {
    "answer": unknown | null;
  };
  "dashboard/test-asked": {
    "runs": unknown | null;
    "problem": string | null;
  };
  "dashboard/test-task": {
    "found": unknown | null;
    "goesTo": string | null;
  };
  "dashboard/test-tasks": {
    "page": unknown | null;
  };
  "dashboard/threshold-choices": {
    "choices": unknown | null;
  };
  "dashboard/timezone": {
    "name": string | null;
  };
  "dashboard/token": {
    "page": unknown | null;
  };
  "dashboard/tokens": {
    "page": unknown | null;
  };
  "dashboard/trace-to-write": {
    "run": unknown | null;
    "spans": string | null;
  };
  "dashboard/transcript-asked": {
    "key": string | null;
  };
  "dashboard/transcript-file": {
    "available": boolean | null;
    "url": string | null;
    "problem": string | null;
  };
  "dashboard/turn-webhook": {
    "toast": unknown | null;
  };
  "dashboard/usable-channels": {
    "channels": unknown | null;
    "limits": unknown | null;
  };
  "dashboard/variables": {
    "known": unknown | null;
    "sealed": unknown | null;
  };
  "dashboard/versions": {
    "versions": unknown | null;
    "hasFilters": boolean | null;
  };
  "dashboard/waitpoint-tags": {
    "tags": unknown | null;
    "hasMore": boolean | null;
    "hasFilters": boolean | null;
  };
  "dashboard/watchable-errors": {
    "shown": unknown | null;
  };
  "dashboard/webhook": {
    "page": unknown | null;
    "id": string;
    "capturedAt": string | null;
    "captured": Array<unknown> | null;
  };
  "dashboard/webhook-sent": {
    "said": unknown | null;
  };
  "dashboard/webhook-to-change": {
    "id": string;
    "declaredId": string;
    "scheme": string | null;
    "provesItself": boolean | null;
  };
  "dashboard/webhook-to-send": {
    "id": string;
    "isActive": boolean | null;
    "verifier": unknown;
    "url": string | null;
    "endpoint": unknown | null;
    "sealed": unknown | null;
  };
  "dashboard/webhooks": {
    "page": unknown | null;
  };
  "dashboard/welcome": {
    "problem": unknown | null;
    "toast": unknown | null;
    "goesTo": string | null;
  };
  "deployments/cancel": {
    "found": boolean | null;
    "stopped": boolean | null;
  };
  "deployments/current": {
    "deployment": string | null;
  };
  "deployments/fail": {
  };
  "deployments/finalize": {
    "event": string | null;
  };
  "deployments/finish": {
    "problem": string | null;
  };
  "deployments/get": {
    "deployment": string | null;
  };
  "deployments/give-up": {
  };
  "deployments/index": {
    "worker": unknown | null;
  };
  "deployments/list": {
    "page": string | null;
  };
  "deployments/progress": {
    "found": boolean | null;
    "moved": boolean | null;
  };
  "deployments/promote": {
    "problem": string | null;
    "shown": string | null;
    "sign_threshold_changes": unknown | null;
  };
  "deployments/report-variables": {
    "isKept": boolean | null;
  };
  "deployments/start": {
    "made": string | null;
    "problem": string | null;
    "version": string | null;
  };
  "deployments/to-push": {
    "over": boolean | null;
    "repository": string;
    "uri": string | null;
  };
  "env-vars/delete": {
    "name": string;
  };
  "env-vars/exists": {
    "name": string;
  };
  "env-vars/list": {
    "name": string;
    "sealed": string;
    "aad": string | null;
    "isSecret": boolean;
    "inRuns": boolean;
    "inBuilds": boolean;
  };
  "env-vars/set": {
  };
  "env-vars/taken": {
    "name": string;
  };
  "environments/dev-config": {
    "id": string;
    "projectRef": string;
    "maxConcurrency": number;
  };
  "environments/find": {
    "id": string | null;
    "type": string | null;
    "stage": string | null;
    "organizationId": string | null;
    "branchName": string | null;
    "wrongProject": boolean | null;
    "missing": string | null;
  };
  "environments/get": {
    "type": string;
  };
  "environments/is-connected": {
    "isConnected": boolean | null;
  };
  "environments/key": {
    "id": string;
    "sealedKey": string;
    "sessionPrefix": string | null;
    "name": string;
    "projectId": string;
    "defaultRuntime": string;
    "noBranch": boolean | null;
  };
  "environments/list": {
    "id": string;
    "slug": string;
    "type": string;
    "isBranchableEnvironment": boolean | null;
    "branchName": string | null;
    "paused": boolean;
  };
  "environments/open-session": {
    "expiresAt": string | null;
    "name": string | null;
  };
  "environments/pause": {
    "paused": boolean;
  };
  "environments/seen": {
  };
  "environments/shown-key": {
    "id": string;
    "presented": string | null;
    "sealedKey": string;
    "sessionPrefix": string | null;
    "name": string;
    "projectId": string;
    "defaultRuntime": string;
    "noBranch": boolean | null;
  };
  "environments/whoami": {
    "environment": unknown | null;
  };
  "errors/change": {
    "error": string | null;
  };
  "errors/get": {
    "error": unknown | null;
  };
  "errors/list": {
    "problem": string | null;
    "page": string | null;
  };
  "files/get": {
    "contentType": string;
    "body": string | null;
  };
  "files/keep": {
  };
  "health/check": {
    "here": number | null;
  };
  "image-repositories/keep": {
  };
  "image-repositories/missing": {
    "name": string;
  };
  "mcp/alert": {
    "alert": unknown | null;
    "events": unknown | null;
    "members": unknown | null;
  };
  "mcp/alert-channels": {
    "channels": unknown | null;
  };
  "mcp/alert-ground": {
    "problem": string | null;
    "project": unknown | null;
    "environment": unknown | null;
    "channels": Array<unknown> | null;
    "body": unknown | null;
  };
  "mcp/alert-plan": {
    "problem": string | null;
    "note": string | null;
    "id": string | null;
    "shown": string | null;
    "change": unknown | null;
  };
  "mcp/alerts": {
    "alerts": unknown | null;
  };
  "mcp/answer-confirmation": {
    "answer": unknown | null;
  };
  "mcp/archiving-plan": {
    "problem": string | null;
    "note": string | null;
    "change": unknown | null;
  };
  "mcp/asked-widgets": {
    "widgets": unknown | null;
  };
  "mcp/batch-items": {
    "items": unknown | null;
  };
  "mcp/batch-runs": {
    "runs": unknown | null;
    "nextCursor": string | null;
  };
  "mcp/branch-plan": {
    "problem": string | null;
    "note": string | null;
    "projectId": string;
    "kind": string | null;
    "name": string | null;
    "id": string | null;
  };
  "mcp/branches": {
    "branches": unknown | null;
    "currentPage": unknown | null;
    "totalPages": unknown | null;
  };
  "mcp/bulk-action-plan": {
    "problem": string | null;
    "note": string | null;
    "count": string | null;
  };
  "mcp/bulk-selection": {
    "problem": string | null;
    "note": string | null;
    "count": string | null;
    "filter": unknown | null;
  };
  "mcp/change-alert": {
    "problem": string | null;
  };
  "mcp/change-error": {
    "task": string | null;
  };
  "mcp/chat-plan": {
    "problem": string | null;
    "chatId": string | null;
    "note": string | null;
  };
  "mcp/claim-chat": {
    "sessionId": string | null;
    "lastSeen": number | null;
    "isAnswering": boolean | null;
    "isMine": boolean | null;
  };
  "mcp/close-chat": {
    "sessionId": string;
    "isTold": boolean | null;
  };
  "mcp/conversation-plan": {
    "problem": string | null;
    "note": string | null;
    "id": string | null;
    "agent": string | null;
  };
  "mcp/conversations": {
    "conversations": unknown | null;
  };
  "mcp/dashboard-place": {
    "url": string | null;
  };
  "mcp/dashboard-plan": {
    "problem": string | null;
    "note": string | null;
    "id": string | null;
    "revision": string | null;
    "organizationId": string | null;
    "url": string | null;
  };
  "mcp/delivery-plan": {
    "note": string | null;
  };
  "mcp/deployment-id": {
    "id": string;
  };
  "mcp/deployment-plan": {
    "problem": string | null;
    "note": string | null;
  };
  "mcp/environment": {
    "environment": unknown | null;
    "paused": boolean;
  };
  "mcp/environment-plan": {
    "problem": string | null;
    "note": string | null;
  };
  "mcp/error": {
    "error": unknown | null;
    "runs": unknown | null;
    "pagination": unknown | null;
  };
  "mcp/error-plan": {
    "problem": string | null;
    "note": string | null;
  };
  "mcp/keep-feedback": {
  };
  "mcp/leave-chat": {
  };
  "mcp/list-orgs": {
    "id": string;
    "title": string;
    "slug": string;
    "createdAt": string | null;
  };
  "mcp/list-variables": {
    "isFound": boolean | null;
    "total": number | null;
    "nextOffset": number | null;
    "variables": unknown | null;
  };
  "mcp/logs": {
    "logs": unknown | null;
    "pagination": unknown | null;
    "progress": unknown | null;
    "error": string | null;
  };
  "mcp/new-alert-plan": {
    "problem": string | null;
    "note": string | null;
  };
  "mcp/project-plan": {
    "problem": string | null;
    "note": string | null;
    "id": string | null;
  };
  "mcp/projects": {
    "projectRef": string;
    "name": string;
    "slug": string;
    "createdAt": string | null;
    "organization": unknown | null;
  };
  "mcp/prompt-plan": {
    "problem": string | null;
    "note": string | null;
  };
  "mcp/question-history": {
    "history": unknown | null;
  };
  "mcp/queue": {
    "queue": unknown | null;
    "keys": unknown | null;
    "oldestQueuedAt": unknown | null;
    "names": Array<unknown> | null;
    "from": number | null;
    "to": number | null;
  };
  "mcp/queue-plan": {
    "problem": string | null;
    "note": string | null;
    "change": unknown | null;
  };
  "mcp/refusal": {
    "refusal": string | null;
  };
  "mcp/replay-elsewhere-plan": {
    "problem": string | null;
    "note": string | null;
    "version": string | null;
  };
  "mcp/run-key": {
    "task": string;
    "key": string | null;
  };
  "mcp/run-log": {
    "run": unknown | null;
    "spans": string | null;
  };
  "mcp/run-place": {
    "url": string | null;
  };
  "mcp/run-spans": {
    "spans": string | null;
    "next": string | null;
  };
  "mcp/run-stream": {
    "stream": string | null;
    "isAwaitable": boolean | null;
    "keys": unknown | null;
    "problem": string | null;
  };
  "mcp/schedule-plan": {
    "problem": string | null;
    "note": string | null;
    "task": string | null;
    "cron": string | null;
    "timezone": string | null;
    "externalId": string | null;
    "window": string | null;
  };
  "mcp/schedules": {
    "schedules": string | null;
    "count": number | null;
    "pages": number | null;
  };
  "mcp/session-channel": {
    "stream": string | null;
    "isAwaitable": boolean | null;
  };
  "mcp/session-plan": {
    "problem": string | null;
    "note": string | null;
    "id": string | null;
  };
  "mcp/sessions": {
    "sessions": unknown | null;
    "pagination": unknown | null;
    "agents": unknown | null;
  };
  "mcp/set-archiving": {
    "problem": string | null;
  };
  "mcp/start-bulk-action": {
    "id": string | null;
    "problem": string | null;
    "said": string | null;
  };
  "mcp/start-chat": {
    "problem": string | null;
    "sessionId": string | null;
    "runId": string | null;
  };
  "mcp/task-webhook": {
    "task": unknown | null;
  };
  "mcp/tasks": {
    "version": string;
    "tasks": unknown | null;
    "pages": number | null;
  };
  "mcp/tell-chat": {
    "isSent": boolean | null;
    "problem": string | null;
    "leftRun": string | null;
  };
  "mcp/waiter-plan": {
    "problem": string | null;
    "note": string | null;
  };
  "mcp/waitpoint-plan": {
    "problem": string | null;
    "note": string | null;
    "isTimeout": string | null;
  };
  "mcp/webhook-plan": {
    "problem": string | null;
    "note": string | null;
    "id": string | null;
    "declaredId": string | null;
  };
  "mcp/webhook-waiters": {
    "waiters": unknown | null;
    "total": number | null;
    "nextCursor": string | null;
  };
  "metrics/store": {
    "stored": number | null;
  };
  "monitoring-alerts/act": {
    "status": number | null;
    "body": string | null;
  };
  "monitoring-alerts/create": {
    "status": number | null;
    "body": string | null;
  };
  "monitoring-alerts/get": {
    "alert": string | null;
  };
  "monitoring-alerts/list": {
    "status": number | null;
    "body": string | null;
  };
  "monitoring-alerts/settle": {
    "settled": boolean | null;
  };
  "monitoring-alerts/take": {
    "id": string | null;
    "lease": string | null;
  };
  "monitoring-alerts/to-draft": {
    "project": unknown | null;
    "environment": unknown | null;
    "environmentId": string | null;
    "channels": Array<unknown> | null;
  };
  "monitoring-alerts/to-evaluate": {
    "alert": unknown | null;
    "environment": unknown | null;
    "members": unknown | null;
  };
  "oauth/answer": {
    "path": string | null;
    "isOver": boolean | null;
  };
  "oauth/end": {
    "end_personal_token": unknown | null;
  };
  "oauth/find-client": {
    "redirectUris": unknown | null;
    "documentUrl": string | null;
  };
  "oauth/is-asked": {
    "isAgent": boolean | null;
  };
  "oauth/keep-document": {
  };
  "oauth/register": {
    "clientId": string;
    "issuedAt": number | null;
  };
  "oauth/scopes": {
    "scopes": unknown | null;
  };
  "oauth/start-code": {
    "path": string | null;
  };
  "oauth/sweep": {
    "sweep_oauth": unknown | null;
  };
  "oauth/trade": {
    "error": string | null;
    "description": string | null;
    "tokenId": string | null;
    "clientId": string | null;
    "scopes": unknown | null;
    "scope": string | null;
    "seconds": number | null;
  };
  "organizations/count-invites": {
    "n": number | null;
  };
  "organizations/create": {
    "id": string;
    "title": string;
    "slug": string;
    "createdAt": string | null;
  };
  "organizations/delete": {
    "problem": string | null;
  };
  "organizations/invite": {
    "problem": string | null;
    "sent": unknown | null;
    "members": unknown | null;
    "waiting": unknown | null;
    "invited": unknown | null;
    "status": string | null;
    "organization": string;
    "inviter": string | null;
  };
  "organizations/list": {
    "id": string;
    "title": string;
    "slug": string;
    "createdAt": string | null;
  };
  "organizations/membership": {
    "id": string;
    "memberId": string;
    "maxProjects": number;
    "full": boolean | null;
  };
  "organizations/mine": {
    "id": string | null;
    "rights": string | null;
  };
  "organizations/people": {
    "members": unknown | null;
    "invites": unknown | null;
  };
  "organizations/remove-member": {
    "problem": string | null;
    "id": string | null;
    "person": unknown | null;
  };
  "organizations/rename": {
    "id": string;
    "title": string;
    "slug": string;
  };
  "organizations/revoke-invite": {
    "id": string;
    "email": string;
  };
  "packets/find": {
    "key": string | null;
    "storagePath": string | null;
    "status": number | null;
    "problem": string | null;
  };
  "packets/of-run": {
    "key": string | null;
    "problem": string | null;
  };
  "packets/of-waitpoint": {
    "key": string | null;
    "problem": string | null;
  };
  "people/say-name": {
    "updated": boolean | null;
  };
  "projects/choose-region": {
    "status": number | null;
    "body": unknown | null;
  };
  "projects/create": {
  };
  "projects/delete": {
    "id": string;
  };
  "projects/get": {
    "id": string;
    "externalRef": string;
    "name": string;
    "slug": string;
    "createdAt": string | null;
    "defaultRegion": string | null;
    "organization": unknown | null;
    "defaultRuntime": string;
  };
  "projects/initialize": {
    "id": string;
    "initializedAt": string | null;
  };
  "projects/list": {
    "id": string;
    "externalRef": string;
    "name": string;
    "slug": string;
    "createdAt": string | null;
    "defaultRegion": string | null;
    "organization": unknown | null;
  };
  "projects/list-runtimes": {
    "answer": string | null;
  };
  "projects/rename": {
    "id": string;
    "name": string;
  };
  "prompts/change": {
    "missing": string | null;
    "problem": string | null;
    "version": number | null;
  };
  "prompts/get": {
    "id": string;
    "slug": string;
    "description": string | null;
    "type": string;
    "tags": Array<unknown>;
    "defaultModel": string | null;
    "defaultConfig": unknown | null;
    "variableSchema": unknown | null;
    "version": number | null;
    "text": string | null;
    "model": string | null;
    "config": unknown | null;
    "shown": unknown | null;
    "labels": Array<unknown> | null;
    "usedModel": string | null;
    "usedConfig": unknown | null;
  };
  "prompts/list": {
    "slug": string;
    "friendlyId": string;
    "description": string | null;
    "tags": Array<unknown>;
    "defaultModel": string | null;
    "currentVersion": number;
    "hasOverride": boolean | null;
    "updatedAt": string | null;
  };
  "prompts/versions": {
    "versions": unknown | null;
  };
  "query-dashboards/change": {
    "done": unknown | null;
  };
  "query-dashboards/create": {
    "dashboard": unknown | null;
  };
  "query-dashboards/get": {
    "dashboard": unknown | null;
  };
  "query-dashboards/list": {
    "dashboards": unknown | null;
  };
  "query-dashboards/remove": {
    "id": string;
  };
  "query-dashboards/widget": {
    "known": boolean | null;
    "widget": unknown | null;
  };
  "query/give-slot": {
  };
  "query/take-slot": {
    "slot": string | null;
    "environment": unknown | null;
  };
  "queues/change": {
    "done": unknown | null;
  };
  "queues/get": {
    "queue": unknown | null;
  };
  "queues/list": {
    "queues": unknown | null;
  };
  "queues/measured": {
    "environment": unknown | null;
    "queue": string | null;
  };
  "realtime/batch": {
    "body": string | null;
    "offset": string | null;
    "handle": string | null;
    "cursor": string | null;
    "schema": string | null;
    "changes": number | null;
  };
  "realtime/follow": {
    "followed": boolean | null;
  };
  "realtime/run": {
    "body": string | null;
    "offset": string | null;
    "handle": string | null;
    "cursor": string | null;
    "schema": string | null;
    "changes": number | null;
  };
  "realtime/runs": {
    "body": string | null;
    "offset": string | null;
    "handle": string | null;
    "cursor": string | null;
    "schema": string | null;
    "changes": number | null;
  };
  "reports/environment": {
    "environment": unknown | null;
    "waiting": number | null;
    "format": string | null;
  };
  "runs/abandon": {
    "canceled": number | null;
  };
  "runs/add-tags": {
    "added": number | null;
    "total": number | null;
    "message": string | null;
  };
  "runs/advance-time": {
    "advanced": number | null;
  };
  "runs/await-deployed": {
  };
  "runs/cancel": {
    "id": string;
    "canceled": number | null;
  };
  "runs/commit": {
    "commit": string | null;
  };
  "runs/continue": {
    "continued": unknown | null;
  };
  "runs/current": {
    "snapshotId": string;
    "executionStatus": string;
    "attempt": number;
    "nextAttempt": number | null;
    "bareId": string | null;
    "maxAttempts": number | null;
    "task": string;
    "machine": string | null;
    "lockedVersion": string | null;
    "environmentId": string;
    "environmentType": string;
    "development": boolean | null;
    "withheld": string | null;
    "organizationId": string;
    "projectId": string;
    "projectRef": string;
    "retry": string | null;
  };
  "runs/end-attempt": {
    "run": unknown | null;
    "snapshot": unknown | null;
  };
  "runs/execution": {
    "execution": unknown | null;
  };
  "runs/execution-since": {
    "snapshots": unknown | null;
    "hold": boolean | null;
  };
  "runs/exists": {
    "id": string;
  };
  "runs/find-project": {
    "place": unknown | null;
  };
  "runs/get": {
    "run": unknown | null;
    "files": unknown | null;
  };
  "runs/get-metadata": {
    "metadata": string | null;
    "metadataType": string;
  };
  "runs/give-back": {
    "status": number | null;
    "shouldRetry": string | null;
    "body": unknown | null;
  };
  "runs/heartbeat": {
    "id": string;
  };
  "runs/list": {
    "page": string | null;
  };
  "runs/lock-metadata": {
    "id": string;
    "metadata": string | null;
    "metadataType": string;
    "parentId": string | null;
    "rootId": string | null;
  };
  "runs/replayed": {
    "task": string;
    "files": unknown | null;
    "environmentId": string;
    "archived": boolean | null;
    "queueMissing": boolean | null;
    "versionMissing": boolean | null;
    "old": unknown | null;
  };
  "runs/reschedule": {
    "id": string;
  };
  "runs/reset-key": {
    "id": string;
  };
  "runs/result": {
    "result": string | null;
  };
  "runs/set-metadata": {
    "id": string;
  };
  "runs/start-attempt": {
    "run": unknown | null;
    "snapshot": unknown | null;
    "execution": unknown | null;
  };
  "runs/start-problem": {
    "problem": string | null;
  };
  "runs/suspend": {
    "answer": unknown | null;
  };
  "runs/take": {
    "runs": unknown | null;
  };
  "runs/take-deployed": {
    "runs": unknown | null;
  };
  "runs/trigger": {
    "id": string | null;
    "isCached": boolean | null;
    "claims": string | null;
  };
  "runs/wait-for": {
    "id": string;
  };
  "sandboxes/ask-freeze": {
    "name": string;
  };
  "sandboxes/cursor": {
    "after": number | null;
  };
  "sandboxes/move-cursor": {
  };
  "sandboxes/not-frozen": {
  };
  "sandboxes/refused": {
    "goesOn": boolean | null;
  };
  "sandboxes/request": {
    "body": unknown | null;
  };
  "sandboxes/see": {
    "name": string | null;
    "queue": string | null;
  };
  "sandboxes/started": {
  };
  "sandboxes/take": {
    "name": string | null;
    "queue": string | null;
  };
  "sandboxes/to-freeze": {
    "id": string | null;
  };
  "sandboxes/to-remove": {
    "id": string | null;
  };
  "sandboxes/to-resume": {
    "id": string | null;
    "body": unknown | null;
  };
  "sandboxes/to-start": {
    "environmentId": string;
  };
  "sandboxes/wait-warm": {
    "taken": unknown | null;
    "status": number | null;
  };
  "schedules/delete": {
    "id": string;
  };
  "schedules/get": {
    "schedules": string | null;
  };
  "schedules/list": {
    "schedules": string | null;
    "count": number | null;
    "pages": number | null;
  };
  "schedules/save": {
    "problem": string | null;
    "schedules": string | null;
  };
  "schedules/set-active": {
    "schedules": string | null;
  };
  "sessions/append": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
    "leftRun": string | null;
  };
  "sessions/change": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "sessions/close": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "sessions/get": {
    "session": unknown | null;
  };
  "sessions/hand-over": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "sessions/init-stream": {
    "answer": unknown | null;
  };
  "sessions/list": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "sessions/look": {
    "answer": unknown | null;
  };
  "sessions/open": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "sessions/records": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "sessions/snapshot": {
    "key": string | null;
  };
  "sessions/wait-for": {
    "problem": string | null;
  };
  "sessions/wait-until-stopped": {
    "stopped": boolean | null;
  };
  "sessions/write-records": {
    "ack": unknown | null;
  };
  "signals/clear": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "signals/latest": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "signals/look": {
    "answer": unknown | null;
  };
  "signals/send": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "skew-thresholds/change": {
    "status": number | null;
    "problem": string | null;
    "sign_threshold_changes": unknown | null;
  };
  "skew-thresholds/get": {
    "shown": string | null;
  };
  "slack/address": {
    "url": string | null;
  };
  "slack/connect": {
    "to": string | null;
    "said": string | null;
  };
  "slack/integration": {
    "id": string | null;
    "reader": string | null;
    "url": string | null;
    "status": string | null;
  };
  "slack/keep": {
    "id": string;
  };
  "slack/remove": {
    "removed": boolean | null;
  };
  "slack/take-visit": {
    "organizationId": string;
    "returnTo": string;
  };
  "streams/append": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "streams/ask-upload": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
    "last": string | null;
  };
  "streams/create": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "streams/look": {
    "answer": unknown | null;
  };
  "streams/send": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "streams/upload": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "streams/wait-for": {
    "waits": boolean | null;
  };
  "traces/events": {
    "spans": string | null;
  };
  "traces/get": {
    "traceId": string;
    "spanId": string;
    "isChild": boolean | null;
    "spans": string | null;
  };
  "traces/keep": {
    "dropped": number | null;
    "calls": number | null;
  };
  "traces/page": {
    "isChild": boolean | null;
    "spans": string | null;
    "next": unknown | null;
  };
  "traces/span": {
    "spans": string | null;
    "started": string | null;
  };
  "traces/store": {
    "stored": number | null;
  };
  "users/get": {
    "id": string;
    "email": string;
  };
  "users/is-admin": {
    "admin": boolean | null;
  };
  "users/make-admin": {
    "id": string;
  };
  "users/whoami": {
    "me": unknown | null;
  };
  "waitpoints/complete": {
    "known": boolean | null;
    "allowed": boolean | null;
  };
  "waitpoints/complete-with-data": {
    "id": string;
  };
  "waitpoints/create": {
    "id": string;
    "callbackKey": string;
    "isCached": boolean | null;
  };
  "waitpoints/free-key": {
    "id": string;
  };
  "waitpoints/get": {
    "token": unknown | null;
  };
  "waitpoints/list": {
    "page": unknown | null;
  };
  "waitpoints/wait-for": {
    "id": string;
  };
  "webhooks/add-waiter": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "webhooks/cancel-waiter": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "webhooks/get": {
    "endpoint": unknown | null;
  };
  "webhooks/get-delivery": {
    "delivery": string | null;
  };
  "webhooks/list": {
    "page": unknown | null;
  };
  "webhooks/list-deliveries": {
    "page": unknown | null;
  };
  "webhooks/set-secret": {
    "said": unknown | null;
  };
  "webhooks/signing": {
    "id": string;
    "scheme": string | null;
  };
  "webhooks/take": {
    "status": number | null;
    "type": string | null;
    "body": string | null;
  };
  "webhooks/to-check": {
    "isActive": boolean | null;
    "handshake": unknown | null;
    "rejectedStatus": number | null;
    "sealed": Array<unknown> | null;
    "id": string | null;
  };
  "webhooks/to-receive": {
    "endpoint": unknown | null;
    "id": string | null;
    "sealed": unknown | null;
  };
  "webhooks/to-replay": {
    "endpoint": unknown | null;
    "delivery": unknown | null;
  };
  "webhooks/turn": {
    "endpoint": unknown | null;
  };
  "worker-groups/change": {
    "answer": unknown | null;
    "status": number | null;
    "tokenId": string | null;
    "absent": unknown | null;
  };
  "worker-groups/change-tokens": {
    "answer": unknown | null;
    "status": number | null;
    "absent": unknown | null;
  };
  "worker-groups/list": {
    "groups": unknown | null;
  };
  "worker-groups/seen": {
    "name": string;
  };
  "workers/current": {
    "answer": unknown | null;
  };
  "workers/get": {
    "worker": string | null;
  };
  "workers/register": {
    "worker": unknown | null;
  };
}
export type QueryRow<Q extends keyof QueryRows> = QueryRows[Q];
