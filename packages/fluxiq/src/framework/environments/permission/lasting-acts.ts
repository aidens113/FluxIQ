import type { Environment, EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import { FLUXNODE_ACT_CLASSES, type FluxNodeActClass } from "@fluxiq/contracts/fluxnode";
import { EnvironmentInvalidLastingActError } from "./invalid-lasting-act-error.ts";

/**
 * What one call would lastingly do: the action's own `lasting`, which holds
 * whatever it targets, and what the environment's `lastingAct` says of this
 * call (a tap on "Send" is a send). Empty when neither says anything:
 * `undefined` and `null` both mean nothing lasting, as a host bridge may
 * answer either.
 *
 * Fails closed: any other answer that is not one of Core's act classes, or a
 * `lastingAct` that throws, means what the call does is unknown, so this
 * throws an `EnvironmentInvalidLastingActError` and the call is never run.
 */
export function environmentLastingActs(environment: Environment, call: EnvironmentActionCall): FluxNodeActClass[] {
  const own = environment.actions[call.action]?.lasting;
  let perCall: unknown;
  try {
    perCall = environment.lastingAct?.(call);
  } catch {
    throw new EnvironmentInvalidLastingActError(`lastingAct of ${environment.id} threw for ${call.action}, so what the call does is unknown.`);
  }
  const acts = [own, perCall].filter((act) => act !== undefined && act !== null);
  for (const act of acts) {
    if (!(FLUXNODE_ACT_CLASSES as readonly unknown[]).includes(act)) {
      throw new EnvironmentInvalidLastingActError(`${environment.id} gave ${call.action} the act class ${JSON.stringify(act)}; use one of ${FLUXNODE_ACT_CLASSES.join(", ")}.`);
    }
  }
  return [...new Set(acts as FluxNodeActClass[])];
}
