import type { EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";

/** What one call of an environment's node says it was, for the draft: the node, the call as the model may be shown it again, and the step as the Flow keeps it. */
export type EnvironmentNodeStatement = { actionId: string; input: JsonObject; ranWith: JsonObject; effect: "observe" | "mutate" };

/**
 * The draft statement of a `core.run_node` call, in Core's own shape, so the
 * framework writes it into the Flow as it writes any library step
 * (`runtime/llm/node-tools/draft-step.ts`): `input` is the call with the ids
 * the model named, which a rerun names the targets by again; `ranWith` is what
 * the Flow keeps, each target as its identity record and never an id or a ref,
 * and both carry the consequences the call was gated on, so the step declares
 * exactly what was asked. A data action with nothing lasting only observes.
 */
export function environmentNodeStatement(input: { call: EnvironmentNodeCall; action: EnvironmentAction; shownParams: JsonObject; savedParams: JsonObject; consequences: readonly AutomationStudioActionConsequence[] }): EnvironmentNodeStatement {
  const { call, action, consequences } = input;
  return {
    actionId: call.node,
    input: { node: call.node, parameters: input.shownParams, consequences: [...consequences] },
    ranWith: { node: call.node, parameters: input.savedParams, consequences: [...consequences] },
    effect: action.returns === "data" && consequences.length === 0 ? "observe" : "mutate"
  };
}
