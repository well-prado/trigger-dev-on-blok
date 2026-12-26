// WHITELISTED_EMAILS and ADMIN_EMAILS as the original reads them (apps/webapp/app/utils/emailPattern.ts): a
// regular expression for the whole address, where an alternative that is only `@domain` means anybody there.
const failed = (message) => Object.assign(new Error(message), { code: "invalid_pattern" });

/** Splits at each `|` outside groups and classes. */
function alternatives(pattern) {
  const found = [""];
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "|" && depth === 0 && !inClass) {
      found.push("");
      continue;
    }
    if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "(" && !inClass) depth++;
    else if (char === ")" && !inClass && depth > 0) depth--;
    found[found.length - 1] += char === "\\" ? char + (pattern[++i] ?? "") : char;
  }
  return found;
}

function matches(pattern, email) {
  const whole = alternatives(pattern).map((one) => (/^@[A-Za-z0-9.-]+$/.test(one) ? `[^@]+${one.replaceAll(".", "\\.")}` : one));
  try {
    return new RegExp(`^(?:${whole.join("|")})$`).test(email);
  } catch {
    throw failed("WHITELISTED_EMAILS and ADMIN_EMAILS must be valid regular expressions.");
  }
}

export default async function execute({ email, allowed, admins }) {
  const address = (email ?? "").trim().toLowerCase();
  return { allowed: !allowed || matches(allowed, address), admin: Boolean(admins) && matches(admins, address) };
}
