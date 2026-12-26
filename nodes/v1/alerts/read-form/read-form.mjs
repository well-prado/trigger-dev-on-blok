const ALERTS = { TASK_RUN: "run_failure", DEPLOYMENT_FAILURE: "deployment_failure", DEPLOYMENT_SUCCESS: "deployment_success" };
const EMAIL = /^[^\s@.]+(\.[^\s@.]+)*@[^\s@.]+(\.[^\s@.]+)+$/;

/** What each kind of channel is called, holds, and what is wrong when the field does not hold it. */
const KINDS = {
  EMAIL: (value) => ({ channel: "email", name: `Email to ${value}`, channelData: { email: value }, wrong: EMAIL.test(value) ? null : "Must be a valid email address" }),
  WEBHOOK: (value) => ({ channel: "webhook", name: `Webhook to ${URL.parse(value)?.hostname}`, channelData: { url: value }, wrong: URL.canParse(value) ? null : "Must be a valid URL" }),
  SLACK(value, integrationId) {
    const [channelId, channelName = channelId] = value.split("/");
    return { channel: "slack", name: `Slack message to ${channelName}`, channelData: { channelId, channelName, integrationId }, wrong: value.startsWith("C") ? null : "Must select a Slack channel" };
  },
};

const ENVIRONMENTS = ["DEVELOPMENT", "STAGING", "PRODUCTION", "PREVIEW"];

export default function execute({ type, channelValue, integrationId = null, alertTypes, environmentTypes }) {
  return {
    ...KINDS[type ?? "EMAIL"](channelValue, integrationId),
    alertTypes: [alertTypes ?? Object.keys(ALERTS)].flat().map((one) => ALERTS[one]),
    environmentTypes: [environmentTypes ?? ENVIRONMENTS].flat(),
    page: alertTypes ? "alerts" : "alerts/channels",
  };
}
