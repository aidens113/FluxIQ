import type { Environment } from "@fluxiq/contracts/environment-nodes";

/**
 * Every id Core's plumbing gives one environment, derived from its own id so
 * nothing else has to be named. An action's output id and its native node id
 * are one string, `<environment>.<action>`, the node the model runs through
 * Core's `core.run_node`, so a step the model took, a step a person recorded
 * and a step a Flow replays all name the same thing.
 */
export type EnvironmentNames = {
  domainId: string;
  /** The state input every view arrives on, `<id>.view`. */
  viewInput: string;
  /** The capability every action declares. */
  capability: string;
  packageId: string;
  packageVersion: string;
  mapperId: string;
  adapterId: string;
  /** `<id>.<action>`: the output and the native node `core.run_node` names. */
  action(name: string): string;
  /** The action-role input a recorded act of `name` arrives on. */
  recorded(name: string): string;
  /** The action name an output id names, or nothing when it is not one of this environment's. */
  actionOf(outputId: string): string | undefined;
};

export function environmentNames(environment: Environment): EnvironmentNames {
  const id = environment.id;
  const prefix = `${id}.`;
  return Object.freeze({
    domainId: id,
    viewInput: `${id}.view`,
    capability: `${id}.actions`,
    packageId: `${id}.environment`,
    packageVersion: "1.0.0",
    mapperId: `${id}.recording`,
    adapterId: `${id}.environment`,
    action: (name: string) => `${prefix}${name}`,
    recorded: (name: string) => `${id}.recorded.${name}`,
    actionOf: (outputId: string) => {
      if (!outputId.startsWith(prefix)) return undefined;
      const name = outputId.slice(prefix.length);
      return Object.hasOwn(environment.actions, name) ? name : undefined;
    }
  });
}
