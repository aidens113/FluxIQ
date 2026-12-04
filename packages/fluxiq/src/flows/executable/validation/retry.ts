// How many attempts a Flow may declare for a step, wherever the runtime reads a
// declaration (`engine/automation/retry-policy.ts`): a node's `retry` parameter
// or metadata, a Flow's `retry` metadata, and a Retry node's `attempts`. A number
// past the bound is refused in plain words where the document is saved, imported
// or authored (t1131 H-1). What is not a number is no declaration, and is left
// to the checks that own it.

import type { JsonValue } from "../../../core/index.ts";
import { AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS, retryNode } from "../../../components/automation/timing/index.ts";
import type { AutomationStudioFlowNode } from "../graph/index.ts";
import { addIssue, type AutomationStudioValidationIssue } from "./issue.ts";

/** The document as its retry declarations are read: a Flow, or a graph on its own. */
type RetryDeclarations = {
  nodes: readonly Pick<AutomationStudioFlowNode, "id" | "definitionId" | "label" | "parameterValues" | "metadata">[];
  metadata?: { [key: string]: JsonValue } | undefined;
};

/** Adds an error for every declaration of more attempts than a step may have. */
export function validateDeclaredRetries(document: RetryDeclarations, issues: AutomationStudioValidationIssue[]): void {
  const check = (who: string, value: JsonValue | undefined, path: string): void => {
    if (typeof value !== "number" || value <= AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS) return;
    addIssue(issues, "error", "flow.too_many_attempts", `${who} asks for too many attempts. A step can be tried at most ${AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS} times, the first try included.`, path);
  };
  const policy = (who: string, declared: JsonValue | undefined, path: string): void => {
    if (!declared || typeof declared !== "object" || Array.isArray(declared)) return;
    check(who, declared.maxAttempts, `${path}.maxAttempts`);
    check(who, declared.attempts, `${path}.attempts`);
  };
  policy("This Flow", document.metadata?.retry, "metadata.retry");
  for (const [index, node] of document.nodes.entries()) {
    const who = `Step "${node.label?.trim() || node.id}"`;
    const path = `nodes.${index}`;
    policy(who, node.parameterValues?.retry, `${path}.parameterValues.retry`);
    policy(who, node.metadata?.retry, `${path}.metadata.retry`);
    if (node.definitionId === retryNode.id) check(who, node.parameterValues?.attempts, `${path}.parameterValues.attempts`);
  }
}
