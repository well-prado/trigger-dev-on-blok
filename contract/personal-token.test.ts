// `trigger runs` sends the person's own token and says beside it which project and environment it means.
import { expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { person } from "./person.ts";
import { call, newProject, type Answer } from "./worker.ts";

const it = (name: string, body: () => Promise<void>, ms = 60_000) => test.concurrent(name, body, ms);
const refused = ({ status, body }: Answer) => ({ status, error: body.error });
const target = (projectRef: string, stage: string, branch?: string) => ({
  "x-trigger-project-ref": projectRef, "x-trigger-environment": stage, ...(branch === undefined ? {} : { "x-trigger-branch": branch }),
});

it("a person starts, reads, lists, cancels and replays runs of the environment they name", async () => {
  const d = await deployer();
  await d.deploy([{ id: "hello" }]);
  const as = (method: string, path: string, body?: unknown, stage = "prod") => call(method, path, d.pat, body, target(d.projectRef, stage));

  const started = await as("POST", "/api/v1/tasks/hello/trigger", { payload: { n: 1 }, options: { tags: ["mine"] } });
  expect(started.status).toBe(200);
  const { id } = started.body;
  // The run is the environment's: its secret key sees the same one.
  const read = await as("GET", `/api/v3/runs/${id}`);
  expect(read).toMatchObject({ status: 200, body: { id, taskIdentifier: "hello", payload: { n: 1 }, tags: ["mine"] } });
  expect((await call("GET", `/api/v3/runs/${id}`, d.secretKey)).body.id).toBe(id);
  expect((await as("GET", `/api/v3/runs/${id}`, undefined, "dev")).status).toBe(404);

  await listed(() => as("GET", "/api/v1/runs"), [id]);
  expect((await as("GET", "/api/v1/runs", undefined, "dev")).body.data).toEqual([]);
  expect(await as("POST", `/api/v2/runs/${id}/cancel`)).toEqual({ status: 200, body: { id } });
  const again = await as("POST", `/api/v1/runs/${id}/replay`);
  expect(again.status).toBe(200);
  expect(again.body.id).not.toBe(id);
  await listed(() => as("GET", "/api/v1/runs"), [again.body.id, id]);
});

/** The official's list reads another database, which hears of a run a little later. */
async function listed(list: () => Promise<Answer>, ids: string[]) {
  const until = Date.now() + 20_000;
  let found: string[] = [];
  while (Date.now() < until) {
    found = (await list()).body.data.map((run: { id: string }) => run.id);
    if (found.length === ids.length) break;
    await Bun.sleep(300);
  }
  expect(found).toEqual(ids);
}

it("the token alone is not enough: the project and the environment are said, and are the person's", async () => {
  const { projectRef, pat } = await newProject("Personal");
  const ask = async (headers: Record<string, string>, as = pat) => refused(await call("GET", "/api/v1/runs", as, undefined, headers));
  const unsaid = { status: 400, error: "Specify a project ref and environment" };
  expect(await ask({})).toEqual(unsaid);
  expect(await ask({ "x-trigger-project-ref": projectRef })).toEqual(unsaid);
  expect(await ask(target(projectRef, "production"))).toEqual(unsaid);
  expect(await ask(target("proj_nobody", "prod"))).toEqual({ status: 404, error: "Project not found" });
  expect((await call("GET", "/api/v1/runs", pat, undefined, target(projectRef, "staging"))).status).toBe(200);
  // Someone who is not a member hears that the project has no such environment, not whose it is.
  const stranger = await person(`stranger-${crypto.randomUUID()}@example.com`);
  expect(await ask(target(projectRef, "prod"), stranger)).toEqual({ status: 404, error: "Environment not found" });

  expect(await ask(target(projectRef, "prod", "feature"))).toEqual({ status: 400, error: "A branch requires the dev or preview environment" });
  expect(await ask(target(projectRef, "preview"))).toEqual({ status: 400, error: "Specify a preview branch" });
  expect(await ask(target(projectRef, "preview", "a..b"))).toEqual({ status: 400, error: "Invalid branch" });
  expect(await ask(target(projectRef, "preview", "feature"))).toEqual({ status: 404, error: "Environment not found" });
  expect(await ask(target(projectRef, "dev", "feature"))).toEqual({ status: 404, error: "Environment not found" });
  expect((await call("GET", "/api/v1/runs", pat, undefined, target(projectRef, "dev", "default"))).status).toBe(200);

  const nobody = `tr_pat_${"0".repeat(40)}`;
  expect(await ask({}, nobody)).toEqual(unsaid);
  expect(await ask(target(projectRef, "prod"), nobody)).toEqual({ status: 401, error: "Invalid PAT" });
});
