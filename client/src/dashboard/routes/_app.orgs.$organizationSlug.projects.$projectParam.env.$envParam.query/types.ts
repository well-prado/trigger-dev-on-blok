// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.query/types.ts.
/**
 * Time filter configuration that can be set by the AI.
 * Used across both server and client code for AI query generation.
 */
export type AITimeFilter = {
  period?: string;
  from?: string;
  to?: string;
};
