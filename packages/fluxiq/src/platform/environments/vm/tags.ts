/**
 * The tags every machine of an environment carries. `inspect`, `release` and
 * `viewerAddress` find a machine by its deployment and environment tags; the
 * account and workspace tags must match the environment's too, or the
 * machine is `partial`.
 */
export const VM_ENVIRONMENT_TAGS = Object.freeze({
  environment: "fluxiq:environment",
  account: "fluxiq:account",
  workspace: "fluxiq:workspace",
  managedBy: "fluxiq:managed-by"
});
