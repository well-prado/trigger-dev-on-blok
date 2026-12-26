import { WINDOW } from "../../runs/options/options.mjs";

const HIDDEN = ["$$streams", "$$streamsVersion", "$$streamsBaseUrl"];

/** The payload, output or metadata of a run as text to read. Data kept in the store is the address it downloads from. */
export function printed(data, type, environmentId) {
  if (data === null || data === undefined) return undefined;
  if (type === "application/store") return `/resources/packets/${environmentId}/${encodeURIComponent(data)}`;
  if (type === WINDOW) return windowPrinted(data);
  if (type !== "application/json" && type !== "application/super+json") return data;
  try {
    const value = JSON.parse(data);
    return JSON.stringify(type === "application/json" ? value : value?.json, (key, inside) => (HIDDEN.includes(key) ? undefined : inside), 2);
  } catch {
    return data;
  }
}

/** The items of a window, each in its own type; one that is stored is only named. */
function windowPrinted(data) {
  try {
    const items = JSON.parse(data).items.map((item) => (item.dataType === "application/store" ? `[stored item: ${item.data}]` : opened(item)));
    return JSON.stringify(items, (key, inside) => (HIDDEN.includes(key) ? undefined : inside), 2);
  } catch {
    return data;
  }
}
function opened({ data, dataType }) {
  if (dataType !== "application/json" && dataType !== "application/super+json") return data;
  const value = JSON.parse(data);
  return dataType === "application/json" ? value : value?.json;
}
