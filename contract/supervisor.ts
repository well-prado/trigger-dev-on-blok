// A supervisor that speaks the platform's protocol by hand: it takes the runs of deployed code, and a test says what
// becomes of each. The official supervisor must be stopped, or it takes them first.
import { TARGET, account } from "./target.ts";
import { until, type Answer } from "./worker.ts";

const a = account();
const { token, secret } = await TARGET.supervisor();

export type Message = { run: any; snapshot: any; image: string; deployment: any; backgroundWorker: any; environment: any; checkpoint?: any; completedWaitpoints: any[] };

/** The headers of a supervisor. */
export const headers = (as: string = token) => ({ authorization: `Bearer ${as}`, "x-trigger-worker-instance-name": "contract", "x-trigger-worker-managed-secret": secret });

export async function platform(method: string, path: string, body?: unknown, as: string = token, more: Record<string, string> = {}): Promise<Answer & { headers: Headers }> {
  const res = await fetch(new URL(`/engine/v1/worker-actions${path}`, a.url), {
    method,
    headers: { ...headers(as), "content-type": "application/json", "x-trigger-worker-runner-id": "runner-contract", ...more },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

export async function ok(answer: Promise<Answer>) {
  const { status, body } = await answer;
  if (status >= 300) throw new Error(`answered ${status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

// Tests share the supervisor, so each finds here the runs another one took.
const taken: Message[] = [];
let asking: Promise<number> | undefined;
/** Asks for what is ready and keeps it; how many came. The tests share one call, since a server holds a call that finds nothing for 10 s. */
const ask = () => (asking ??= ok(platform("POST", "/dequeue", {})).then((messages: Message[]) => taken.push(...messages) && messages.length).finally(() => (asking = undefined)));
export const supervisor = {
  /** Asks until nothing is left, and keeps what it got. */
  async takeAll() {
    while ((await ask()) > 0);
  },
  took: (id: string) => taken.some(({ run }) => run.friendlyId === id),
  async take(id: string, withinMs = 45_000): Promise<Message> {
    const find = () => {
      const at = taken.findIndex(({ run }) => run.friendlyId === id);
      return at < 0 ? null : taken.splice(at, 1)[0]!;
    };
    return (await until(async () => find() ?? (await ask(), find()), (message) => message !== null, withinMs))!;
  },
  on: (id: string, snapshot: string, action: string, body?: unknown, method = "POST") => platform(method, `/runs/${id}/snapshots/${snapshot}/${action}`, body),
  start: (id: string, snapshot: string) => supervisor.on(id, snapshot, "attempts/start", { supportsRunTokenRefresh: true, supportsTelemetryTokenRefresh: true, supportsUsageJwtRefresh: true, supportsRootKeyFreeExecution: true, workerLane: "container" }),
  /** Takes and starts a run; gives the snapshot its end must name. */
  async begin(id: string) {
    const message = await supervisor.take(id);
    const started = await ok(supervisor.start(id, message.snapshot.friendlyId));
    return { message, snapshot: started.snapshot.friendlyId as string, started };
  },
  end: (id: string, snapshot: string, completion: object) => supervisor.on(id, snapshot, "attempts/complete", { completion: { id, usage: { durationMs: 5 }, ...completion } }),
  done: (id: string, snapshot: string, output: unknown = null) => supervisor.end(id, snapshot, { ok: true, output: JSON.stringify(output), outputType: "application/json" }),
  latest: async (id: string) => (await ok(platform("GET", `/runs/${id}/snapshots/latest`))).execution as any,
  since: (id: string, snapshot: string) => platform("GET", `/runs/${id}/snapshots/since/${snapshot}`),
};
