// The rules of migrations/0034: which files a version of the code keeps, and which variables a build's report leaves noted.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await rules(/./));
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed) VALUES ('up', 'org', 'p', 'preview', 'PREVIEW', 'up', 'sealed')`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, parent_id, branch_name) VALUES ('branch', 'org', 'p', 'preview', 'PREVIEW', 'branch', 'sealed', 'up', 'feature')`;
});
afterAll(() => close());

type File = { filePath: string; contentHash: string; contents: string; taskIds: string[] };
const version = async (name: string, files: File[]) => {
  const about = JSON.stringify({ contentHash: name, packageVersion: "4.9.10", files });
  await db`SELECT store_worker('branch', ${name}, ${about}::text::jsonb, '[]', true)`;
  return db`SELECT c.path, c.contents, f.tasks FROM workers w JOIN worker_files f ON f.worker_id = w.id JOIN code_files c ON c.id = f.file_id WHERE w.version = ${name} ORDER BY c.path`.then((rows: object[]) => rows.map((row) => ({ ...row })));
};
const file = (filePath: string, contentHash: string, taskIds: string[] = []): File => ({ filePath, contentHash, contents: `of ${contentHash}`, taskIds });

test("a file that did not change is kept once, and one kept under two names holds the tasks of both", async () => {
  expect(await version("20260101.1", [file("a.ts", "h1", ["one"]), file("b.ts", "h2", ["two"])])).toEqual([
    { path: "a.ts", contents: "of h1", tasks: ["one"] },
    { path: "b.ts", contents: "of h2", tasks: ["two"] },
  ]);
  expect(await version("20260101.2", [file("a.ts", "h1", ["one"]), file("copy.ts", "h1", ["three", "one"]), file("b.ts", "h3")])).toEqual([
    { path: "a.ts", contents: "of h1", tasks: ["one", "three"] },
    { path: "b.ts", contents: "of h3", tasks: [] },
  ]);
  expect((await db`SELECT count(*)::int AS kept FROM code_files`)[0].kept).toBe(3);
});

test("a report notes the variables that builds may not read, and adds to the one before", async () => {
  await db`INSERT INTO environment_variables (environment_id, project_id, name, sealed_value, available_in_builds)
    VALUES ('up', 'p', 'HIDDEN', 's', false), ('up', 'p', 'REPLACED', 's', false), ('up', 'p', 'OPEN', 's', true), ('branch', 'p', 'OWN', 's', false), ('branch', 'p', 'REPLACED', 's', true)`;
  await db`INSERT INTO deployments (id, environment_id, version, status, content_hash, runtime, image_reference) VALUES ('d', 'branch', '20260101.3', 'BUILDING', 'h', 'node-24', 'image')`;
  const report = async (synced: string[], above: string[], id = "d") =>
    (await db`SELECT report_skipped_variables('branch', ${id}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(synced)}::text::jsonb)), ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(above)}::text::jsonb))) AS done`)[0].done;
  const noted = async () => (await db`SELECT skipped_variables AS names FROM deployments WHERE id = 'd'`)[0].names;
  expect(await report(["OPEN", "UNKNOWN"], [])).toBe(true);
  expect(await noted()).toEqual([]);
  // The branch was given its own value for builds in the same sync, so the one above does not count.
  await report(["OWN", "REPLACED"], ["REPLACED"]);
  expect(await noted()).toEqual(["OWN"]);
  await report([], ["HIDDEN", "OPEN"]);
  expect(await noted()).toEqual(["HIDDEN", "OWN"]);
  expect(await report([], [], "other")).toBe(false);
});
