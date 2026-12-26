// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks.samples.ts.

export type WebhookSampleMeta = {
  provider: string;
  providerLabel?: string;
  presetId?: string;
  eventType: string;
  name: string;
  description?: string;
};

/** Provider metadata joined from the registry, for the producer pane. */
export type WebhookProviderMeta = {
  id: string;
  label: string;
  category?: string;
  categoryLabel?: string;
  docsUrl?: string;
  /** Set when the provider maps to a verifier preset (i.e. round-trippable / first-class). */
  preset?: string;
  eventCount: number;
};
