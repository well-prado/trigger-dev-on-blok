// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/alertChannelsResourcePath.ts.
export function alertChannelsResourcePath(
  projectId: string,
  withForm = false,
  environmentId?: string
) {
  return `/resources/alerts/channels?projectId=${projectId}${withForm ? "&form=1" : ""}${
    environmentId ? `&environmentId=${environmentId}` : ""
  }`;
}
