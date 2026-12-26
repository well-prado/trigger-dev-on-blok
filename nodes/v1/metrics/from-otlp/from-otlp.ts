// Turns what the exporter of a run measured into rows of the original's table of metrics, one for each point.
type Attributes = Record<string, unknown>;
type Point = { name: string; kind: string; value: number | null; distribution: { count: number | string; sum: number | null } | null; timeUnixNano: string; attributes: Attributes; resource: Attributes };

/** The runner's own words, which go under `trigger`. */
const OWN = ["ctx.", "worker."];
const SUBJECT = "ctx.machine.id";
const BUCKET_S = 10;

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
const plain = (value: unknown) => ["string", "number", "boolean"].includes(typeof value);

function row({ name, kind, value, distribution, timeUnixNano, attributes, resource }: Point) {
  // What the process says of itself comes before what one point does.
  const about = (key: string) => text(resource[key]) ?? text(attributes[key]);
  const attempt = resource["ctx.attempt.number"] ?? attributes["ctx.attempt.number"];
  const worker = about("worker.id");
  const trigger = {
    run_id: about("ctx.run.id"),
    task_slug: about("ctx.task.id"),
    attempt_number: Number.isInteger(attempt) ? attempt : undefined,
    machine_id: about(SUBJECT),
    machine_name: text(attributes["ctx.machine.name"]),
    // A runner that was given a token names its worker by it, and that is a secret.
    worker_id: worker?.startsWith("eyJ") ? undefined : worker,
    worker_version: about("worker.version"),
    environment_type: text(attributes["ctx.environment.type"]),
  };
  const users = Object.entries(attributes).filter(([key, given]) => plain(given) && !OWN.some((prefix) => key.startsWith(prefix)));
  const count = Number(distribution?.count ?? 0);
  return {
    environment_id: text(resource["ctx.environment.id"]),
    metric_name: name,
    metric_type: kind,
    metric_subject: trigger.machine_id ?? "unknown",
    bucket_start: Math.floor(Number(timeUnixNano) / 1e9 / BUCKET_S) * BUCKET_S,
    value: kind === "histogram" ? (count > 0 ? (distribution?.sum ?? 0) / count : 0) : (value ?? 0),
    attributes: { ...(Object.values(trigger).some((given) => given !== undefined) && { trigger }), ...Object.fromEntries(users) },
  };
}

export default async function execute({ points }: { points: Point[] }) {
  // Only the runner's own: a program it runs may export here too.
  const rows = points.filter(({ kind, resource }) => resource.$trigger === true && ["gauge", "sum", "histogram"].includes(kind)).map(row).filter((one) => one.environment_id);
  return { rows: JSON.stringify(rows).replaceAll("\\u0000", ""), count: rows.length };
}
