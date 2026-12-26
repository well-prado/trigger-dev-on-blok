// The sandboxes API of BLOK Cloud on this machine's Docker, so the whole way of a
// deployed run can be tested with no cloud: `docker pause` stands for the freeze to disk. For tests only: it keeps all in memory.
// Its image registry is one that is there already, such as the official stack's: CLOUD_REGISTRY=127.0.0.1:5000, with CLOUD_REGISTRY_LOGIN=user:password.
//   CLOUD_TOKEN=x CLOUD_HOST=172.20.0.1 bun cloud.ts      CLOUD_HOST: this machine as its containers see it
import { $ } from "bun";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { CLOUD_TOKEN: token, CLOUD_HOST: host = "172.17.0.1", CLOUD_NETWORK: network = "bridge", CLOUD_REGISTRY: registry, CLOUD_REGISTRY_LOGIN: login = ":" } = process.env;
const port = Number(process.env.CLOUD_PORT ?? 3080);
type Sandbox = { id: string; name: string; state: string; metadata: Record<string, string>; labels: object; resumes?: boolean };
type Event = { cursor: number; sandbox_id: string; type: string; name: string; reason?: string; started?: boolean; labels: object; at: string };
// As a host with room for so many: the others wait, and only a frozen one gives its room away.
const room = Number(process.env.CLOUD_ROOM ?? Infinity);
const held = new Set<string>();
const waiting: (() => void)[] = [];
async function take(id: string) {
  while (held.size >= room) await new Promise<void>((go) => waiting.push(go));
  held.add(id);
}
function leave(id: string) {
  if (held.delete(id)) waiting.shift()?.();
}
const boxes = new Map<string, Sandbox>();
const events: Event[] = [];
const repositories = new Map<string, string>();
const [username, password] = login.split(":") as [string, string];
if (registry) {
  // The CLI signs out of the registry when it is done, so this keeps a login of its own.
  process.env.DOCKER_CONFIG = mkdtempSync(join(tmpdir(), "cloud-"));
  $.env({ ...process.env });
  await $`docker login ${registry} --username ${username} --password-stdin < ${Buffer.from(password)}`.quiet();
}
let wake = Promise.withResolvers<void>();

function tell(box: Sandbox, type: string, more: Partial<Event> = {}) {
  events.push({ cursor: events.length + 1, sandbox_id: box.id, name: box.name, type, labels: box.labels, at: new Date().toISOString(), ...more });
  console.log(new Date().toISOString(), box.name, type, more.reason ?? "");
  wake.resolve();
  wake = Promise.withResolvers();
}

async function start(box: Sandbox, asked: any) {
  await take(box.id);
  if (box.state === "removed") return leave(box.id);
  box.state = "starting";
  tell(box, "starting");
  // As at the cloud, each sandbox has an address of its own for it: the runner asks for /env of the host, whatever the path.
  const own = Bun.serve({ port: 0, hostname: "0.0.0.0", fetch: () => Response.json(box.metadata) });
  const fill = (value: string) => value.replaceAll("{{sandbox.id}}", box.id).replaceAll("{{sandbox.name}}", box.name).replaceAll("{{sandbox.metadata_url}}", `http://${host}:${own.port}`);
  const env = Object.entries<string>(asked.env).flatMap(([name, value]) => ["--env", `${name}=${fill(String(value))}`]);
  const made = await $`docker run -d --name ${box.id} --label run=${asked.labels?.run ?? ""} --network ${network} --cpus ${asked.cpu} --memory ${asked.memory_mb}m ${env} ${asked.image} ${asked.command ?? []}`.nothrow().quiet();
  if (made.exitCode) {
    leave(box.id);
    await own.stop(true);
    box.state = "failed";
    return tell(box, "failed", { reason: /pull|manifest|not found/i.test(String(made.stderr)) ? "image_not_found" : "start_failed", started: false });
  }
  box.state = "running";
  tell(box, "running");
  const code = Number(await $`docker wait ${box.id}`.nothrow().quiet().text());
  await own.stop(true);
  leave(box.id);
  if (box.state === "removed") return;
  box.state = "exited";
  tell(box, "exited", { reason: `code ${code}`, started: true });
}

async function freeze(box: Sandbox) {
  box.state = "freezing";
  await $`docker pause ${box.id}`.nothrow().quiet();
  box.state = "frozen";
  leave(box.id);
  tell(box, "frozen");
  if (box.resumes) await resume(box);
}

async function resume(box: Sandbox) {
  box.resumes = false;
  box.state = "resuming";
  await take(box.id);
  await $`docker unpause ${box.id}`.nothrow().quiet();
  box.state = "running";
  tell(box, "resumed");
}

const refuse = (status: number, code: string) => Response.json({ error: { code, message: code } }, { status });
const shown = ({ id, name, state, labels }: Sandbox) => ({ id, name, state, labels });

Bun.serve({
  port, hostname: "0.0.0.0", idleTimeout: 60,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    const [, , , id = "", action] = pathname.split("/");
    if (request.headers.get("authorization") !== `Bearer ${token}`) return refuse(401, "unauthorized");
    if (pathname.startsWith("/v1/image-repositories") && registry) {
      if (action === "credentials") return Response.json({ host: registry, repository: repositories.get(id), username, password, access: "push", expires_at: new Date(Date.now() + 3_600_000) });
      const { name } = await request.json();
      const made = { id: `img_${name}`, name, host: registry, repository: `tasks/test/${name}` };
      const created = !repositories.has(made.id);
      repositories.set(made.id, made.repository);
      return Response.json({ ...made, created });
    }
    if (id === "events") {
      const after = Number(searchParams.get("after") ?? 0);
      if (events.length <= after) await Promise.race([wake.promise, Bun.sleep(1000 * Number(searchParams.get("wait_secs") ?? 0))]);
      const next = events.slice(after, after + 100);
      return Response.json({ events: next, cursor: next.at(-1)?.cursor ?? after });
    }
    if (!id && request.method === "POST") {
      const asked = await request.json();
      const known = [...boxes.values()].find(({ name }) => name === asked.name);
      if (known) return Response.json({ ...shown(known), created: false });
      const box: Sandbox = { id: `sbx_${crypto.randomUUID().replaceAll("-", "")}`, name: asked.name, state: "queued", metadata: asked.metadata ?? {}, labels: asked.labels ?? {} };
      boxes.set(box.id, box);
      void start(box, asked);
      return Response.json({ ...shown(box), created: true });
    }
    const box = boxes.get(id);
    if (!box) return refuse(404, "not_found");
    if (request.method === "DELETE") {
      if (!["exited", "failed", "removed"].includes(box.state)) {
        box.state = "removed";
        void $`docker rm -f ${box.id}`.nothrow().quiet().then(() => tell(box, "removed", { started: true }));
      }
      return Response.json(shown(box), { status: 202 });
    }
    if (action === "freeze" && box.state === "running") void freeze(box);
    else if (action === "resume" && ["freezing", "frozen"].includes(box.state)) {
      box.metadata = (await request.json()).metadata ?? box.metadata;
      if (box.state === "frozen") void resume(box);
      else box.resumes = true;
    } else if (action) return refuse(409, `it is ${box.state}`);
    return Response.json(shown(box), { status: action ? 202 : 200 });
  },
});
console.log(`cloud on ${port}`);
