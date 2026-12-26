// The channels an alert may go to. A big workspace takes many pages, and Slack may stop giving them half way: those that came are told.

const REFUSED = { token_revoked: "TOKEN_REVOKED", token_expired: "TOKEN_EXPIRED" };

export default async function execute({ url }, { connections: { slack } }) {
  const found = [];
  let cursor = "";
  try {
    do {
      const query = new URLSearchParams({ types: "public_channel,private_channel", exclude_archived: "true", limit: "999", ...(cursor && { cursor }) });
      const response = await fetch(`${url}/api/conversations.list?${query}`, { headers: { authorization: slack.authorization }, signal: AbortSignal.timeout(10_000) });
      const { ok, error, channels = [], response_metadata } = await response.json();
      if (response.status === 429 || error === "ratelimited") break;
      if (!ok) return { status: REFUSED[error] ?? "FAILED_FETCHING_CHANNELS", channels: [] };
      found.push(...channels);
      cursor = response_metadata?.next_cursor;
    } while (cursor);
  } catch {
    return { status: "FAILED_FETCHING_CHANNELS", channels: [] };
  }
  const channels = found
    .filter((channel) => !channel.is_archived && channel.is_channel && channel.num_members)
    .map(({ id, name, is_private = false }) => ({ id, name, is_private }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { status: "READY", channels };
}
