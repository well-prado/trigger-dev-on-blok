// The rules of migrations/0037 on texts Postgres cannot keep: what is shown of a payload, and what the analytics take of an output.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0020|0021|0023|0025|0027|0032|0035|0036|0037)/)));
afterAll(() => close());

// Written as JSON writes them: a NUL, halves of pairs, a whole pair, and a backslash that only looks like one of these.
const TEXTS = [String.raw`a\u0000b`, String.raw`cut \ud83d`, String.raw`\ude00 cut`, String.raw`\ud83d\ude00`, String.raw`\\u0000 \\ud83d \\\ud83d`, "日本語 🧱"];
const lost = (text: string) => JSON.parse(`"${text}"`).toWellFormed() as string;

test("a payload with any of them can be shown, whatever is next to it", async () => {
  for (const text of TEXTS) {
    const [{ shown }] = await db`SELECT CAST(joined_members(present_members(${`{"run":{"text":["${text}"]},"none":null}`}::text::json), '{"id":1}') AS text) AS shown`;
    expect(JSON.parse(shown)).toEqual({ run: { text: [lost(text)] }, id: 1 });
  }
});

test("the analytics take an output with any of them, in both ways it is written", async () => {
  for (const text of TEXTS)
    for (const [type, said] of [["application/json", `{"t":"${text}"}`], ["application/super+json", `{"json":{"t":"${text}"}}`]] as const) {
      const [{ line }] = await db`SELECT CAST(json_strip_nulls(json_build_object('data', plain_json(${said}, ${type}))) AS text) AS line`;
      expect(JSON.parse(line)).toEqual({ data: { t: lost(text).replaceAll("\0", "\ufffd") } });
    }
});
