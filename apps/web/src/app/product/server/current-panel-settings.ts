import { resolvePanelSettings, serverPanelSettings, type PanelSettings } from "fluxiq/settings";
import { cookies } from "next/headers";
import { workspaceFluxIQ } from "../../../lib/workspaces";

/**
 * The panel's settings for this request, over the standing order, lowest first: Core's default, the self-hoster's
 * settings file, the workspace of the signed-in person. With no signed-in workspace (the sign-in page, a request
 * outside a session) there is no workspace layer, and the file and the defaults stand. Server only, inside a
 * request: a workspace that cannot be read is an error, never quietly the file's values.
 */
export async function currentPanelSettings(): Promise<PanelSettings> {
  const lease = await workspaceFluxIQ({ cookies: await cookies() });
  if (!lease) return serverPanelSettings(process.env);
  try {
    const { settings } = lease.fluxiq.programs;
    return resolvePanelSettings({ server: settings.server(), workspace: await settings.workspace() });
  } finally {
    lease.release();
  }
}
