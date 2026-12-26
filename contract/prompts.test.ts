// Prompts kept with the code: a version for each change in it, and overrides that are made without a deploy.
import { expect, test } from "bun:test";
import { call, must, startWorker } from "./worker.ts";

type Worker = Awaited<ReturnType<typeof startWorker>>;
const PATH = "/api/v1/prompts";
const tasks = [{ id: "one" }];
const greeting = { id: "greeting", description: "Says hello", filePath: "src/p.ts", exportName: "greeting", content: "Hello {{name}}!{{#vip}} Welcome back, {{ name }} of {{firm}}.{{/vip}}", model: "gpt-1", config: { temperature: 0.5 },
  variableSchema: { type: "object", properties: { name: { type: "string" } } } };
const said = async (answer: ReturnType<typeof call>) => {
  const { status, body } = await answer;
  if (body?.issues) delete body.issues;
  return [status, body];
};
/** A version or prompt without what each server says its own way. */
const plain = ({ id: _i, friendlyId: _f, createdAt: _c, updatedAt: _u, version, ...rest }: any) => ({ ...rest, version: version && typeof version === "object" ? plain(version) : version });
const versions = async (w: Worker) => (await must(w.call("GET", `${PATH}/greeting/versions`))).data.map(({ version, labels, source, textContent, model }: any) => [version, labels.toSorted().join(), source, textContent, model]);
const text = async (w: Worker, more: object = {}) => (await must(w.call("POST", `${PATH}/greeting`, { variables: { name: "Ana" }, ...more }))).data;

test("the code brings a version when its text, model or config changes", async () => {
  const w = await startWorker([]);
  await w.register(tasks, "a", { prompts: [greeting, { id: "bare", filePath: "src/p.ts" }] });
  const { data } = await must(w.call("GET", PATH));
  expect(data.map(plain).toSorted((a: any, b: any) => a.slug.localeCompare(b.slug))).toMatchSnapshot();
  expect(data.every((one: any) => /^prompt_[a-z0-9]+$/.test(one.friendlyId) && Date.parse(one.updatedAt) > 0)).toBe(true);
  const shown = await must(w.call("GET", `${PATH}/greeting`));
  expect(shown.data.id).toBe(data.find((one: any) => one.slug === "greeting").friendlyId);
  expect(plain(shown.data)).toMatchSnapshot();
  expect(plain((await must(w.call("GET", `${PATH}/greeting/versions`))).data[0])).toMatchSnapshot();
  await w.register(tasks, "b", { prompts: [{ ...greeting, description: "Greets" }] });
  await w.register(tasks, "c", { prompts: [{ ...greeting, model: "gpt-2" }] });
  await w.register(tasks, "d", { prompts: [{ ...greeting, model: "gpt-2", content: "Hi {{name}}" }] });
  expect(await versions(w)).toMatchSnapshot();
}, 60_000);

test("its text is filled in with what the caller gives", async () => {
  const w = await startWorker([]);
  await w.register(tasks, "a", { prompts: [greeting, { id: "bare", filePath: "src/p.ts" }] });
  const { promptId, ...filled } = await text(w);
  expect(filled).toMatchSnapshot();
  expect([(await text(w, { variables: { name: "Ana", vip: true, firm: 7 } })).text, (await text(w, { variables: { name: null, vip: "" } })).text, (await text(w, { variables: { name: { a: 1 }, vip: [] } })).text]).toMatchSnapshot();
  expect({
    empty: await said(w.call("POST", `${PATH}/bare`, {})),
    unknown: await said(w.call("POST", `${PATH}/nothing`, {})),
    label: await said(w.call("POST", `${PATH}/greeting`, { label: "old" })),
    version: await said(w.call("POST", `${PATH}/greeting`, { version: 9 })),
    getUnknown: await said(w.call("GET", `${PATH}/nothing`)),
    getVersion: await said(w.call("GET", `${PATH}/greeting?version=9`)),
    versionsUnknown: await said(w.call("GET", `${PATH}/nothing/versions`)),
  }).toMatchSnapshot();
}, 30_000);

