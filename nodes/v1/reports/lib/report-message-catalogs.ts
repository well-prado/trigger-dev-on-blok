import { healthMessages } from "./health/health-messages.ts";
import { type ReportMessages } from "./report-messages.ts";

export const REPORT_MESSAGE_CATALOGS: Record<string, ReportMessages> = {
  health: healthMessages,
};
