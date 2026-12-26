// Opens an account on the server under test: a person, an organization and a project. Writes what the tests and the CLI
// need to .contract/<target>.json.
//   TARGET=official bun account.ts
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { api, person } from "./person.ts";
import { TARGET, type Account } from "./target.ts";

const id = randomBytes(3).toString("hex");
const pat = await person(`contract-${id}@example.com`);
const org = await api<{ slug: string }>("POST", "/api/v1/orgs", { title: `Contract ${id}` }, pat);
const project = await api<{ externalRef: string }>("POST", `/api/v1/orgs/${org.slug}/projects`, { name: `Contract ${id}` }, pat);
const key = async (env: "dev" | "prod") =>
  (await api<{ apiKey: string }>("GET", `/api/v1/projects/${project.externalRef}/${env}`, undefined, pat)).apiKey;
const account: Account = {
  url: TARGET.url,
  pat,
  org: org.slug,
  projectRef: project.externalRef,
  devKey: await key("dev"),
  prodKey: await key("prod"),
};
mkdirSync(".contract", { recursive: true });
writeFileSync(TARGET.accountFile, JSON.stringify(account, null, 2), { mode: 0o600 });
console.log(`${TARGET.name}: organization ${account.org}, project ${account.projectRef}, keys in ${TARGET.accountFile}`);
