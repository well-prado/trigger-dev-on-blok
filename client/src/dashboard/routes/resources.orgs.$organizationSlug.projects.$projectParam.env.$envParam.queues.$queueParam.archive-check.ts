// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.queues.$queueParam.archive-check.ts.

export type ArchiveCheckResult =
  | { archivable: true }
  | { archivable: false; reason: string; activeRuns?: number };
