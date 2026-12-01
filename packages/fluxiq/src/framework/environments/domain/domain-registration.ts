import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { DomainInputDefinition, DomainRegistration } from "../../../domains/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentOutputDefinition } from "./output-definition.ts";

/**
 * The domain an environment is: its view arrives on one state input, each
 * action is an output whose safety follows its `lasting`, and, when the
 * environment records, each action has an action-role input its recorded acts
 * arrive on, mapped to that action's output.
 */
export function environmentDomainRegistration(environment: Environment, names: EnvironmentNames): DomainRegistration {
  const actions = Object.entries(environment.actions);
  const records = Object.keys(environment.recording).length > 0;
  const view: DomainInputDefinition = { id: names.viewInput, title: environment.words.view, description: `The ${environment.words.view} a ${environment.title} client reports.`, role: "state" };
  const recorded: DomainInputDefinition[] = records ? actions.map(([name]) => ({ id: names.recorded(name), title: `Recorded ${name}`, description: `A person's recorded ${name}.`, role: "action", outputId: names.action(name) })) : [];
  return {
    manifest: {
      id: environment.id,
      title: environment.title,
      category: "environment",
      description: `${environment.title}, defined as an environment.`,
      icon: "environment",
      capabilities: [names.capability],
      inputs: [view, ...recorded],
      outputs: actions.map(([name, action]) => environmentOutputDefinition(names, name, action))
    }
  };
}
