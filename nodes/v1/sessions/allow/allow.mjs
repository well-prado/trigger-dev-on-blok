import { may, need } from "../../tokens/lib/lib.mjs";

// A name that reads like the scope of a channel opens nothing by its channels.
const UNSAFE = /:channels:|:(?:out|in|channels)$|\/channels(?:\/|$)/;

const refuse = (code, message) => {
  throw Object.assign(new Error(message), { code });
};

/** The names, as scopes say them, that any one of opens a session, or one of its channels. */
function names(keys, io, channel) {
  if (!io) return keys.map((key) => `sessions:${key}`);
  const safe = keys.filter((key) => !UNSAFE.test(key));
  return safe.flatMap((key) => {
    const place = channel ? `sessions:${key}:channels:${channel}` : `sessions:${key}`;
    return [`sessions:${key}`, place, `${place}:${io}`];
  });
}

export default async function execute(input, ctx) {
  const { scopes = [], action, environmentId, task, must, role } = input;
  let { session, io, channel } = input;
  if (input.stream != null) {
    const [, way, side, key] = /^session:(in|out):([A-Za-z0-9._-]*):(.+)$/s.exec(input.stream) ?? [];
    // What only a secret key may be given the name of.
    if (role === "public" && !(way === "in" && side)) refuse("forbidden", "Unauthorized");
    if (!key) return { allowed: true };
    [session, io, channel] = [key, way, side];
  }
  if ((io != null && io !== "in" && io !== "out") || (channel && !/^[A-Za-z0-9._-]{1,128}$/.test(channel))) refuse("invalid_params", "Params Error");
  if (scopes.includes("admin")) return { allowed: true };
  if (action === "admin") {
    need(scopes, action, [`sessions:${session}`]);
    return { allowed: true };
  }
  if (task) need(scopes, "trigger", [`tasks:${task}`]);
  const { rows } = await ctx.sql("SELECT id, external_id, task FROM sessions WHERE environment_id = $1 AND (id = $2 OR external_id = $2)", [environmentId, session ?? null]);
  const row = rows[0];
  if (task) {
    // Whoever makes a session holds it from then on, and one that is there may belong to another task.
    const mine = ["sessions", ...(session ? [`sessions:${session}`] : []), ...(row ? [`sessions:${row.id}`] : [])];
    need(scopes, action, mine, [], true);
    if (row && !may(scopes, "trigger", `tasks:${row.task}`)) refuse("forbidden", "Unauthorized");
    return { allowed: true };
  }
  if (!row && (must || session.startsWith("session_"))) return { allowed: true };
  need(scopes, action, [...names(row ? [row.id, ...(row.external_id ? [row.external_id] : [])] : [session], io, channel || null), ...(row || io ? [] : ["sessions"])]);
  return { allowed: true };
}
