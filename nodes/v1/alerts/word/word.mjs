// Says an alert in words: the body of a webhook, a message to a Slack channel, or an e-mail. All as the official server says them.
import { ALERT_RAISED_BUTTON_TEXT, alertOccurrenceDetail, alertQueryDetail, alertRaisedSentence, buildAlertSlackMessage, groupFiredDetail, linkFingerprint } from "./raised.mjs";
import { deploymentMessage, errorMessage, runMessage } from "./slack.mjs";

const TITLES = { PRODUCTION: "Prod", STAGING: "Staging", DEVELOPMENT: "Dev", PREVIEW: "Preview" };
const NEWS = { new_issue: "New error", regression: "Regression", unignored: "Error resurfaced" };

const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Where the code of a deployment is, when its remote is one a browser opens. */
function links(git) {
  if (!git?.remoteUrl || !git.commitRef || !git.commitSha) return undefined;
  const remote = git.remoteUrl.trim();
  const ssh = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/.exec(remote);
  let url = URL.parse(ssh ? `https://${ssh[1]}/${ssh[2]}` : remote);
  if (url && ["ssh:", "git:", "git+ssh:"].includes(url.protocol)) url = URL.parse(`https://${url.hostname}${url.pathname}`);
  if (!url || !["http:", "https:"].includes(url.protocol)) return undefined;
  Object.assign(url, { username: "", password: "", protocol: "https:" });
  const base = url.href.replace(/\.git$/, "");
  return {
    branch: git.commitRef, commitSha: git.commitSha.slice(0, 7), commitMessage: git.commitMessage ?? "", commitUrl: `${base}/commit/${git.commitSha}`, branchUrl: `${base}/tree/${git.commitRef}`,
    pullRequestNumber: git.pullRequestNumber, pullRequestTitle: git.pullRequestTitle, pullRequestUrl: git.pullRequestNumber ? `${base}/pull/${git.pullRequestNumber}` : undefined, provider: git.provider,
  };
}

/** Two errors of the CLI hold a list as JSON where others hold a stack; it is written out. */
function readable({ name, message, stack, stderr }) {
  const list = parsed(stack);
  if (name === "TaskIndexingImportError") stack = Array.isArray(list) ? list.map((error) => `x ${error.message} in ${error.file}`).join("\n") : undefined;
  if (name === "TaskMetadataParseError") {
    const lines = new Map();
    for (const { path, message } of list?.zodIssues ?? []) {
      const task = typeof path[2] === "number" ? list.tasks?.[path[2]] : null;
      if (!task) continue;
      if (!lines.has(path[2])) lines.set(path[2], ["\n", `  ❯ ${task.exportName} in ${task.filePath}`]);
      lines.get(path[2]).push(`    x ${path.length > 3 ? `${path.slice(3).join(".")} ` : ""}${message}`);
    }
    stack = list ? [...lines.values()].flat().join("\n") : undefined;
  }
  return { name, message, stack, stderr };
}

const ranOutOfMemory = ({ type, code, message = "", stackTrace = "" }) =>
  type === "BUILT_IN_ERROR"
    ? message.includes("ffmpeg was killed with signal SIGKILL")
    : type === "INTERNAL_ERROR" && (code === "TASK_PROCESS_OOM_KILLED" || code === "TASK_PROCESS_MAYBE_OOM_KILLED"
      || (code === "TASK_PROCESS_EXITED_WITH_NON_ZERO_CODE" && message.includes("-1") && (message.includes("SIGKILL") || (message.includes("SIGABRT") && /JavaScript heap out of memory|Reached heap limit/.test(stackTrace)))));

const some = (value) => value ?? undefined;
const short = (text = "") => {
  const line = text.replace(/[\r\n]+/g, " ");
  return line.length > 30 ? `${line.slice(0, 27)}...` : line;
};

