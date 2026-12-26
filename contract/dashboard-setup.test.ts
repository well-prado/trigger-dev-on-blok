// The commands the first pages show: copied as they are, they reach this server and not Trigger.dev's own cloud.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-setup.test.ts
import { afterAll, expect, test } from "bun:test";
import { closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { TARGET, account } from "./target.ts";

afterAll(closeBrowser);
const { org, pat } = account();

test("the commands to start and to deploy name this server", async () => {
  const project = await api<{ slug: string; externalRef: string }>("POST", `/api/v1/orgs/${org}/projects`, { name: "Setup" }, pat);
  const page = await visitorPage((await owner()).cookies);
  const env = (name: string) => `/orgs/${org}/projects/${project.slug}/env/${name}`;
  const commands = async () => (await page.locator("input").evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value))).filter((value) => value.includes("trigger.dev@"));

  await open(page, env("dev"));
  await says(page, "Get set up in 2 minutes");
  const dev = await commands();
  expect(dev).toContain(`npx trigger.dev@4.9.10 dev -a ${TARGET.url}`);
  expect(dev).toContain(`npx trigger.dev@4.9.10 init -p ${project.externalRef} -a ${TARGET.url}`);

  await open(page, env("prod"));
  await says(page, "Deploy your tasks to Production");
  expect(await commands()).toContain(`npx trigger.dev@4.9.10 deploy --env prod -a ${TARGET.url}`);
  expect(troubles).toEqual([]);
}, 60_000);
