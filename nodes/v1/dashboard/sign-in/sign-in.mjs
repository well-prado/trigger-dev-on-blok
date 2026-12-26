// The dashboard keeps a person signed in for as long as they chose (a year at first), in one cookie, so its
// token lasts that long and has a row to end it by: auth/issue-session@1 gives the 15 minutes of an API client.
import { randomUUID } from "node:crypto";
import { NO_PASSWORD, accessToken, confirmedTotp, createUser, nowSeconds, openPending, scopeOf, sha256, spendPending, spendSecondFactor, tryPending, userByEmail, userById } from "../../auth/lib/lib.mjs";

const YEAR = 31556952;
const page = (path) => (typeof path === "string" && /^\/(?![/\\])[^\s\\]*$/.test(path) ? path : "/");

async function open(ctx, user, goesTo, gaveCode = false) {
  const now = nowSeconds(ctx);
  const { rows } = await ctx.sql("SELECT session_seconds FROM dashboard_people WHERE user_id = $1", [user.id]);
  const seconds = Number(rows[0]?.session_seconds ?? YEAR);
  const id = randomUUID();
  const token = accessToken(ctx, user, now, { seconds, id });
  await ctx.sql([
    { sql: "DELETE FROM dashboard_sessions WHERE user_id = $1 AND expires_at < now()", params: [user.id] },
    { sql: "INSERT INTO dashboard_sessions (id, user_id, token_hash, expires_at, code_given_at) VALUES ($1, $2, $3, to_timestamp($4), CASE WHEN $5 THEN now() END)", params: [id, user.id, sha256(token), now + seconds, gaveCode] },
  ]);
  return { goesTo, userId: user.id, session: token, pending: null, error: "none" };
}

/** `error` is a word a cookie can carry: queries/dashboard/login-look.sql says it in full. */
const refused = (goesTo, error) => ({ goesTo, userId: null, session: null, pending: null, error });

/** The second factor of a sign-in that waits for it. */
async function finish(input, ctx) {
  const now = nowSeconds(ctx);
  let user;
  try {
    user = await userById(ctx, await tryPending(ctx, input.pending, now));
  } catch (error) {
    if (error.code !== "invalid_pending") throw error;
  }
  const factor = user && (await confirmedTotp(ctx, user.id));
  if (!factor) return refused("/login", "expired");
  if (!(await spendSecondFactor(ctx, factor, input.code ?? "", now))) return refused("/login/mfa", "code");
  await spendPending(ctx, input.pending, now);
  return open(ctx, user, page(input.next), true);
}

export default async function execute(input, ctx) {
  if (input.pending) return finish(input, ctx);
  if (input.renew) return open(ctx, await userById(ctx, input.renew), page(input.next));
  if (!input.email) return refused("/login", "link");
  if (input.allowed === false) return refused("/login", "refused");
  const scope = scopeOf(input);
  let user = await userByEmail(ctx, input.email, scope);
  if (!user) {
    user = (await createUser(ctx, input.email, NO_PASSWORD, "sql", scope)).user;
    if (input.admin) await ctx.sql("INSERT INTO admins (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [user.id]);
  }
  if (!(await confirmedTotp(ctx, user.id))) return open(ctx, user, page(input.next));
  return { goesTo: "/login/mfa", userId: user.id, session: null, pending: await openPending(ctx, user.id, nowSeconds(ctx)), error: "none" };
}
