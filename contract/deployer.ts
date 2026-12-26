// Deploys by hand, as `trigger deploy` and the image it builds do: no image is made, so a test decides what each step says.
import { account, TARGET } from "./target.ts";
import { newProject, call, must, until, type Answer, type Task } from "./worker.ts";

export async function deployer(project?: { projectRef: string; pat: string }) {
  const { projectRef, pat } = project ?? (await newProject("Deployer"));
  const { apiKey: key } = await must(call("POST", `/api/v1/projects/${projectRef}/prod/deploy-key`, pat));
  const { apiKey: secretKey } = await must(call("GET", `/api/v1/projects/${projectRef}/prod`, pat));

  const d = {
    projectRef,
    pat,
    key: key as string,
    secretKey: secretKey as string,
    call: (method: string, path: string, body?: unknown, as: string = key) => call(method, path, as, body),
    initialize: (more: object = {}) => d.call("POST", "/api/v1/deployments", { contentHash: crypto.randomUUID(), type: "MANAGED", runtime: "node-24", isLocalBuild: true, supportsInstanceBaseImages: true, ...more }),
    read: (id: string) => d.call("GET", `/api/v1/deployments/${id}`),
    /** What the image says it holds, once it is built. */
    index: (id: string, tasks: Task[], holds: object = {}): Promise<Answer> =>
      d.call("POST", `/api/v1/deployments/${id}/background-workers`, {
        localOnly: true,
        engine: "V2",
        metadata: {
          packageVersion: "4.9.10", cliPackageVersion: "4.9.10", contentHash: crypto.randomUUID(), runtime: "node", runtimeVersion: "v24.1.0", sourceFiles: [], queues: [], ...holds,
          tasks: tasks.map((task) => ({ filePath: "src/tasks.ts", entryPoint: "src/tasks.mjs", retry: { maxAttempts: 3 }, ...task })),
        },
      }),
    async finalize(id: string, body: object = {}) {
      const res = await fetch(new URL(`/api/v3/deployments/${id}/finalize`, account().url), {
        method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify(body),
      });
      expectStream(res);
      const events = (await res.text()).split("\n\n").filter(Boolean).map((text) => {
        const [, event, data] = /^event: (.+)\ndata: (.+)$/.exec(text)!;
        return { event, data: JSON.parse(data!) };
      });
      return { status: res.status, events: events.filter(({ event }) => event !== "ping") };
    },
    promote: (version: string, query = "") => d.call("POST", `/api/v1/deployments/${version}/promote${query}`),
    async deploy(tasks: Task[], more: object = {}, about: object = {}, holds: object = {}) {
      const made = await must(d.initialize(about));
      await must(d.index(made.id, tasks, holds));
      const { events } = await d.finalize(made.id, more);
      if (events.at(-1)?.event !== "complete") throw new Error(`not deployed: ${JSON.stringify(events)}`);
      return made as { id: string; version: string; shortCode: string };
    },
    trigger: async (task: string, options: object = {}) => (await must(call("POST", `/api/v1/tasks/${task}/trigger`, secretKey, { payload: {}, options }))).id as string,
    run: async (id: string) => (await must(call("GET", `/api/v3/runs/${id}`, secretKey))) as any,
    /** The same once a supervisor asked for work: the original always has one at hand, here the test asks. */
    async taken(id: string) {
      if (TARGET.name === "blok") await must(call("POST", "/engine/v1/worker-actions/dequeue", (await TARGET.supervisor()).token, {}));
      return d.run(id);
    },
    until,
  };
  return d;
}

function expectStream(res: Response) {
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("text/event-stream")) throw new Error(`answered ${res.status} with ${type}, not a stream`);
}
