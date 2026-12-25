// Maps logical router roles (`assistant`, `builder`, `judge`, `teacher`, `goal_compiler`) to routing hints.

import type {
  ModelPaidPolicy,
  ModelProviderId,
  ModelRouterRole,
  ModelRouterSettings
} from "@fluxiq/contracts/platform";

export type ResolvedRoleRouting = {
  requestedModel: string | undefined;
  providerHint: ModelProviderId | undefined;
  paidPolicy: ModelPaidPolicy;
  stickyKey: string;
};

export function resolveRoleRouting(
  role: ModelRouterRole | undefined,
  settings: ModelRouterSettings,
  explicit: {
    model?: string | undefined;
    providerHint?: ModelProviderId | undefined;
    paidPolicyOverride?: ModelPaidPolicy | undefined;
    stickyKey?: string | undefined;
  }
): ResolvedRoleRouting {
  const assignment = role ? settings.roleRoutes[role] : undefined;
  const assignedModel = assignment?.endpointId ?? (assignment?.provider && assignment?.model ? `${assignment.provider}/${assignment.model}` : assignment?.model);
  return {
    requestedModel: explicit.model ?? assignedModel,
    providerHint: explicit.providerHint ?? assignment?.provider,
    paidPolicy: explicit.paidPolicyOverride ?? assignment?.paidPolicy ?? settings.paidPolicy,
    stickyKey: explicit.stickyKey ?? (role ? `role:${role}` : "default")
  };
}
