import { defineIamPredefinedPolicy } from "./define-predefined-policy.ts";
import { IAM_INSTALL_COMPUTE_PATTERN } from "./install-compute-pattern.ts";
import { IAM_WORKSPACE_PATTERNS } from "./workspace-patterns.ts";

/**
 * `FluxIQOwnerFullAccess`: the single owner's implicit everything, as a
 * policy. One unconditional `Allow *` on the workspace's content and on the
 * workspace's own FRN.
 *
 * - The workspace FRN is listed because the content pattern does not match it
 *   (t788-A); without it the owner could not create or list at top level.
 * - The statement has no `Condition`, `Action` lists `*` and `Resource` lists
 *   the content pattern, so `isIamFullAccessStatement` holds and a set with no
 *   `Deny` takes the full-access fast path: list endpoints skip per-item
 *   checks and local performance does not change. The fast path covers the
 *   workspace FRN too, since this grant matches it.
 * - `Resource` is not `*`: the owner reaches nothing outside the workspace
 *   (no `platform` accounts, no platform-level operator programs), except:
 * - `OwnerInstallCompute`: `compute:*` on the install's own compute, as
 *   `FluxIQAdministratorAccess` grants it, so the owner of a one-workspace
 *   install administers its compute hosts. The hosted guardrail denies it to
 *   every tenant. The fast path is unchanged: it covers only resources inside
 *   the workspace, and this statement is decided in full.
 */
export const IAM_OWNER_FULL_ACCESS = defineIamPredefinedPolicy("FluxIQOwnerFullAccess", "v1", [
  { Sid: "OwnerFullAccess", Effect: "Allow", Action: "*", Resource: [IAM_WORKSPACE_PATTERNS.content, IAM_WORKSPACE_PATTERNS.workspace] },
  { Sid: "OwnerInstallCompute", Effect: "Allow", Action: "compute:*", Resource: IAM_INSTALL_COMPUTE_PATTERN }
]);
