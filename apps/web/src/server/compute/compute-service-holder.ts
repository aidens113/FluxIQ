import type { ComputeService } from "fluxiq/platform";

let current: ComputeService | null = null;

/**
 * The panel's compute management service, or null when this server runs no compute
 * (`server.environments.driver` is not `compute`); the management routes answer 404 then.
 * The compute composition installs it at start (`installComputeService`).
 */
export function getComputeService(): ComputeService | null {
  return current;
}

/** Installs (or, with null, removes) the service the management routes use. Only the compute composition calls it. */
export function installComputeService(service: ComputeService | null): void {
  current = service;
}
