import type { EnvironmentAction } from "@fluxiq/contracts/environment-nodes";

type ActionUnsettledCapability = EnvironmentAction & {
  allowUnsettled?: boolean;
  category?: string;
};

/**
 * Whether an action is exempt from requiring a settled view before running.
 * Wait actions exist to wait while an environment transitions or settles, so
 * explicit `allowUnsettled` / `category: "wait"` capabilities or non-lasting
 * `wait` / `wait_*` view-waiting actions run even while `!view.settled`.
 */
export function environmentAllowsUnsettled(actionName: string, action: EnvironmentAction): boolean {
  const capability = action as ActionUnsettledCapability;
  if (typeof capability.allowUnsettled === "boolean") return capability.allowUnsettled;
  if (capability.category === "wait") return true;
  if (action.lasting !== undefined || action.consequences !== undefined || action.returns === "data") return false;
  return actionName === "wait" || actionName.startsWith("wait_");
}
