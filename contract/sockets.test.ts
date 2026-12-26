// The socket on which the CLI and the supervisor hear at once of a change to a run they hold.
import { expect, test } from "bun:test";
import { io, type Socket } from "socket.io-client";
import { deployer } from "./deployer.ts";
import { headers, supervisor } from "./supervisor.ts";
import { account } from "./target.ts";
import { must, startWorker, until } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 30_000);

async function listen(namespace: string, key: string | undefined, runs: string[]) {
  const socket: Socket = io(new URL(namespace, account().url).href, { transports: ["websocket"], extraHeaders: headers(key), reconnection: false, forceNew: true });
  const heard: string[] = [];
  socket.on("run:notify", ({ version, run }) => heard.push(`${version} ${run.friendlyId}`));
  await new Promise<void>((done, failed) => {
    socket.on("connect", done);
    socket.on("connect_error", failed);
    // The official server refuses by never letting the client in, with no word of why.
    setTimeout(failed, 3_000);
  });
  socket.emit("run:subscribe", { version: "1", runFriendlyIds: runs });
  // It gives no answer: whoever subscribes then reads the state of the run again.
  await Bun.sleep(500);
  return { socket, heard };
}

it("the CLI hears of a cancellation of its run, until it stops listening", async () => {
  const w = await startWorker([{ id: "a" }]);
  const [first, second] = [await w.trigger("a"), await w.trigger("a")];
  for (const id of [first, second]) await w.begin(id);
  const { socket, heard } = await listen("/dev-worker", w.key, [first, second]);
  await must(w.call("POST", `/api/v2/runs/${first}/cancel`));
  await until(async () => heard, () => heard.length > 0, 2_000);
  expect(new Set(heard)).toEqual(new Set([`1 ${first}`]));
  socket.emit("run:unsubscribe", { version: "1", runFriendlyIds: [second] });
  await Bun.sleep(500);
  await must(w.call("POST", `/api/v2/runs/${second}/cancel`));
  await Bun.sleep(500);
  expect(heard).not.toContain(`1 ${second}`);
  socket.close();
});

it("nobody hears of the runs of another environment", async () => {
  const [mine, theirs] = await Promise.all([startWorker([{ id: "a" }]), startWorker([{ id: "a" }])]);
  const id = await theirs.trigger("a");
  await theirs.begin(id);
  const [stranger, owner] = await Promise.all([listen("/dev-worker", mine.key, [id]), listen("/dev-worker", theirs.key, [id])]);
  await must(theirs.call("POST", `/api/v2/runs/${id}/cancel`));
  await until(async () => owner.heard, () => owner.heard.length > 0, 2_000);
  expect(stranger.heard).toEqual([]);
  stranger.socket.close();
  owner.socket.close();
});

it("a supervisor hears of the runs it took, of any project", async () => {
  const d = await deployer();
  await d.deploy([{ id: "a" }]);
  const id = await d.trigger("a");
  await supervisor.begin(id);
  const { socket, heard } = await listen("/worker", undefined, [id]);
  await must(d.call("POST", `/api/v2/runs/${id}/cancel`, {}, d.secretKey));
  await until(async () => heard, () => heard.includes(`1 ${id}`), 2_000);
  socket.close();
});

it("only a development key opens the CLI's socket, and only a supervisor's token the other", async () => {
  const d = await deployer();
  const w = await startWorker([{ id: "a" }]);
  for (const [namespace, key] of [["/dev-worker", d.secretKey], ["/dev-worker", "tr_dev_nope"], ["/worker", w.key], ["/worker", d.secretKey]] as const) {
    expect(await listen(namespace, key, []).then(() => "in", () => "out")).toBe("out");
  }
});
