import { createHash } from "node:crypto";

// Where a code may be sent: the callbacks of Claude, two editors that open by an address of their own, and the person's own computer.
const EXACT = new Set(["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"]);
const EDITORS = new Set(["cursor:", "vscode:"]);
const OWN_COMPUTER = new Set(["localhost", "127.0.0.1", "[::1]"]);
// VS Code lists these beside its own: left out, so that it can register.
const LEFT_OUT = new Set(["https://vscode.dev/redirect", "https://insiders.vscode.dev/redirect"]);
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]|(?! )\p{Zs}/gu;

const read = (uri) => (URL.canParse(uri) ? new URL(uri) : null);
const isOwn = (url) => url.protocol === "http:" && OWN_COMPUTER.has(url.hostname);
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function isAllowed(uri) {
  const url = read(uri);
  if (!url || url.username || url.password || url.hash) return false;
  return EXACT.has(uri) || EDITORS.has(url.protocol) || isOwn(url);
}
const withoutPort = (uri) => {
  const url = read(uri);
  return isOwn(url) ? `http://${url.hostname}${url.pathname}${url.search}` : uri;
};

/** What is wrong with the shape of it, or null. */
function wrongIn({ redirect_uris: uris, client_name: name, token_endpoint_auth_method: method = "none", application_type: type = "native" }, isDocument) {
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 10 || uris.some((uri) => typeof uri !== "string" || uri.length > 2048)) return "redirect_uris is a list of 1 to 10 addresses of at most 2048 characters";
  if (name !== undefined && (typeof name !== "string" || !name.trim() || name.trim().length > 200)) return "client_name has 1 to 200 characters";
  if (isDocument) return null;
  if (method !== "none") return "token_endpoint_auth_method is none";
  return type === "native" || type === "web" ? null : "application_type is native or web";
}

export default function execute({ said, documentOf }) {
  const refused = (error, description) => ({ error, description, redirectUris: [], name: null, shownName: null, registrationHash: null, family: "" });
  if (documentOf && typeof said === "string") {
    try {
      said = JSON.parse(said);
    } catch {}
  }
  if (!said || typeof said !== "object" || Array.isArray(said)) return refused("invalid_client_metadata", "Invalid JSON body");
  const wrong = wrongIn(said, Boolean(documentOf));
  if (wrong) return refused("invalid_client_metadata", wrong);
  if (documentOf && said.client_id !== documentOf) return refused("invalid_client", "Unknown client");

  const wanted = said.redirect_uris.filter((uri) => !LEFT_OUT.has(uri));
  const bad = wanted.length ? wanted.find((uri) => !isAllowed(uri)) : said.redirect_uris[0];
  if (bad !== undefined) return refused("invalid_redirect_uri", `Redirect URI not allowed: ${bad}`);

  const redirectUris = [...new Set(wanted)].sort();
  const name = said.client_name?.trim() ?? null;
  const known = name?.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase() ?? null;
  return {
    error: null, description: "", redirectUris, name,
    shownName: name?.replace(INVISIBLE, (c) => `\\u{${c.codePointAt(0).toString(16)}}`) ?? null,
    registrationHash: documentOf ? null : hash([redirectUris, name]),
    family: documentOf ?? hash([[...new Set(redirectUris.map(withoutPort))].sort(), known]),
  };
}
