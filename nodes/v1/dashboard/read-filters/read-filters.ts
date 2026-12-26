type Answer = { error: string | null; period: string | null; from: string | null; to: string | null; rootOnly: boolean | null } & Record<string, string | boolean | string[] | null>;

const STATUSES = new Set(["PENDING_VERSION", "DELAYED", "PENDING", "DEQUEUED", "EXECUTING", "WAITING_TO_RESUME", "COMPLETED_SUCCESSFULLY", "COMPLETED_WITH_ERRORS", "TIMED_OUT", "CRASHED", "SYSTEM_FAILURE", "CANCELED", "EXPIRED"]);
const MACHINES = new Set(["micro", "small-1x", "small-2x", "medium-1x", "medium-2x", "large-1x", "large-2x"]);
/** The values the page takes, of the filters that take only some. The page has no status of its own for a run that is tried again. */
const KNOWN: Record<string, Set<string>> = { statuses: STATUSES, machines: MACHINES };

const unclear = (message: string) => Object.assign(new Error(message), { code: "unclear" });

function moment(said: string) {
  const at = Date.parse(said);
  if (Number.isNaN(at)) throw unclear("AI response contained an invalid date");
  return at;
}

export default function execute({ answer: { error, period, from, to, ...asked } }: { answer: Answer }) {
  if (error) throw unclear(error);
  const filters: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(asked)) {
    const kept = Array.isArray(value) ? value.filter((one) => KNOWN[name]?.has(one) ?? one !== "") : value;
    if (Array.isArray(value) && value.length > 0 && Array.isArray(kept) && kept.length === 0) throw unclear("AI response validation failed");
    if (kept !== null && kept !== "" && !(Array.isArray(kept) && kept.length === 0)) filters[name] = kept;
  }
  if (from) filters.from = moment(from);
  if (to) filters.to = moment(to);
  // The page takes one or the other, and the dates say more.
  if (period && !from && !to && /^\d+[smhdwy]$/.test(period)) filters.period = period;
  return { filters };
}
