import { WINDOW, windowOf } from "../options/options.mjs";

/** The payload asked for, or the old one as it is. A run of a window takes a list of items, and goes on being one. */
function payloadOf({ payload, payloadType }, old) {
  if (payload === undefined) return old.payloadType === "application/json" ? { payload: old.payload === null ? undefined : JSON.parse(old.payload) } : { payload: old.payload, payloadType: old.payloadType };
  if (old.payloadType === WINDOW) return { payload: windowOf(payload, payloadType), payloadType: WINDOW };
  if (payloadType === "application/super+json" && typeof payload !== "string") {
    throw Object.assign(new Error("payload must be a SuperJSON string when payloadType is application/super+json"), { code: "invalid_payload" });
  }
  return { payload, payloadType };
}

export default function execute({ old, changes }) {
  const asked = changes ?? {};
  const { payload, payloadType } = payloadOf(asked, old);
  const { payload: _, payloadType: __, version, queue, ...rest } = asked;
  const name = queue ?? old.queue;
  const options = {
    metadata: old.metadata ?? undefined,
    metadataType: asked.metadata ? undefined : old.metadataType,
    tags: old.tags,
    concurrencyKey: old.concurrencyKey ?? undefined,
    machine: old.machine ?? undefined,
    region: old.region ?? undefined,
    gates: old.limits?.gates,
    test: old.isTest,
    // The items of a window were accepted once, so its run does not expire.
    ttl: old.payloadType === WINDOW ? 0 : undefined,
    ...rest,
    payloadType,
    queue: name ? { name } : undefined,
    lockToVersion: version === "latest" ? undefined : version,
  };
  return { payload: payload ?? null, options: Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) };
}
