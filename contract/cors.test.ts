// Which calls a page of another site may make.
import { expect, test } from "bun:test";
import { account } from "./target.ts";

const base = account().url;

// A page of another site may call the routes a browser needs, with a token and never a cookie.
const page = "https://shop.example";
const opened = (answer: Response) => [page, "*"].includes(answer.headers.get("access-control-allow-origin") ?? "");

test.each([
  ["GET", "/api/v1/runs"],
  ["GET", "/api/v3/runs/run_1"],
  ["POST", "/api/v1/tasks/echo/trigger"],
  ["POST", "/api/v3/batches"],
  ["GET", "/api/v2/batches/batch_1"],
  ["POST", "/api/v1/waitpoints/tokens/waitpoint_1/complete"],
  ["GET", "/realtime/v1/runs/run_1"],
  ["GET", "/realtime/v1/batches/batch_1"],
  ["GET", "/realtime/v1/streams/run_1/default"],
  ["POST", "/realtime/v1/streams/run_1/input/heard"],
])("a browser may ask before it calls %s %s", async (method, path) => {
  const answer = await fetch(`${base}${path}`, {
    method: "OPTIONS",
    headers: { origin: page, "access-control-request-method": method, "access-control-request-headers": "authorization,x-trigger-api-version" },
  });
  expect(answer.ok).toBe(true);
  expect(opened(answer)).toBe(true);
  expect(answer.headers.get("access-control-allow-methods")).toContain(method);
  expect(answer.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("authorization");
  expect(answer.headers.get("access-control-allow-credentials")).toBeNull();
});

test("the page may read the answer", async () => {
  const answer = await fetch(`${base}/api/v1/timezones`, { headers: { origin: page } });
  expect(answer.status).toBe(200);
  expect(opened(answer)).toBe(true);
});
