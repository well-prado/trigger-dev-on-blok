// The two servers a contract test runs against. A test never asks which one it is: only signing in
// differs, because each server hands its magic link over in its own way.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Account = {
  url: string;
  pat: string;
  org: string;
  projectRef: string;
  devKey: string;
  prodKey: string;
};

type Target = {
  name: string;
  url: string;
  accountFile: string;
  /** The link of the sign-in e-mail sent to `email` after `since`. */
  magicLink(email: string, since: Date): Promise<string>;
  /** Every e-mail sent since then, one after another. */
  mails(since: Date): Promise<string>;
  /** What a supervisor of the region runs go to by default signs in with. */
  supervisor(): Promise<{ token: string; secret: string }>;
  /** What an alert calls a channel: the official's API of channels gives it another name. */
  channelId(shown: string): Promise<string>;
  /** Lets a person run the server through its admin API. */
  makeAdmin(email: string): Promise<unknown>;
};

function once<T>(make: () => Promise<T>) {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

async function output(command: string[], cwd?: string) {
  const proc = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`${command[0]} failed: ${err.slice(-500)}`);
  return out;
}

/** Without an e-mail provider, the official server writes the sign-in e-mail to its log and ours to .blok/mail-outbox. */
function linkFrom(read: (since: Date) => Promise<string>) {
  return async (email: string, since: Date) => {
    for (let i = 0; i < 40; i += 1) {
      const log = await read(since);
      const mail = log.slice(Math.max(0, log.lastIndexOf(email)));
      const link = log.includes(email) ? mail.match(/https?:\/\/\S+\/magic\?token=\S+/)?.[0] : undefined;
      if (link) return link;
      await Bun.sleep(250);
    }
    throw new Error(`no sign-in e-mail to ${email} in 10 s`);
  };
}

async function officialMails(since: Date) {
  const container = process.env.OFFICIAL_CONTAINER ?? "trigger-official-webapp-1";
  const proc = Bun.spawn(["docker", "logs", "--since", since.toISOString(), container], { stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return out + err;
}
async function ourMails(since: Date) {
  const outbox = process.env.BLOK_OUTBOX ?? "../.blok/mail-outbox";
  if (!existsSync(outbox)) return "";
  const mails = readdirSync(outbox).map((name) => join(outbox, name)).filter((path) => statSync(path).mtime >= since);
  return mails.map((path) => readFileSync(path, "utf8")).join("\n");
}

/** What the operator of our server runs from its terminal. */
function operate(workflow: string, body: object) {
  const { BLOK_CONTAINER: container, BLOK_DB: db = "postgres://postgres@127.0.0.1:5499/trigger_dev" } = process.env;
  const run = ["blokctl", "run", `workflows/${workflow}@1`, "--input", JSON.stringify({ body }), "--db", db];
  return output(container ? ["docker", "exec", container, ...run] : run, "..");
}

const targets: Record<string, Target> = {
  official: {
    name: "official",
    url: process.env.OFFICIAL_URL ?? "http://localhost:8030",
    accountFile: process.env.CONTRACT_ACCOUNT ?? ".contract/official.json",
    magicLink: linkFrom(officialMails),
    mails: officialMails,
    async supervisor() {
      const container = process.env.OFFICIAL_CONTAINER ?? "trigger-official-webapp-1";
      const [token, secret] = await Promise.all([
        output(["docker", "exec", container, "cat", "/home/node/shared/worker_token"]),
        output(["docker", "exec", container, "printenv", "MANAGED_WORKER_SECRET"]),
      ]);
      return { token: token.trim(), secret: secret.trim() };
    },
    async channelId(shown) {
      const container = process.env.OFFICIAL_DATABASE_CONTAINER ?? "trigger-official-postgres-1";
      return (await output(["docker", "exec", container, "psql", "-U", "postgres", "main", "-Atc", `SELECT id FROM "ProjectAlertChannel" WHERE "friendlyId" = '${shown}'`])).trim();
    },
    makeAdmin(email) {
      const container = process.env.OFFICIAL_DATABASE_CONTAINER ?? "trigger-official-postgres-1";
      return output(["docker", "exec", container, "psql", "-U", "postgres", "main", "-c", `UPDATE "User" SET admin = true WHERE email = '${email}'`]);
    },
  },
  blok: {
    name: "blok",
    url: process.env.BLOK_URL ?? "http://localhost:3000",
    accountFile: process.env.CONTRACT_ACCOUNT ?? ".contract/blok.json",
    magicLink: linkFrom(ourMails),
    mails: ourMails,
    // Once for all the tests of a file: each group made has a token of its own.
    supervisor: once(async () => {
      // The first group made is the default one, and its token is told once.
      const file = ".contract/blok-supervisor.json";
      const known = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { token: string; secret: string }) : null;
      if (known && (await fetch(new URL("/engine/v1/worker-actions/connect", process.env.BLOK_URL ?? "http://localhost:3000"), { method: "POST", headers: { authorization: `Bearer ${known.token}`, "content-type": "application/json" }, body: '{"metadata":{}}' })).ok) return known;
      const out = await operate("worker-groups/create", { name: `contract-${crypto.randomUUID().slice(0, 8)}` });
      const made = { token: out.match(/tr_wgt_\w{40}/)![0], secret: "-" };
      writeFileSync(file, JSON.stringify(made), { mode: 0o600 });
      return made;
    }),
    channelId: async (shown) => shown,
    makeAdmin: (email) => operate("users/make-admin", { email }),
  },
};

const wanted = process.env.TARGET ?? "official";
const found = targets[wanted];
if (!found) throw new Error(`TARGET is ${wanted}; use ${Object.keys(targets).join(" or ")}`);
export const TARGET: Target = found;

export function account(): Account {
  try {
    return JSON.parse(readFileSync(TARGET.accountFile, "utf8")) as Account;
  } catch {
    throw new Error(`no ${TARGET.accountFile}: run TARGET=${TARGET.name} (cd contract; bun account.ts) first`);
  }
}
