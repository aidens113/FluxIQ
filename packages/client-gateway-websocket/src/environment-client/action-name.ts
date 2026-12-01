import type { Environment } from "@fluxiq/contracts/environment-nodes";

/** The declared action an `actionType` of the form `<environment>.<action>` names, or nothing. */
export function environmentActionName(environment: Environment, actionType: string): string | undefined {
  const prefix = `${environment.id}.`;
  if (!actionType.startsWith(prefix)) return undefined;
  const name = actionType.slice(prefix.length);
  return Object.hasOwn(environment.actions, name) ? name : undefined;
}