/** What a monitoring alert found, to one of its channels. */
function raisedAlert({ raised, channel, environment, organization, project }, dashboard, slack, mail) {
  const { id, name, capabilityKey, eventId, at, facts, channelId, errorTitle } = raised;
  const alertName = name ?? capabilityKey;
  const asked = capabilityKey === "custom.query" ? alertQueryDetail(facts, alertName) : undefined;
  if (channel.kind === "webhook") {
    const event = { id: eventId, type: "raised", at, facts, ...(capabilityKey === "custom.query" && { summary: asked?.split("\n")[0] }) };
    const object = { alert: { id, name, capabilityKey }, event, environment: { id: environment.id }, organization: { id: organization.id }, project: { id: project.id } };
    return { kind: "webhook", payload: { id: `alert-event:${eventId}:channel:${channelId}`, created: at, webhookVersion: "2026-09-17", type: "alert.raised", object }, subject: "", mail: {} };
  }
  const title = errorTitle?.replace(/\s+/g, " ").trim();
  const detail = asked === undefined ? groupFiredDetail(capabilityKey, facts) ?? alertOccurrenceDetail(facts, title?.length > 120 ? `${title.slice(0, 119)}…` : title) : asked;
  const fingerprint = linkFingerprint(capabilityKey, facts);
  const said = { alertName, headline: name ?? `Alert raised: ${capabilityKey}`, project: project.name, environment: environment.branchName ?? (environment.type === "DEVELOPMENT" ? "Dev: You" : TITLES[environment.type]), raisedAt: at, detail };
  const dashboardLink = `${dashboard}/${fingerprint ? `errors/${fingerprint}` : `alerts/${id}`}`;
  if (channel.kind === "slack") return slack(buildAlertSlackMessage({ ...said, dashboardLink }));
  return mail(said.headline, { title: said.headline, about: [], message: alertRaisedSentence(said), stack: detail ?? undefined, action: ALERT_RAISED_BUTTON_TEXT, url: dashboardLink });
}

