// A database of its own with some of the migrations and one project, for tests of the rules that live in SQL.
import { SQL } from "bun";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const SERVER = process.env.TEST_DATABASE ?? "postgres://postgres@127.0.0.1:5432/postgres";
let made = 0;

export async function rules(migrations: RegExp) {
  const name = `rules_${process.pid}_${++made}`;
  const server = new SQL(SERVER, { max: 1 });
  await server.unsafe(`CREATE DATABASE ${name}`);
  const url = new URL(SERVER);
  url.pathname = `/${name}`;
  const db = new SQL(url.href, { max: 20 });
  const folder = join(import.meta.dir, "../migrations");
  for (const file of readdirSync(folder).filter((file) => migrations.test(file)).toSorted()) await db.file(join(folder, file)).simple();
  await db.unsafe(`INSERT INTO organizations (id, slug, title) VALUES ('org', 'acme', 'Acme');
    INSERT INTO projects (id, organization_id, external_ref, slug, name) VALUES ('p', 'org', 'proj_a', 'shop', 'Shop')`);
  const close = async () => {
    await db.close();
    await server.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await server.close();
  };
  return { db, close };
}
