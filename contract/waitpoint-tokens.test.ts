// Tokens a run can wait for, as the SDK and a public token see them.
import { beforeAll, expect, test } from "bun:test";
import { auth, wait } from "@trigger.dev/sdk";
import { account } from "./target.ts";

const a = account();
const tag = `token-${crypto.randomUUID().slice(0, 8)}`;
const ids: string[] = [];

async function get(path: string, query: Record<string, string> = {}, key = a.prodKey) {
  const res = await fetch(new URL(`${path}?${new URLSearchParams(query)}`, a.url), { headers: { authorization: `Bearer ${key}` } });
  return { status: res.status, body: await res.json() };
}
const page = async (query: Record<string, string>) => (await get("/api/v1/waitpoints/tokens", { "filter[tags]": tag, ...query })).body;
const listed = async (query: Record<string, string>) => (await page(query)).data.map((token: { id: string }) => ids.indexOf(token.id));

beforeAll(async () => {
  auth.configure({ baseURL: a.url, accessToken: a.prodKey });
  for (const options of [
    { tags: [tag, "a"] },
    { tags: [tag, "b"], timeout: "1h", idempotencyKey: `${tag}-key`, idempotencyKeyTTL: "10m" },
    { tags: [tag], timeout: "1s" },
    { tags: [tag] },
  ]) {
    ids.push((await wait.createToken(options)).id);
    await Bun.sleep(5);
  }
  await wait.completeToken(ids[3]!, { yes: true });
  for (let i = 0; i < 60 && (await wait.retrieveToken(ids[2]!)).status !== "TIMED_OUT"; i += 1) await Bun.sleep(200);
});

test("a token says how it stands", async () => {
  const [open, keyed, late, done] = await Promise.all(ids.map((id) => get(`/api/v1/waitpoints/tokens/${id}`)));
  const DATE = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const url = expect.stringContaining("/api/v1/waitpoints/tokens/");
  const TEXT = expect.any(String);
  expect(open).toEqual({ status: 200, body: { id: ids[0], type: "MANUAL", url, status: "WAITING", idempotencyKey: TEXT, userProvidedIdempotencyKey: false,
    outputType: "application/json", outputIsError: false, createdAt: DATE, tags: [tag, "a"] } });
  expect(keyed!.body).toEqual({ ...open!.body, id: ids[1], url, idempotencyKey: TEXT, userProvidedIdempotencyKey: true, idempotencyKeyExpiresAt: DATE,
    timeoutAt: DATE, completedAfter: DATE, createdAt: DATE, tags: [tag, "b"] });
  expect(late!.body).toMatchObject({ status: "TIMED_OUT", outputIsError: true, completedAt: DATE, output: expect.stringContaining("TRIGGER_WAITPOINT_TIMEOUT") });
  expect(done!.body).toMatchObject({ status: "COMPLETED", outputIsError: false, completedAt: DATE, output: '{"yes":true}', outputType: "application/json" });
  expect(await wait.retrieveToken<{ yes: boolean }>(ids[3]!)).toMatchObject({ status: "COMPLETED", output: { yes: true } });
});

test("a list shows a key only when its maker gave one", async () => {
  const [, , keyed, open] = (await page({})).data;
  expect(Object.keys(open).toSorted()).toEqual(["createdAt", "id", "status", "tags", "url"]);
  expect(Object.keys(keyed).toSorted()).toEqual(["completedAfter", "createdAt", "id", "idempotencyKey", "idempotencyKeyExpiresAt", "status", "tags", "timeoutAt", "url"]);
  expect(keyed.tags).toEqual([tag, "b"].toSorted((x, y) => x.localeCompare(y)));
});

test("a list is filtered and goes in pages, newest first", async () => {
  expect(await listed({})).toEqual([3, 2, 1, 0]);
  expect(await listed({ "filter[status]": "WAITING" })).toEqual([1, 0]);
  expect(await listed({ "filter[status]": "COMPLETED" })).toEqual([3]);
  expect(await listed({ "filter[status]": "TIMED_OUT" })).toEqual([2]);
  // The official server lists the completed ones too.
  expect(await listed({ "filter[status]": "WAITING,TIMED_OUT" })).toEqual(expect.arrayContaining([2, 1, 0]));
  expect(await listed({ "filter[idempotencyKey]": `${tag}-key` })).toEqual([1]);
  expect(await listed({ "filter[createdAt][period]": "1h" })).toEqual([3, 2, 1, 0]);
  expect(await listed({ "filter[createdAt][from]": String(Date.now() + 60_000) })).toEqual([]);
  expect(await listed({ "filter[createdAt][to]": "2020-01-01" })).toEqual([]);
  const first = await page({ "page[size]": "3" });
  expect(first.data).toHaveLength(3);
  expect(first.pagination).toEqual({ next: expect.any(String) });
  const second = await page({ "page[size]": "3", "page[after]": first.pagination.next });
  expect(second.data.map((token: { id: string }) => token.id)).toEqual([ids[0]]);
  expect(second.pagination).toEqual({ previous: expect.any(String) });
  const back = await page({ "page[size]": "3", "page[before]": second.pagination.previous });
  expect(back.data.map((token: { id: string }) => token.id)).toEqual(first.data.map((token: { id: string }) => token.id));
  const seen: string[] = [];
  for await (const token of wait.listTokens({ tags: [tag], limit: 2 })) seen.push(token.id);
  expect(seen).toEqual(ids.toReversed());
});

test("what is wrong is said", async () => {
  // The official server answers 500 to both.
  expect((await get("/api/v1/waitpoints/tokens/waitpoint_nope")).status).toBeOneOf([404, 500]);
  expect((await get(`/api/v1/waitpoints/tokens/${ids[0]}`, {}, a.devKey)).status).toBeOneOf([404, 500]);
  for (const query of [{ "filter[status]": "NOPE" }, { "page[size]": "101" }, { "page[size]": "0" }]) expect((await get("/api/v1/waitpoints/tokens", query as never)).status).toBe(400);
});

test("a public token does not read tokens, whose URL alone completes them", async () => {
  const res = await fetch(new URL("/api/v1/auth/public-tokens", a.url), {
    method: "POST", headers: { authorization: `Bearer ${a.prodKey}`, "content-type": "application/json" }, body: JSON.stringify({ scopes: ["read:waitpoints"] }),
  });
  const { token } = (await res.json()) as { token: string };
  expect((await get(`/api/v1/waitpoints/tokens/${ids[0]}`, {}, token)).status).toBe(401);
  expect((await get("/api/v1/waitpoints/tokens", {}, token)).status).toBe(401);
});
