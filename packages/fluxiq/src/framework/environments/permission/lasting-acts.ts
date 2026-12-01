import type { Environment, EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeActClass } from "@fluxiq/contracts/fluxnode";

/**
 * What one call would lastingly do: the action's own `lasting`, which holds
 * whatever it targets, and what the environment's `lastingAct` says of this
 * call (a tap on "Send" is a send). Empty when neither says anything.
 */
export function environmentLastingActs(environment: Environment, call: EnvironmentActionCall): FluxNodeActClass[] {
  const own = environment.actions[call.action]?.lasting;
  const perCall = environment.lastingAct?.(call);
  return [...new Set([own, perCall].filter((act): act is FluxNodeActClass => act !== undefined))];
}
