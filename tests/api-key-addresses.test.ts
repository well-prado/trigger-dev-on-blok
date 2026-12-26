// The addresses an API key works from (migrations/0106), against the original's own code, which the page runs in the browser.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { checkIpRangeEntry, ipRangesCoveringIp } from "../client/src/dashboard/internal/rbac/ipRanges.ts";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await rules(/\.sql$/));
}, 60_000);
afterAll(() => close());

const TYPED = [
  "203.0.113.9", "203.0.113.9/24", "203.0.113.0/24", "0.0.0.0/0", "8.8.8.8/32", "8.8.8.8/33", "8.8.8/24", "8", "08.8.8.8", "256.1.1.1", "1.2.3.4/", "1.2.3.4/24/1", "1.2.3.4/a",
  "10.1.2.3", "9.0.0.0/7", "100.64.0.0/10", "127.0.0.1", "169.254.1.1", "172.31.0.1", "172.32.0.1", "192.168.0.0/16",
  "2001:db8::1", "2001:db8::/32", "2001:DB8::/129", "::1", "::", "fc00::1", "fe80::1", "::/0", "::ffff:1.2.3.4", "::FFFF:1.2.3.4/24", "::ffff:10.0.0.1", "::ffff:0:0/96", "::ffff:102:304", "2001:db8::g", "1:2:3", "host.example", "-1.2.3.4",
];
const read = async (typed: string, privateIps: boolean) => (await db`SELECT read_ip_ranges(${typed}, ${privateIps}) AS r`)[0].r as { problem?: string; ranges?: string[] };

test("what is typed is taken, or refused with the same words", async () => {
  for (const allowNonPublicRanges of [false, true]) {
    for (const typed of TYPED) {
      const wanted = checkIpRangeEntry(typed, { allowNonPublicRanges });
      const { problem, ranges } = await read(typed, allowNonPublicRanges);
      expect({ typed, problem, ranges }).toEqual({ typed, problem: wanted.ok ? undefined : wanted.error, ranges: wanted.ok ? [wanted.range] : undefined });
    }
  }
});

test("ranges come apart by spaces, lines and commas, once each and 50 at most", async () => {
  expect((await read(" 8.8.8.8, 8.8.8.8/32\n1.1.1.0/24 ", false)).ranges).toEqual(["8.8.8.8/32", "1.1.1.0/24"]);
  expect((await read("", false)).ranges).toEqual([]);
  const many = (n: number) => Array.from({ length: n }, (_, i) => `8.8.8.${i}`).join(" ");
  expect((await read(many(50), false)).ranges).toHaveLength(50);
  expect((await read(many(51), false)).problem).toBe("An API key can have at most 50 IP ranges.");
});

test("an address is let in by the ranges it is in", async () => {
  const ranges = TYPED.flatMap((typed) => { const r = checkIpRangeEntry(typed, { allowNonPublicRanges: true }); return r.ok ? [r.range] : []; });
  const allowed = async (list: string[], ip: string | null) => (await db`SELECT is_ip_allowed(ARRAY(SELECT jsonb_array_elements_text(${list}::jsonb)), ${ip}) AS yes`)[0].yes;
  for (const range of ranges) {
    for (const ip of ["203.0.113.200", "203.0.114.1", "8.8.8.8", "10.1.2.3", "::ffff:1.2.3.77", "2001:db8:1::5", "::1", "fe80::1"]) {
      expect({ range, ip, yes: await allowed([range], ip) }).toEqual({ range, ip, yes: ipRangesCoveringIp([range], ip)!.length > 0 });
    }
  }
  expect(await allowed([], null)).toBe(true);
  expect(await allowed(["8.8.8.8/32"], null)).toBe(false);
  expect(await allowed(["8.8.8.8/32"], "not an address")).toBe(false);
});
