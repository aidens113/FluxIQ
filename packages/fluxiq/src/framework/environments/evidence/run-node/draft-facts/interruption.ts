import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentMovedView } from "./moved.ts";
import { environmentShownNodes } from "./shown-nodes.ts";

type Changed = NonNullable<NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>["changed"]>;
type Toggle = NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>["toggle"];

/**
 * Whether a non-lasting call answered a covering layer that stood over the view
 * and was gone after it: no new view place, no toggle, no line that came, rose
 * or read otherwise, and the layer containing the target (along with any
 * covering indicators) cleared from the view.
 */
export function environmentDismissedInterruption(input: {
  environment: Environment;
  views: { before: EnvironmentView; after: EnvironmentView };
  target: EnvironmentNode | undefined;
  changed: Changed | undefined;
  toggle: Toggle | undefined;
}): true | undefined {
  const { environment, views, target, changed, toggle } = input;
  const withoutCovering = (view: EnvironmentView): EnvironmentView =>
    view.context?.covering === undefined
      ? view
      : { ...view, context: Object.fromEntries(Object.entries(view.context).filter(([key]) => key !== "covering")) };
  if (!target || toggle !== undefined || environmentMovedView(environment, withoutCovering(views.before), withoutCovering(views.after))) return undefined;
  if (changed?.some((entry) => entry.how === "appeared" || entry.how === "reads" || entry.how === "rose")) return undefined;
  const beforeShown = environmentShownNodes(views.before);
  const afterRefs = new Set(environmentShownNodes(views.after).map((node) => node.ref));
  if (afterRefs.has(target.ref)) return undefined;
  const coveringTargets = coveringTargetRefs(beforeShown);
  const beforeCovering = beforeShown.filter((node) => isCoveringNode(node, coveringTargets));
  const lineage = nodeLineage(views.before.nodes, target.ref) ?? [target];
  const dismissedLayers = lineage.filter((node) => isCoveringNode(node, coveringTargets));
  const hadCoveringContext = typeof views.before.context?.covering === "string" && views.before.context.covering.length > 0;
  const clearedCoveringContext = hadCoveringContext && views.after.context?.covering === undefined;
  if (dismissedLayers.length > 0 && dismissedLayers.every((layer) => !afterRefs.has(layer.ref))) return true;
  if (hadCoveringContext && beforeCovering.some((node) => !afterRefs.has(node.ref) && (coveringTargets.has(node.ref) || (typeof node.attributes.covers === "number" && node.attributes.covers > 0)))) return true;
  if (clearedCoveringContext && (coveringTargets.size === 0 || [...coveringTargets].some((ref) => !afterRefs.has(ref)))) return true;
  return undefined;
}

function coveringTargetRefs(nodes: readonly EnvironmentNode[]): Set<string> {
  const refs = new Set<string>();
  for (const node of nodes) {
    for (const key of ["coveredBy", "covered-by"] as const) {
      const value = node.attributes[key];
      if (typeof value === "string" && value.length > 0) refs.add(value);
    }
  }
  return refs;
}

function isCoveringNode(node: EnvironmentNode, coveringTargets: ReadonlySet<string>): boolean {
  if (coveringTargets.has(node.ref)) return true;
  const covers = node.attributes.covers;
  if (typeof covers === "number" && covers > 0) return true;
  return node.attributes.modal === true || node.attributes.role === "dialog" || node.attributes.role === "alertdialog";
}

function nodeLineage(nodes: readonly EnvironmentNode[], targetRef: string): EnvironmentNode[] | undefined {
  for (const node of nodes) {
    if (node.hidden === true) continue;
    if (node.ref === targetRef) return [node];
    const nested = nodeLineage(node.children ?? [], targetRef);
    if (nested) return [node, ...nested];
  }
  return undefined;
}
