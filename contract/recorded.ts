// What the official answered, kept in a file, for tests that run at once: Bun's own snapshots are for one test at a time.
// A run against the official with RECORD=1 writes it; any other compares.
import { afterAll, expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { TARGET } from "./target.ts";

export function recorded(file: string) {
  const path = new URL(`./__snapshots__/${file}.json`, import.meta.url).pathname;
  const isRecording = process.env.RECORD === "1" && TARGET.name === "official";
  const known: Record<string, unknown> = !isRecording && existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const seen: Record<string, unknown> = {};
  afterAll(() => {
    if (isRecording) writeFileSync(path, `${JSON.stringify(Object.fromEntries(Object.entries(seen).toSorted(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`);
  });
  return (name: string, value: unknown) => {
    if (name in seen) throw new Error(`"${name}" is recorded twice`);
    seen[name] = JSON.parse(JSON.stringify(value));
    if (!isRecording) expect(seen[name]).toEqual(known[name]);
  };
}
