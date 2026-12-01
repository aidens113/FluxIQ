import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { environmentActionName } from "../action-name.ts";

/**
 * Whether a command may make a lasting change, for the record kept while it
 * is in flight. Read the safe way: an action is lasting when it says so, and
 * also whenever the environment decides lasting per call (`lastingAct`),
 * because that needs the nodes the call names and this record is written
 * before anything is looked up. An action the environment never declared is
 * refused before anything acts, so it changes nothing.
 */
export function environmentCommandCommits(environment: Environment, actionType: string): boolean {
  const name = environmentActionName(environment, actionType);
  if (name === undefined) return false;
  return environment.actions[name]?.lasting !== undefined || environment.lastingAct !== undefined;
}
