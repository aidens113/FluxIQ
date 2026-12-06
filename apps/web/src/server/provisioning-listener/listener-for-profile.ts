import type { ServerSettingsLayer } from "fluxiq";
import type { FluxIQDeploymentSettings } from "fluxiq/platform/profile";
import { startProvisioningListenerFromEnv } from "./start-provisioning-listener-from-env";
import type { ProvisioningListenerHandle, ProvisioningListenerServices } from "./types";

/**
 * Starts the private listener only on the `service` profile and only when the
 * token file is configured in the server settings layer; any other profile
 * answers null whatever is configured. The entry then requires
 * `server.provisioning.listen` and refuses a public bind.
 */
export async function startProvisioningListenerForProfile(
  settings: Pick<FluxIQDeploymentSettings, "profile">,
  envOrServer: Readonly<Record<string, string | undefined>> | ServerSettingsLayer,
  getServices: () => Promise<ProvisioningListenerServices>,
  log: (line: string) => void
): Promise<ProvisioningListenerHandle | null> {
  if (settings.profile !== "service") return null;
  return startProvisioningListenerFromEnv(envOrServer, getServices, { log });
}
