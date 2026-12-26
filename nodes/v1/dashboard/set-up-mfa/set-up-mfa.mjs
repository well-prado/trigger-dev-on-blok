// The second factor of a person, as the security page turns it on and off. A wrong code is an answer, not an error:
// the page shows it in its window.
import { confirmedTotp, newTotpSecret, nowSeconds, replaceRecoveryCodes, sealTotpSecret, spendSecondFactor, spendTotp, sha256, totpUri, userById } from "../../auth/lib/lib.mjs";

const WRONG = "Invalid code provided. Please try again.";

async function start(ctx, userId, code, now) {
  const factor = await confirmedTotp(ctx, userId);
  if (factor && !(await spendSecondFactor(ctx, factor, code, now))) return { problem: WRONG };
  const { email } = await userById(ctx, userId);
  const secret = newTotpSecret();
  await ctx.sql([
    { sql: "DELETE FROM blok_auth_recovery_codes WHERE user_id = $1", params: [userId] },
    { sql: "DELETE FROM blok_auth_totp WHERE user_id = $1", params: [userId] },
    { sql: "INSERT INTO blok_auth_totp (user_id, secret, created_at) VALUES ($1, $2, $3)", params: [userId, sealTotpSecret(ctx, userId, secret), now] },
  ]);
  return { shown: { action: "enable-mfa", secret, otpAuthUrl: totpUri(secret, email, "Trigger on BLOK") } };
}

async function confirm(ctx, userId, code, now) {
  const { rows } = await ctx.sql("SELECT user_id, secret FROM blok_auth_totp WHERE user_id = $1 AND confirmed_at IS NULL", [userId]);
  if (!rows[0]) return { problem: "User has not enabled MFA" };
  if (!(await spendTotp(ctx, rows[0], code, now))) return { shown: { action: "validate-totp", success: false, error: WRONG } };
  return { shown: { action: "validate-totp", success: true, recoveryCodes: await replaceRecoveryCodes(ctx, userId, now) }, changed: true };
}

async function stop(ctx, userId, code, now) {
  const { rows } = await ctx.sql("SELECT asks_for_mfa($1) IS NOT NULL AS asked", [userId]);
  if (rows[0].asked) return { shown: { action: "disable-mfa", success: false, error: "Your organization requires multi-factor authentication, so it can't be turned off." } };
  const factor = await confirmedTotp(ctx, userId);
  if (factor && !(await spendSecondFactor(ctx, factor, code, now))) return { shown: { action: "disable-mfa", success: false, error: WRONG } };
  await ctx.sql(["blok_auth_recovery_codes", "blok_auth_totp"].map((table) => ({ sql: `DELETE FROM ${table} WHERE user_id = $1`, params: [userId] })));
  return { shown: { action: "disable-mfa", success: true, toast: { message: "Successfully disabled MFA", type: "success" } }, changed: true };
}

/** Who is signed in gives a code again, and the sign-in they do it from remembers when. */
async function check(ctx, userId, code, now, session) {
  const factor = await confirmedTotp(ctx, userId);
  if (!factor || !(await spendTotp(ctx, factor, code, now))) return { shown: { action: "check-code", success: false, error: "Invalid authentication code" } };
  await noteCode(ctx, userId, session);
  return { shown: { action: "check-code", success: true } };
}
const noteCode = (ctx, userId, session) => ctx.sql("UPDATE dashboard_sessions SET code_given_at = now() WHERE user_id = $1 AND token_hash = $2", [userId, sha256(session ?? "")]);

const saved = { shown: { toast: { message: "Successfully enabled MFA", type: "success" }, redirectTo: "/account/security" } };

export default async function execute({ userId, action, code, session }, ctx) {
  const now = nowSeconds(ctx);
  const done = action === "enable-mfa" ? await start(ctx, userId, code ?? "", now)
    : action === "validate-totp" ? await confirm(ctx, userId, code ?? "", now)
    : action === "disable-mfa" ? await stop(ctx, userId, code ?? "", now)
    : action === "check-code" ? await check(ctx, userId, code ?? "", now, session)
    : action === "saved-recovery-codes" ? saved
    : { shown: { action: "cancel-totp", success: true } };
  if (done.problem) return { shown: { toast: { message: done.problem, type: "error" }, redirectTo: "/account/security" }, changed: false };
  return { shown: done.shown, changed: done.changed ?? false };
}
