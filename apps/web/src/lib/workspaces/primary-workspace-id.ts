import { activeServerSettings, serverSetting, type ServerSettingsLayer } from "fluxiq";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The primary workspace's id: the web server's own instance, the one every
 * account belongs to while provisioning is single-tenancy.
 * `server.workspaces.primaryId` from the server settings layer when set, else
 * `workspace-main`.
 */
export function primaryWorkspaceId(
  envOrServer: Env | ServerSettingsLayer = process.env,
  explicitServer?: ServerSettingsLayer
): string {
  return serverSetting<string>("server.workspaces.primaryId", activeServerSettings(envOrServer, explicitServer))?.trim() || "workspace-main";
}
