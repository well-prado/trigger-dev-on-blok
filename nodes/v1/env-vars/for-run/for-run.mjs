// The limits the official server gives its runs when none is configured.
const LIMITS = {
  TRIGGER_OTEL_SPAN_ATTRIBUTE_COUNT_LIMIT: "1024",
  TRIGGER_OTEL_LOG_ATTRIBUTE_COUNT_LIMIT: "1024",
  TRIGGER_OTEL_SPAN_ATTRIBUTE_VALUE_LENGTH_LIMIT: "131072",
  TRIGGER_OTEL_LOG_ATTRIBUTE_VALUE_LENGTH_LIMIT: "131072",
  TRIGGER_OTEL_SPAN_EVENT_COUNT_LIMIT: "10",
  TRIGGER_OTEL_LINK_COUNT_LIMIT: "2",
  TRIGGER_OTEL_ATTRIBUTE_PER_LINK_COUNT_LIMIT: "10",
  TRIGGER_OTEL_ATTRIBUTE_PER_EVENT_COUNT_LIMIT: "10",
  TRIGGER_WAIT_UNTIL_TIMEOUT_MS: "600000",
};

export default function execute({ environmentType, organizationId, secretKey, authorization, forBuild, appUrl, branchName, variables, opened }) {
  const development = environmentType === "DEVELOPMENT";
  // A caller gets back the key it came with: one made for a deploy must not reveal the environment's own.
  const key = authorization?.replace(/^Bearer\s+/i, "") ?? secretKey;
  const own = variables
    // A deployed run gets them all here: its worker takes out what only builds may read.
    .map(({ name, inRuns, inBuilds }, i) => ({ name: name === "OTEL_RESOURCE_ATTRIBUTES" ? "CUSTOM_OTEL_RESOURCE_ATTRIBUTES" : name, inRuns, inBuilds, value: opened[i]?.plaintext ?? "" }))
    .filter(({ inRuns, inBuilds }) => (forBuild ? inBuilds : inRuns || !development))
    .map(({ name, value }) => [name, value]);
  const otel = `${appUrl}/otel`;
  return {
    variables: {
      TRIGGER_REALTIME_STREAM_VERSION: "v1",
      TRIGGER_DASHBOARD_URL: appUrl,
      ...(development ? { OTEL_EXPORTER_OTLP_ENDPOINT: otel, TRIGGER_OTEL_EXPORTER_OTLP_ENDPOINT: otel } : {}),
      ...Object.fromEntries(own),
      ...LIMITS,
      ...(development ? {} : { TRIGGER_RUNTIME_WAIT_THRESHOLD_IN_MS: "30000", TRIGGER_ORG_ID: organizationId }),
      ...(branchName ? { TRIGGER_PREVIEW_BRANCH: branchName } : {}),
      TRIGGER_API_URL: appUrl,
      TRIGGER_STREAM_URL: appUrl,
      // The CLI already holds the key of a development environment, so it is not sent there.
      ...(development ? {} : { TRIGGER_SECRET_KEY: key }),
    },
  };
}
