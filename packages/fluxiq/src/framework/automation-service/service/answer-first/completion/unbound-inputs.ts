// Advisory for declared caller inputs or run secrets not yet bound in kept steps or result processing.
// Shown on `core.result` right before completion so the model sees unbound inputs and the exact
// `amend_draft` `bind` shape without breaking WD-3 (intentional literals) or optional caller inputs.
import { FLOW_INPUT_IDENTIFIER } from "@fluxiq/contracts/fluxnode";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { isAutomationNodeParameterStateBinding } from "../../../nodes/index.ts";

export type AutomationStudioAnswerFirstUnboundInputsTarget = {
  steps: readonly AutomationStudioFlowDraftStep[];
  input: { caller?: { inputs?: Readonly<Record<string, JsonValue>> | undefined } | undefined };
  result: { processingDeclaration(): object | undefined };
};

export function automationStudioAnswerFirstUnboundInputs(
  run: AutomationStudioAnswerFirstUnboundInputsTarget
): JsonObject | undefined {
  const kept = run.steps.filter((step) => step.disposition === "kept");
  if (kept.length === 0) return undefined;

  const callerKeys = Object.keys(run.input.caller?.inputs ?? {});
  const secretKeys = Object.keys(automationStudioRunSecrets() ?? {}).filter((name) => FLOW_INPUT_IDENTIFIER.test(name));
  const declared = [...new Set([...callerKeys, ...secretKeys])];
  if (declared.length === 0) return undefined;

  const declaredSet = new Set(declared);
  const bound = new Set<string>();
  const collect = (root: unknown): void => {
    if (root === undefined || root === null) return;
    const stack: unknown[] = [root];
    const seen = new WeakSet<object>();
    while (stack.length > 0) {
      const value = stack.pop();
      if (typeof value !== "object" || value === null) continue;
      if (seen.has(value)) continue;
      seen.add(value);
      if (Array.isArray(value)) {
        for (const item of value) stack.push(item);
        continue;
      }
      const record = value as Record<string, unknown>;
      if (typeof record.$input === "string" && declaredSet.has(record.$input)) bound.add(record.$input);
      if (typeof record.$secret === "string" && declaredSet.has(record.$secret)) bound.add(record.$secret);
      const maybeBinding: unknown = value;
      if (isAutomationNodeParameterStateBinding(maybeBinding) && declaredSet.has(maybeBinding.$state.path)) {
        bound.add(maybeBinding.$state.path);
      }
      for (const child of Object.values(record)) stack.push(child);
    }
  };

  for (const step of kept) {
    collect(step.input);
    collect(step.ranWith);
    collect(step.routing);
  }
  collect(run.result.processingDeclaration());

  const unbound = declared.filter((name) => !bound.has(name));
  if (unbound.length === 0) return undefined;

  const listed = unbound.join(", ");
  const example = unbound[0]!;
  return {
    names: unbound,
    note: `Declared input${unbound.length === 1 ? "" : "s"} not yet bound in any kept step or processing filter: ${listed}. If a kept step or filter uses a run input, bind it before completing with amend_draft ({"step": <n>, "change": "bind", "input": {"<param>": {"$input": "${example}"}}}) or in processing where ({"<field>": {"$input": "${example}"}}), so later runs with different inputs use theirs instead of this run's value.`
  };
}
