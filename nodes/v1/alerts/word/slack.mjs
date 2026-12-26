// The three alerts as messages of Slack's chat.postMessage.

const plain = (text) => ({ type: "plain_text", text });
const marked = (text) => ({ type: "mrkdwn", text });
const section = (text) => ({ type: "section", text });
const button = (text, url, style) => ({ type: "actions", elements: [{ type: "button", text: plain(text), url, ...style }] });
const quote = (...lines) => ({ type: "context", elements: [marked(lines.map((line) => `> ${line}`).join("\n"))] });
const cut = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);
const escaped = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const CUT = "\n\ntruncated - check dashboard for complete error message";
/** A block of code, within the 3,000 characters a section holds. */
const code = (text) => section(marked(`\`\`\`${text.length > 2990 ? text.slice(0, 2990 - CUT.length) + CUT : text}\`\`\``));

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true, timeZone: "UTC" });
/** A time that Slack shows in the reader's own zone. */
function time(iso) {
  const date = new Date(iso);
  return `<!date^${Math.floor(date.getTime() / 1000)}^{date_short_pretty} {time_secs}|${DATE.format(date)} UTC>`;
}

export function runMessage({ run, shown, version, stage, project, url }) {
  // Slack cuts the end off, so what caused the error goes above its frames.
  const [first, ...frames] = (shown.stackTrace ?? shown.message).split("\n");
  const causes = (shown.causes ?? []).map(({ name, message }) => [name, message].filter(Boolean).join(": ")).filter(Boolean).map((cause) => `Caused by: ${cause}`);
  return {
    text: `Run ${run.id} failed for ${run.task} [${version}.${stage}]`,
    blocks: [
      section(marked(`:rotating_light: Error in *${run.task}*`)),
      code([first, ...causes, ...frames].join("\n")),
      quote(`*${run.task}* | ${version}.${stage}`, `${run.id} | ${project.name}`, time(run.completedAt)),
      button("Investigate", url),
    ],
  };
}

/** `wrong` is what a deployment that failed says; one that went well has none. */
export function deploymentMessage({ deployment: { version, shortCode, endedAt }, wrong, slug, git, project, url }) {
  const place = `${version}.${slug}`;
  const told = wrong ? `:rotating_light: Deployment failed *${place}*` : `:rocket: Deployed *${place}* successfully`;
  return {
    text: wrong ? told : `Deployment ${version} [${slug}] succeeded`,
    blocks: [
      section(marked(told)),
      ...(wrong ? [code(wrong.stack ?? wrong.message)] : []),
      quote(
        ...(git ? [`By *${git.author}* on <${git.branchUrl}|\`${git.branch}\`>`] : []),
        `${shortCode} | ${place} | ${project.name} `,
        ...(git?.provider === "github" ? [`via GitHub | <${git.commitUrl}|${git.commitSha}> `] : []),
        time(endedAt),
      ),
      button("View Deployment", url),
    ],
  };
}

export function errorMessage({ error: { task, type, message, stackTrace, lastSeen, count }, label, environment, project, url }) {
  const kind = type || "Error";
  const field = (name, value) => plain(cut(`${name}:\n${value}`, 2000));
  return {
    text: cut(escaped(`${label}: ${kind} in ${task} [${environment}]`), 4000),
    // The text of an error is shown as it is, never as Slack's own markup.
    mrkdwn: false, parse: "none",
    blocks: [section(plain(cut(`${label} in ${task} [${environment}]`, 3000)))],
    attachments: [{
      color: "danger",
      blocks: [
        section(plain(cut(stackTrace || message || kind, 3000))),
        { type: "section", fields: [field("Task", task), field("Environment", environment), field("Project", project.name), field("Occurrences", count), marked(`*Last seen:*\n${time(lastSeen)}`)] },
        button("Investigate", url, { style: "primary" }),
      ],
    }],
  };
}
