import type { Environment, EnvironmentActionCall, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioActionConsequence, AutomationStudioActionDeclaration } from "../../../runtime/action-permission-requests/index.ts";
import { environmentClientHeldValues } from "../client-text/index.ts";
import { environmentQuestionTargets, environmentQuestionValues, environmentQuestionVerb } from "./question/index.ts";

/**
 * The declaration Core's permission gate reads for a lasting call: what it would
 * cause, every target in the words the model is shown, every value it is made
 * with that may be shown (`question/`), and the action as the verb. `view` is
 * the one the targets were found in, undefined only where no client has sent one:
 * without it no value is shown beside a target, since what the target keeps
 * secret is not known. The control the act
 * is known by is its first target, or, with none, the environment's own word for
 * one.
 */
export function environmentActionDeclaration(environment: Environment, call: EnvironmentActionCall, consequences: readonly AutomationStudioActionConsequence[], view: EnvironmentView | undefined): AutomationStudioActionDeclaration {
  const { targets, private: hidden } = environmentQuestionTargets(environment, call, view);
  const values = environmentQuestionValues(environment, call, { private: hidden, held: environmentClientHeldValues(environment, view === undefined ? [] : [view]) });
  const first = targets[0];
  const name = first?.name ?? environment.words.node;
  return {
    consequences,
    control: { name, ...(first === undefined || first.kind === name || first.kind === environment.words.node ? {} : { kind: first.kind }) },
    verb: environmentQuestionVerb(call.action),
    ...(targets.length === 0 ? {} : { targets }),
    ...(values.length === 0 ? {} : { values }),
    effect: "mutate"
  };
}
