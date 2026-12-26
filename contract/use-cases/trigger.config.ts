import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "",
  dirs: ["./src"],
  maxDuration: 60,
  retries: { enabledInDev: true, default: { maxAttempts: 3, minTimeoutInMs: 200, maxTimeoutInMs: 500, factor: 1, randomize: false } },
});
