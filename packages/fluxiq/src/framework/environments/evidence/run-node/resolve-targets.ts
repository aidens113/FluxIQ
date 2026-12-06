import { environmentNodeParamSites, type EnvironmentAction, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentNamedTarget } from "../named-target.ts";
import { environmentRefusal } from "../refusal.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import { environmentChangedRefusal } from "./changed-refusal.ts";

/** A live call's targets by path (`target`, `columns.0.node`), or why one of them cannot be acted on. */
export type EnvironmentCallTargets = { ok: true; nodes: Record<string, EnvironmentNode> } | { ok: false; refusal: AutomationStudioLlmEvidenceToolExecutionResult };

/** Every node id of a live call, at the top level or below it, against `view`. A value that is not an id is refused; a node that changed is refused with `view` shown. */
export function resolveEnvironmentCallTargets(context: EnvironmentCallContext, scope: { projectId: string; flowId: string }, action: EnvironmentAction, call: EnvironmentNodeCall, params: JsonObject, view: EnvironmentView): EnvironmentCallTargets {
  const nodes: Record<string, EnvironmentNode> = {};
  for (const { path, value, above } of environmentNodeParamSites(action, params)) {
    if (above || typeof value !== "string") return { ok: false, refusal: environmentRefusal("environment.target_unsaved", `Parameter ${path} takes an id shown in the current ${context.environment.words.view}.`, { parameter: path }) };
    const named = environmentNamedTarget(context, scope, view, value, call.actionName);
    if (named.ok) {
      nodes[path] = named.node;
      continue;
    }
    if (named.code === "environment.node.changed") return { ok: false, refusal: environmentChangedRefusal(context, scope, view, path, value) };
    const rendering = context.views.present(scope, view);
    return { ok: false, refusal: environmentRefusal(named.code, named.message, { parameter: path, view: rendering.text, settled: rendering.settled }) };
  }
  return { ok: true, nodes };
}
