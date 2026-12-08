import { AUTOMATION_STUDIO_BROWSER_BLOCKED_LEGACY_ENDPOINTS } from "./blocked-legacy-endpoints";

const blockedLegacyEndpoints = new Set<string>(AUTOMATION_STUDIO_BROWSER_BLOCKED_LEGACY_ENDPOINTS);

/** Refuses, before any request leaves the panel, an Automation Studio endpoint the browser may no longer call. */
export function assertAutomationStudioBrowserEndpointAllowed(endpoint: string): void {
  if (blockedLegacyEndpoints.has(endpoint)) {
    throw new Error(`Automation Studio browser endpoint ${endpoint} is retired for v2 cutover; use bounded v2 list/detail/mutation APIs.`);
  }
}
