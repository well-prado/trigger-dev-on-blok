const OWN_COMPUTER = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ONLY_IF_ASKED = new Set(["read:envvars"]);

/** The same address, or one of the person's own computer that differs in its port. */
function isSame(registered, asked) {
  if (asked.includes("#")) return false;
  if (registered === asked) return true;
  const [a, b] = [registered, asked].map((uri) => (URL.canParse(uri) ? new URL(uri) : null));
  return Boolean(a && b) && [a, b].every((url) => url.protocol === "http:" && OWN_COMPUTER.has(url.hostname) && !url.username && !url.password)
    && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

export default function execute({ asked, registered, resource, scopes }) {
  const refused = (error, description) => ({ error, description, scopes: [] });
  if (!asked.client_id || !asked.redirect_uri) return refused("invalid_request", "client_id and redirect_uri are required");
  if (!registered) return refused("invalid_client", "Unknown client");
  if (!registered.some((uri) => isSame(uri, asked.redirect_uri))) return refused("invalid_request", "redirect_uri is not registered for this client");
  if (asked.response_type !== "code") return refused("unsupported_response_type", "response_type must be code");
  if (!/^[\w-]{43,128}$/.test(asked.code_challenge ?? "") || asked.code_challenge_method !== "S256") return refused("invalid_request", "A S256 code_challenge is required");
  const wanted = asked.scope?.trim() ? [...new Set(asked.scope.trim().split(/\s+/))] : scopes.filter((scope) => scope.startsWith("read:") && !ONLY_IF_ASKED.has(scope));
  if (!wanted.every((scope) => scopes.includes(scope))) return refused("invalid_scope", "Requested scope is not supported");
  if (asked.resource !== resource) return refused("invalid_target", `resource must be ${resource}`);
  return { error: null, description: null, scopes: wanted };
}
