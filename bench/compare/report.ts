// Tables of what run.sh measured, one column for each system: the median of the rounds, and from the lowest to the highest.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const NAMES = { "official-1": "Official, 1 process", "official-cpus": "Official, 1 per CPU", port: "On BLOK 3" };
const OUT = process.argv[2] ?? join(import.meta.dir, ".out");
const read = (wanted: RegExp) => Object.entries(NAMES).flatMap(([system, name]) => {
  const rounds = readdirSync(OUT).filter((file) => file.startsWith(`${system}.`) && wanted.test(file)).sort().map((file) => JSON.parse(readFileSync(join(OUT, file), "utf8")));
  return rounds.length ? [{ name, rounds }] : [];
});
let found = read(/\.\d+\.json$/);
const soaked = read(/\.soak\.json$/);
if (found.length + soaked.length === 0) throw new Error("nothing measured yet: bench/compare/run.sh");

const middle = (of: number[]) => {
  const sorted = of.toSorted((x, y) => x - y);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};
const short = (value: number) => String(Number(value.toFixed(Math.abs(value) < 100 ? 1 : 0)));
/** The median, and the range when there is one. */
function figure(of: (number | undefined)[]) {
  const known = of.filter((value) => value !== undefined);
  if (known.length === 0) return "";
  const [low, high] = [short(Math.min(...known)), short(Math.max(...known))];
  return low === high ? low : `${short(middle(known))} (${low} to ${high})`;
}
const row = (label: string, pick: (of: any) => number | undefined) => console.log(`| ${label} | ${found.map(({ rounds }) => figure(rounds.map(pick))).join(" | ")} |`);
const spread = (label: string, pick: (of: any) => any) => {
  for (const share of ["p50", "p95", "p99"]) row(`${label}, ${share}`, (of) => pick(of)?.[share]);
};
const table = (title: string) => {
  console.log(`\n**${title}**\n\n| | ${found.map(({ name }) => name).join(" | ")} |\n|---|${found.map(() => "---:|").join("")}`);
};
const lost = (failed: number | Record<string, number> = 0) => (typeof failed === "number" ? failed : Object.values(failed).reduce((a, b) => a + b, 0));

const { machine, load } = (found[0] ?? soaked[0])!.rounds[0];
console.log(`${machine.cpus} CPUs, ${machine.gib} GiB, ${machine.architecture}; ${load.CLIENTS} clients on ${load.apart ? "another" : "the same"} machine; rounds: ${found.map(({ rounds }) => rounds.length).join(", ")}.`);

if (found.length > 0) {
  table("Memory, MiB");
  row("At rest", (of) => of.rest.total);
  row("Peak", (of) => of.peak.total);
  for (const part of new Set(found.flatMap(({ rounds }) => Object.keys(rounds[0].rest.parts)))) {
    row(`${part}: rest`, (of) => of.rest.parts[part]);
    row(`${part}: peak`, (of) => of.peak.parts[part]);
  }

  table("Work per second");
  row("Runs taken, started and ended, one environment", (of) => of.phases.drain.perSecond);
  row(`Runs taken, started and ended, ${load.ENVIRONMENTS} environments`, (of) => of.phases.drainMany.perSecond);
  row("Triggers", (of) => of.phases.trigger.perSecond);
  row("Runs read", (of) => of.phases.read.perSecond);
  row("Lists of 25 runs", (of) => of.phases.list.perSecond);
  row("Failed calls", (of) => Object.values<any>(of.phases).reduce((sum, { failed }) => sum + lost(failed), 0));

  table("Milliseconds");
  spread("Trigger to supervisor", (of) => of.phases.start);
  spread("Trigger", (of) => of.phases.trigger);
  spread("A batch of 100", (of) => of.phases.batch);
  spread("Read a run", (of) => of.phases.read);
  spread("List runs", (of) => of.phases.list);

  table("CPU, seconds of all the containers");
  const labels = { rest: "At rest, a minute", start: "100 runs one by one", drain: "Queue filled and emptied", drainMany: "The same, many environments", trigger: "Triggers", batch: "Batches", read: "Reads", list: "Lists" };
  for (const [name, label] of Object.entries(labels)) row(label, (of) => of.phases[name].cpuSeconds.total);

  table("Disk after it all, MiB");
  for (const part of ["postgres", "clickhouse"]) row(part, (of) => of.disk[part]);
}

if (soaked.length > 0) {
  found = soaked;
  const at = (of: any, share: number) => of.phases.soak.samples[Math.floor((of.phases.soak.samples.length - 1) * share)];
  const mib = (sample: any) => Object.values<number>(sample.mib).reduce((a, b) => a + b, 0);
  table(`A steady load for ${soaked[0]!.rounds[0].load.SOAK} s: ${soaked[0]!.rounds[0].load.RATE} triggers and as many reads a second, all run`);
  row("Runs", (of) => of.phases.soak.runs);
  row("Ended", (of) => of.phases.soak.ended);
  row("Failed calls", (of) => lost(of.phases.soak.failed));
  row("Seconds to end the last ones", (of) => of.phases.soak.secondsToCatchUp);
  spread("Trigger, ms", (of) => of.phases.soak.trigger);
  spread("Trigger to supervisor, ms", (of) => of.phases.soak.arrive);
  spread("Read a run, ms", (of) => of.phases.soak.read);
  spread("List runs, ms", (of) => of.phases.soak.list);
  row("CPU, seconds", (of) => of.phases.soak.cpuSeconds.total);
  for (const [label, share] of [["at the start", 0], ["halfway", 0.5], ["at the end", 1]] as const) {
    row(`Memory ${label}, MiB`, (of) => mib(at(of, share)));
    row(`Postgres on disk ${label}, MiB`, (of) => at(of, share).disk.postgres);
    row(`ClickHouse on disk ${label}, MiB`, (of) => at(of, share).disk.clickhouse);
  }
}
