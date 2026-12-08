import { resolveFluxIQDeploymentSettings } from "fluxiq/platform/profile";
import { buildDiscoveryDocument } from "../../api/discovery";
import type { PanelPage } from "../../../features/panel-shell/context";

/**
 * The hosted pages this deployment has on: "cloud" when the discovery document says
 * `cloudEnvironments === true` (absent or anything else is off), "billing" on the service profile.
 * Unreadable deployment settings throw: the request middleware has already refused such a request.
 */
export function hostedPagesOn(env: Readonly<Record<string, string | undefined>>): readonly PanelPage[] {
  const on: PanelPage[] = [];
  const discovery = buildDiscoveryDocument(env);
  const document = discovery.ok ? (discovery.document as { cloudEnvironments?: unknown } | null) : null;
  if (document?.cloudEnvironments === true) on.push("cloud");
  if (resolveFluxIQDeploymentSettings(env).profile === "service") on.push("billing");
  return on;
}