export default function execute({ facts, origin }) {
  const { id, createdAt, channel, environment, organization, project, error, run, deployment } = facts;
  const dashboard = `${origin}/orgs/${organization.slug}/projects/${project.slug}/env/${environment.slug}`;
  const link = `${origin}/projects/v3/${project.ref}`;
  const stage = environment.branchName ?? TITLES[environment.type];
  const { branchName, ...stageShown } = environment;
  const git = links(deployment?.git);
  const webhook = (type, object, webhookVersion = "v1") => ({ kind: "webhook", payload: { id, created: createdAt, webhookVersion, type, object }, subject: "", mail: {} });
  const slack = (message) => ({ kind: "slack", payload: { channel: channel.address, ...message, unfurl_links: false, unfurl_media: false }, subject: "", mail: {} });
  const mail = (subject, said) => ({ kind: "email", payload: {}, subject: `[${organization.name}] ${subject}`, mail: { about: [], causes: [], rows: [], ...said } });
  if (facts.raised) return raisedAlert(facts, dashboard, slack, mail);
  const rows = git && [
    { name: "Branch", text: git.branch, url: git.branchUrl, more: "" },
    { name: "Commit", text: git.commitSha, url: git.commitUrl, more: git.commitMessage },
    ...(git.pullRequestUrl ? [{ name: "Pull Request", text: `#${git.pullRequestNumber}`, url: git.pullRequestUrl, more: git.pullRequestTitle ?? "" }] : []),
  ];

  if (run) {
    const version = run.version ?? "Unknown";
    const said = run.error ?? { type: "CUSTOM_ERROR", raw: '"Unknown error"' };
    if (channel.kind === "webhook")
      return webhook("alert.run.failed", {
        task: { id: run.task, filePath: run.filePath ?? "Unknown", exportName: run.exportName ?? "Unknown", version, sdkVersion: run.sdkVersion ?? "Unknown", cliVersion: run.cliVersion ?? "Unknown" },
        run: {
          id: run.id, number: 0, status: run.status, createdAt: run.createdAt, startedAt: some(run.startedAt), completedAt: some(run.completedAt), isTest: run.isTest,
          idempotencyKey: some(run.idempotencyKey), tags: run.tags, error: said, isOutOfMemoryError: ranOutOfMemory(said), machine: run.machine ?? "Unknown", dashboardUrl: `${dashboard}/runs/${run.id}`,
        },
        environment: { ...stageShown, branchName: some(branchName) }, organization, project,
      });
    const shown = run.shownError ?? { message: said.raw };
    if (channel.kind === "slack") return slack(runMessage({ run, shown, version, stage, project, url: `${link}/runs/${run.id}` }));
    return mail(`Run ${run.id} failed for ${run.task} [${version}.${stage}] ${short(shown.message)}`, {
      title: `Run \`${run.id}\` failed`,
      about: [["Organization", organization.name], ["Project", project.name], ["Task ID", run.task], ["Filename", run.filePath ?? "Unknown"], ["Version", version], ["Environment", stage]].map(([name, value]) => ({ name, value })),
      message: shown.message, stack: some(shown.stackTrace),
      causes: (shown.causes ?? []).map((cause) => ({ message: [cause.name, cause.message].filter(Boolean).join(": "), stack: some(cause.stackTrace) })),
      action: "Investigate this error", url: `${link}/runs/${run.id}`,
    });
  }

  if (deployment) {
    const { version, shortCode, status, endedAt, tasks } = deployment;
    const url = `${link}/deployments/${shortCode}`;
    const slackMessage = (wrong) => slack(deploymentMessage({ deployment, wrong, slug: environment.slug, git: git && { ...git, author: deployment.git.commitAuthorName ?? "" }, project, url }));
    if (status === "DEPLOYED" && channel.kind === "slack") return slackMessage();
    if (status === "DEPLOYED")
      return channel.kind === "webhook"
        ? webhook("alert.deployment.success", { deployment: { id: deployment.id, status, version, shortCode, deployedAt: endedAt }, tasks, environment: stageShown, organization, project, git })
        : mail(`Deployment ${version} [${stage}] succeeded`, {
            title: `Version ${version} successfully deployed ${tasks.length} tasks in ${stage} in your ${organization.name} organization`, action: "View Deployment", url, rows,
          });
    const wrong = readable(deployment.error ?? { name: "Error", message: `The deployment ended as ${status}` });
    if (channel.kind === "slack") return slackMessage(wrong);
    return channel.kind === "webhook"
      ? webhook("alert.deployment.failed", { deployment: { id: deployment.id, status, version, shortCode, failedAt: endedAt }, environment: stageShown, organization, project, error: wrong, git })
      : mail(`Deployment ${version} [${stage}] failed: ${wrong.name}`, {
          title: `An error occurred deploying ${version} in ${stage} in your ${organization.name} organization`, message: `${wrong.name} ${wrong.message}`, stack: some(wrong.stack), action: "Investigate this error", url, rows,
        });
  }

  const { classification, fingerprint, task, type, message, stackTrace, firstSeen, lastSeen, count } = error;
  const name = branchName ?? environment.slug;
  const url = `${dashboard}/errors/${fingerprint}`;
  if (channel.kind === "slack") return slack(errorMessage({ error, label: NEWS[classification], environment: name, project, url }));
  if (channel.kind === "webhook")
    return webhook("alert.error", {
      classification, error: { fingerprint, type, message, stackTrace: stackTrace || undefined, firstSeen, lastSeen, occurrenceCount: count, taskIdentifier: task },
      environment: { id: environment.id, name }, organization, project, dashboardUrl: url,
    }, "2025-01-01");
  return mail(`${NEWS[classification]}: ${type} in ${task} [${name}]`, {
    title: `${NEWS[classification]}: ${type} in ${task}`,
    about: [["Organization", organization.name], ["Project", project.name], ["Task", task], ["Environment", name], ["Occurrences", String(count)]].map(([name, value]) => ({ name, value })),
    message, stack: stackTrace || undefined, action: "Investigate this error", url,
  });
}
