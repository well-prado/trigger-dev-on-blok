const MIN = 1_000;
const MAX = 10_000;
const MAX_START = 2n ** 63n - 1n;

function placeOf(cursor) {
  try {
    const { t, s } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof t === "string" && /^\d+$/.test(t) && BigInt(t) <= MAX_START && typeof s === "string" && s && !s.includes("\0")) return { startedNs: t, spanId: s };
  } catch {
    // Not a cursor.
  }
}

const START = { startedNs: null, spanId: null };

export default function execute({ query }) {
  const size = query["page[size]"];
  const after = query["page[after]"];
  const isPaged = size !== undefined || after !== undefined;
  const wrong = (why) => ({ isPaged, size: MIN, ...START, wrong: why });
  if (size !== undefined && !/^0*[1-9]\d*$/.test(size)) return wrong("page[size] must be a positive integer");
  const place = after === undefined ? START : placeOf(after);
  if (!place) return wrong("page[after] is not a valid cursor; pass back pagination.next unchanged");
  return { isPaged, size: Math.min(Math.max(Number(size ?? MAX), MIN), MAX), ...place, wrong: null };
}
