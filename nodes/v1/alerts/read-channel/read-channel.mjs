import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { randomBytes } from "node:crypto";

const closed = new BlockList();
for (const [network, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]]) closed.addSubnet(network, prefix, "ipv4");
// The rest of IPv6 that is not for everyone, and what carries an IPv4 address in it (NAT64 included: nobody writes one by hand).
// An IPv4 address mapped into IPv6 is looked up among the ones above.
for (const [network, prefix] of [["::", 96], ["::ffff:0:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["2001::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]])
  closed.addSubnet(network, prefix, "ipv6");

const isPublic = (address) => !closed.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

/** Why a webhook must not go to this URL, or null. It is looked at again when it is sent, at the address it then goes to. */
async function wrongUrl(text) {
  const url = URL.parse(text);
  if (!url) return "Webhook URL is not a valid URL";
  if (url.protocol !== "http:" && url.protocol !== "https:") return `Webhook URL must use http or https (got ${url.protocol})`;
  const host = url.hostname;
  if (/(^|\.)(localhost|internal|local)$/i.test(host)) return `Webhook URL host is not allowed: ${host}`;
  const literal = host.replace(/^\[|\]$/g, "");
  if (isIP(literal)) return isPublic(literal) ? null : `Webhook URL points at a private/loopback/link-local address: ${host}`;
  // A name that cannot be found now may be found later.
  const found = await lookup(host, { all: true }).catch(() => []);
  const wrong = found.find(({ address }) => !isPublic(address));
  return wrong ? `Webhook URL resolves to a private/loopback/link-local ${wrong.family === 6 ? "IPv6 address" : "address"}: ${wrong.address}` : null;
}

const MISSING = { email: "Email is required", webhook: "webhook url is required", slack: "Slack channel is required" };

export default async function execute({ channel, channelData: { email, url, secret, channelId } }) {
  const address = { email, webhook: url, slack: channelId }[channel];
  if (!address) throw Object.assign(new Error(MISSING[channel]), { code: "address_required" });
  if (channel !== "webhook") return { address, secret: "", ownSecret: false, wrong: null };
  return { address, secret: secret ?? randomBytes(16).toString("base64url").slice(0, 21), ownSecret: secret !== undefined && secret !== null, wrong: await wrongUrl(url) };
}
