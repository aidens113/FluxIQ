import { formatFluxIQResourceName } from "@fluxiq/contracts/iam";

/** The id of the install's own compute resource: one install, so one fixed id. */
const IAM_COMPUTE_INSTALL_ID = "this";

/**
 * The FRN of a compute pool, host or cloud account. `owner` is `{ kind: "install" }` for the install's own
 * (the operator's server file or an install administrator; empty workspace segment) or
 * `{ kind: "workspace", workspaceId }` for a workspace's bring-your-own compute. With no `type`, the
 * install's own resource `frn:fluxiq:compute::install/this`, which an action on no specific pool, host or
 * cloud account evaluates against (listing install hosts, creating an install enrolment token). For a
 * workspace-owned action on no specific resource, use the workspace's FRN (`iamWorkspaceFrn`).
 * Throws a `TypeError` for an id the FRN grammar refuses.
 */
export function iamComputeFrn(owner: { kind: "install" } | { kind: "workspace"; workspaceId: string }, resource?: { type: "pool" | "host" | "cloud-account"; id: string }): string {
  const workspaceId = owner.kind === "install" ? null : owner.workspaceId;
  if (resource === undefined) {
    if (workspaceId !== null) throw new TypeError("A workspace's compute action on no specific resource evaluates against the workspace's FRN (iamWorkspaceFrn).");
    return formatFluxIQResourceName({ service: "compute", workspaceId: null, resourceType: "install", resourceId: IAM_COMPUTE_INSTALL_ID });
  }
  return formatFluxIQResourceName({ service: "compute", workspaceId, resourceType: resource.type, resourceId: resource.id });
}
