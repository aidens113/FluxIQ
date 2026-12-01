import type { Environment, EnvironmentActions } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "./rules.ts";

/** The identity rules of a defined environment. */
export function environmentNodeRules<A extends EnvironmentActions>(environment: Environment<A>): EnvironmentNodeRules {
  return { environmentId: environment.id, attributes: environment.attributes, identity: environment.identity };
}
