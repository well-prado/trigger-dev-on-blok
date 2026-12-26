// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.$runParam.status.ts.

// Run start/finish probe polled by the trace viewer's live tail backstop.
export type RunStatusData = {
  isFinished: boolean;
  startedAt: string | null;
  completedAt: string | null;
};