test("an override wins until it is taken away, and older versions come back", async () => {
  const w = await startWorker([]);
  await w.register(tasks, "a", { prompts: [greeting] });
  const override = (method: string, body?: object) => said(w.call(method, `${PATH}/greeting/override`, body));
  expect(await override("POST", { textContent: "Yo {{name}}", commitMessage: "shorter" })).toEqual([200, { ok: true, version: 2 }]);
  const now = await text(w);
  expect([now.text, now.version, now.model, now.labels]).toEqual(["Yo Ana", 2, "gpt-1", ["override"]]);
  expect(plain((await must(w.call("GET", PATH))).data[0])).toMatchSnapshot();
  // The code goes on under it.
  await w.register(tasks, "b", { prompts: [{ ...greeting, content: "Hi {{name}}" }] });
  expect((await text(w)).text).toBe("Yo Ana");
  expect((await text(w, { version: 1 })).text).toBe("Hello Ana!");
  expect(await override("PATCH", { model: "gpt-9" })).toEqual([200, { ok: true }]);
  expect(await override("PUT", { textContent: "Hey {{name}}" })).toEqual([200, { ok: true }]);
  expect(await override("POST", { textContent: "Second", model: "m", source: "script" })).toEqual([200, { ok: true, version: 4 }]);
  expect(await versions(w)).toMatchSnapshot();
  expect(await override("DELETE")).toEqual([200, { ok: true }]);
  expect(await override("DELETE")).toEqual([200, { ok: true }]);
  expect((await text(w)).text).toBe("Hi Ana");
  const post = (what: string, body: object, slug = "greeting") => said(w.call("POST", `${PATH}/${slug}/${what}`, body));
  expect(await post("override/reactivate", { version: 2 })).toEqual([200, { ok: true }]);
  expect(await post("promote", { version: 1 })).toEqual([200, { ok: true }]);
  expect(await versions(w)).toMatchSnapshot();
  await override("DELETE");
  expect({
    noneActive: await override("PATCH", { model: "x" }),
    promoteOverride: await post("promote", { version: 2 }),
    reactivateCode: await post("override/reactivate", { version: 1 }),
    promoteUnknown: await post("promote", { version: 9 }),
    reactivateUnknown: await post("override/reactivate", { version: 9 }),
    promptUnknown: [await post("promote", { version: 1 }, "no"), await post("override", { textContent: "a" }, "no"), await post("override/reactivate", { version: 1 }, "no"), await said(w.call("DELETE", `${PATH}/no/override`))],
  }).toMatchSnapshot();
  expect([(await override("POST", {}))[0], (await override("POST", { textContent: "a", source: "code" }))[0], (await post("promote", {}))[0], (await post("promote", { version: 0 }))[0]]).toEqual([400, 400, 400, 400]);
}, 60_000);

test("a public token does only what it says", async () => {
  const w = await startWorker([]);
  await w.register(tasks, "a", { prompts: [greeting] });
  const token = async (...scopes: string[]) => (await must(w.call("POST", "/api/v1/auth/jwt", { claims: { scopes } }))).token;
  const [reader, one, writer, none] = [await token("read:prompts"), await token("read:prompts:greeting"), await token("write:prompts"), await token("read:runs")];
  const ask = async (key: string) => [(await call("GET", PATH, key)).status, (await call("GET", `${PATH}/greeting`, key)).status, (await call("POST", `${PATH}/greeting`, key, {})).status, (await call("GET", `${PATH}/greeting/versions`, key)).status,
    (await call("POST", `${PATH}/greeting/override`, key, { textContent: "a" })).status, (await call("DELETE", `${PATH}/greeting/override`, key)).status];
  expect({ reader: await ask(reader), one: await ask(one), writer: await ask(writer), none: await ask(none) }).toMatchSnapshot();
}, 30_000);
