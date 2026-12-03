import type { Environment, EnvironmentAction, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import { environmentDraftFacts, type EnvironmentDraftFacts } from "./draft-facts/index.ts";

type ReadFacts = Pick<NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>, "reads" | "conditions">;

/** What one call of an environment's node says it was, for the draft: the node, the call as the model may be shown it again, the step as the Flow keeps it, and what the call did, as Core's draft statement carries it. */
export type EnvironmentNodeStatement = { actionId: string; input: JsonObject; ranWith: JsonObject; effect: "observe" | "mutate"; replay?: Record<never, never> } & EnvironmentDraftFacts & ReadFacts;

/**
 * The draft statement of a `core.run_node` call, in Core's own shape, so the
 * framework writes it into the Flow as it writes any library step
 * (`runtime/llm/node-tools/draft-step.ts`): `input` is the call with the ids
 * the model named, which a rerun names the targets by again; `ranWith` is what
 * the Flow keeps, each target as its identity record and never an id or a ref,
 * and both carry the consequences the call was gated on, so the step declares
 * exactly what was asked. A data action with nothing lasting only observes.
 *
 * A call that ran gives its two views (without what changes by itself), with
 * the environment and the nodes it was on, and the statement says what it did
 * (`environmentDraftFacts`) and that it can be run again with nothing to put back
 * (`replay`); a written step did nothing and gives neither. A read
 * gives `data`, what its answer says for the draft. What a step did to the view,
 * as routing reads it, is no part of a statement: Core signs it from the route
 * states the call reports.
 */
export function environmentNodeStatement(input: {
  call: EnvironmentNodeCall;
  action: EnvironmentAction;
  shownParams: JsonObject;
  savedParams: JsonObject;
  consequences: readonly AutomationStudioActionConsequence[];
  data?: ReadFacts;
} & ({ views?: undefined } | { views: { before: EnvironmentView; after: EnvironmentView }; environment: Environment; nodes: Readonly<Record<string, EnvironmentNode>> })): EnvironmentNodeStatement {
  const { call, action, consequences } = input;
  const effect = action.returns === "data" && consequences.length === 0 ? "observe" as const : "mutate" as const;
  return {
    actionId: call.node,
    input: { node: call.node, parameters: input.shownParams, consequences: [...consequences] },
    ranWith: { node: call.node, parameters: input.savedParams, consequences: [...consequences] },
    effect,
    ...(input.views === undefined ? {} : { replay: {}, ...environmentDraftFacts({ environment: input.environment, action, shownParams: input.shownParams, nodes: input.nodes, views: input.views, effect }) }),
    ...(effect === "observe" ? input.data ?? {} : {})
  };
}
