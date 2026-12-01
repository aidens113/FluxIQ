import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeScope } from "@fluxiq/contracts/fluxnode";

/**
 * Whether a FluxNode's scope lets it run on this view of the environment. A
 * scope that restricts where it may run (any list beside `acts`) runs only on
 * an environment that declares `scope.allows`, and only where that says yes;
 * an environment that cannot judge a restriction refuses it. A scope that only
 * grants acts is allowed anywhere. Fails closed when `allows` throws.
 */
export function environmentScopeAllows(environment: Environment, view: EnvironmentView, scope: FluxNodeScope): boolean {
  const restricted = Object.entries(scope).some(([key, value]) => key !== "acts" && value !== undefined);
  if (!restricted) return true;
  const allows = environment.scope?.allows;
  if (allows === undefined) return false;
  try {
    return allows(view, scope) === true;
  } catch {
    return false;
  }
}
