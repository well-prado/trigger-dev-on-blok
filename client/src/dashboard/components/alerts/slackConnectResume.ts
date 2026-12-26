// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/slackConnectResume.ts.
import type { FlowAnswers } from "~/components/dashboard-agent/alert-creation/flow-state";

const key = (projectId: string, environmentId: string) =>
  `alerts.slackConnectResume.${projectId}.${environmentId}`;

export function saveSlackConnectResume(
  projectId: string,
  environmentId: string,
  answers: FlowAnswers,
  manual?: boolean
) {
  try {
    sessionStorage.setItem(
      key(projectId, environmentId),
      JSON.stringify(manual ? { ...answers, manual } : answers)
    );
  } catch {}
}
