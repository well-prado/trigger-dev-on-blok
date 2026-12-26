// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/dashboardPreferences.ts.
import { z } from "zod";

/** The mode the dashboard-agent chat opens in. In-chat switches (toggle, drag-to-dock)
 * are transient and don't write here; only an explicit account-settings change does. */
export const ChatOpenMode = z.enum(["floating", "rightPanel", "fullscreen"]);
export type ChatOpenMode = z.infer<typeof ChatOpenMode>;
