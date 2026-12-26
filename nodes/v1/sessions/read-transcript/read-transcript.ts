// Reads a page of the file the SDK keeps a chat in: a line of its own state, a line per message, and an index of them at the
// end. Only the end and the messages asked for are read, so the state, which is for the agent alone, never leaves the store.
import { type Ctx, store } from "../../files/lib/store";

type Input = { key: string; limit?: number | null; before?: string | null };
type Entry = { id: string; message: { id?: unknown } };
type Index = { ids: string[]; offsets: number[]; lastOutEventId?: string; lastInEventId?: string };

const TRAILER = 22;
const TAIL = 64 * 1024;
const EMPTY = { transcript: { messages: [], state: null }, start: 0, total: 0 };

function read(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
const cursors = ({ lastOutEventId, lastInEventId }: Partial<Index>) => ({ lastOutEventId, lastInEventId });
const whole = (entry: Entry) => Boolean(entry?.id && entry.message && typeof entry.message === "object" && entry.message.id === entry.id);

/** Which of `ids` make the page before one, and where the page before it ends. */
function page(ids: string[], limit?: number | null, before?: string | null) {
  const end = before == null ? ids.length : ids.indexOf(before);
  const start = limit ? Math.max(0, end - limit) : 0;
  return end < 0 ? { start: 0, end: 0, nextCursor: undefined } : { start, end, nextCursor: start > 0 ? ids[start] : undefined };
}

export default async function execute({ key, limit, before }: Input, ctx: Ctx) {
  const files = store(ctx);
  try {
    const size = await files.size(key);
    // A chat that kept nothing yet is an empty one.
    if (size === null) return EMPTY;
    const bytes = (from: number, to: number) => files.bytes(key, from, to);
    const from = Math.max(0, size - TAIL);
    let tail = await bytes(from, size);
    const length = Number(/^#tt2:(\d{16})\n$/.exec(tail.subarray(-TRAILER).toString())?.[1] ?? Number.NaN);
    if (Number.isNaN(length)) {
      // The older form: the whole chat in one object.
      const old = read((from ? await bytes(0, size) : tail).toString());
      if (!Array.isArray(old?.messages)) return EMPTY;
      const entries = old.messages.map((message: any) => (old.version === 2 ? message : { id: message?.id, message })).filter(whole) as Entry[];
      const { start, end, nextCursor } = page(entries.map((entry) => entry.id), limit, before);
      return { transcript: { messages: entries.slice(start, end).map((entry) => entry.message), state: null, cursors: cursors(old), nextCursor }, start, total: entries.length };
    }
    const indexAt = size - TRAILER - 1 - length;
    if (indexAt < from) tail = await bytes(indexAt, size);
    const index = read(tail.subarray(-TRAILER - 1 - length, -TRAILER - 1).toString()) as Index | null;
    if (!index?.ids || index.offsets?.length !== index.ids.length + 1) throw new Error("its index is broken");
    const { start, end, nextCursor } = page(index.ids, limit, before);
    const lines = end > start ? (await bytes(index.offsets[start]!, index.offsets[end]! - 1)).toString().split("\n") : [];
    return { transcript: { messages: lines.map(read).filter(whole).map((entry: Entry) => entry.message), state: null, cursors: cursors(index), nextCursor }, start, total: index.ids.length };
  } catch (error) {
    throw Object.assign(new Error("Failed to read transcript", { cause: error }), { code: "upstream_unavailable" });
  }
}
