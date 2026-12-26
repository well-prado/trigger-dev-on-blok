import { defineConfig } from "@trigger.dev/sdk";

// Behind a proxy that signs with a certificate of its own, a deploy needs to trust it to install packages and to call the server: its text in base64.
const ca = process.env.BUILD_CA;

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "",
  dirs: ["./src"],
  maxDuration: 60,
  retries: { enabledInDev: true, default: { maxAttempts: 3, minTimeoutInMs: 200, maxTimeoutInMs: 500, factor: 1, randomize: false } },
  build: {
    extensions: ca
      ? [{
          name: "build-ca",
          onBuildComplete: (context) =>
            context.addLayer({ id: "build-ca", image: { instructions: [`RUN echo ${ca} | base64 -d > /etc/ssl/build-ca.crt`, "ENV npm_config_cafile=/etc/ssl/build-ca.crt NODE_EXTRA_CA_CERTS=/etc/ssl/build-ca.crt NODE_USE_ENV_PROXY=1"] } }),
        }]
      : [],
  },
});
