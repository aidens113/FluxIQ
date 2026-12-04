// How many steps a Flow may give one pass of a Repeat, where the runtime reads
// the number (`engine/automation/progress/frame-progress.ts`): the Repeat node's
// `maxStepsPerIteration`. A number past the bound is refused in plain words
// where the document is saved, imported, patched or compiled (t1131 N1). What is
// not a number is no declaration, and is left to the checks that own it.

import { AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS, repeatNode } from "../../../components/automation/control-flow/index.ts";
import type { AutomationStudioFlowNode } from "../graph/index.ts";
import { addIssue, type AutomationStudioValidationIssue } from "./issue.ts";

/** The document as its steps per pass are read: a Flow, or a graph on its own. */
type StepsPerPassDeclarations = { nodes: readonly Pick<AutomationStudioFlowNode, "id" | "definitionId" | "label" | "parameterValues">[] };

/** Adds an error for every Repeat that gives one pass more steps than a pass may be given. */
export function validateDeclaredStepsPerPass(document: StepsPerPassDeclarations, issues: AutomationStudioValidationIssue[]): void {
  for (const [index, node] of document.nodes.entries()) {
    const written = node.parameterValues?.maxStepsPerIteration;
    if (node.definitionId !== repeatNode.id || typeof written !== "number" || written <= AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS) continue;
    const most = AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS.toLocaleString("en-US");
    addIssue(issues, "error", "flow.too_many_steps_per_pass", `Step "${node.label?.trim() || node.id}" gives each pass too many steps. One pass of a repeat can be given at most ${most} steps, and a pass that gets somewhere needs none given.`, `nodes.${index}.parameterValues.maxStepsPerIteration`);
  }
}
