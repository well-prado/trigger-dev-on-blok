// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks.endpoints.$endpointParam.send.ts.

export type WebhookSendResult =
  | {
      success: true;
      httpStatus: number;
      deliveryId?: string;
      deduplicated?: boolean;
      handshake?: boolean;
      responseBody: string;
    }
  | {
      success: false;
      error: string;
      notSignable?: boolean;
      /** The status the public ingress would have answered, when the outcome maps to one. */
      httpStatus?: number;
      responseBody?: string;
    };
