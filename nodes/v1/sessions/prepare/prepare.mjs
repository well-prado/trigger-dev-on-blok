import { prepare } from "../../runs/options/options.mjs";

const refuse = (code, message) => {
  throw Object.assign(new Error(message), { code });
};
// A name that reads like the scope of a channel would open more, or less, than it says.
const UNSAFE = /:channels:|:(?:out|in|channels)$|\/channels(?:\/|$)/;

export default function execute({ id, externalId, metadata, tags, triggerConfig }, ctx) {
  const name = externalId?.trim() || null;
  if (name?.startsWith("session_")) refuse("reserved_name", "externalId cannot start with 'session_' (reserved prefix for internal friendlyIds)");
  if (name && UNSAFE.test(name)) {
    refuse("unsafe_name", 'externalId cannot contain ":channels:" or a "/channels" path segment, or end in ":channels", ":out" or ":in"');
  }
  if (metadata && Object.hasOwn(metadata, "mcpBinding")) refuse("reserved_metadata", "metadata.mcpBinding is reserved for MCP agent chats and can't be set or changed");

  // Only this server says that a webhook sent a message, and through which channel.
  const { externalDeploymentId: named, ...asked } = triggerConfig;
  const externalDeploymentId = named?.trim();
  const { channelEvent, ...basePayload } = triggerConfig.basePayload;
  if (basePayload.actionSource === "webhook") delete basePayload.actionSource;
  const config = { ...asked, ...(externalDeploymentId && { externalDeploymentId }), basePayload };
  const texts = { triggerConfig: JSON.stringify(config), metadata: metadata ? JSON.stringify(metadata) : null, tags: JSON.stringify(tags ?? []) };
  // Postgres keeps no zero character.
  if (Object.values(texts).some((text) => text?.replaceAll("\\\\", "").includes("\\u0000"))) refuse("unstorable_text", "triggerConfig.basePayload or metadata is not valid JSON for storage");

  const { queue, ...rest } = config;
  const { payload, payloadType, ...options } = prepare({ options: { ...rest, metadata: undefined, queue: queue && { name: queue } } }, ctx.now ?? Date.now());
  return { externalId: name, key: name ?? id, ...texts, runOptions: JSON.stringify(options), region: options.region, limits: options.limits && JSON.stringify(options.limits) };
}
