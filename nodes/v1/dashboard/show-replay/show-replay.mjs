import { WINDOW } from "../../runs/options/options.mjs";
import { printed } from "../lib/lib.mjs";

/** How the window treats the run of a buffered task: how many items it had, and whether they can be edited; undefined for any other run. */
function windowOf(payload, payloadType, buffer) {
  if (!buffer && payloadType !== WINDOW) return undefined;
  const isStored = (item) => item?.dataType === "application/store";
  const editable = payloadType === WINDOW && !JSON.parse(payload).items.some(isStored);
  return { ...(buffer ? { itemCount: buffer.itemCount } : {}), editable };
}

export default function execute({ found }) {
  const { metadata, metadataType, environmentId, payload, buffer, ...form } = found;
  const bufferWindow = windowOf(payload, form.payloadType, buffer);
  return {
    form: { ...form, payload: printed(payload, form.payloadType, environmentId) ?? "", metadata: printed(metadata, metadataType, environmentId) ?? null, ...(bufferWindow ? { bufferWindow } : {}), allowArbitraryQueues: false },
  };
}
