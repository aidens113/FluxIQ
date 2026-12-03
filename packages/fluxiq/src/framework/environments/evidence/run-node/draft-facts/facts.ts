import { environmentNodeParamSites, type Environment, type EnvironmentAction, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentChangedLines } from "./changed-lines.ts";
import { environmentChosen } from "./chosen.ts";
import { environmentLine } from "./line.ts";

/** What a call's two views say of it, as Core's draft statement carries it. */
export type EnvironmentDraftFacts = Pick<NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>, "control" | "changed" | "toggle" | "chosen">;

/**
 * The facts of one call, from the view it found and the one it left, both
 * without what changes by itself, and the nodes it was on. Everything is in the
 * words the view shows, screened as the view's are; Core carries each only where
 * the call's own evidence shows it. A call that only observes says which node it
 * was on, and nothing else.
 */
export function environmentDraftFacts(input: { environment: Environment; action: EnvironmentAction; shownParams: JsonObject; nodes: Readonly<Record<string, EnvironmentNode>>; views: { before: EnvironmentView; after: EnvironmentView }; effect: "observe" | "mutate" }): EnvironmentDraftFacts {
  const { environment, views, nodes } = input;
  const first = environmentNodeParamSites(input.action, input.shownParams).find(({ path }) => nodes[path] !== undefined);
  const target = first === undefined ? undefined : nodes[first.path];
  const control = target === undefined ? undefined : environmentLine.label(environment, target);
  const said: EnvironmentDraftFacts = control === undefined ? {} : { control };
  if (input.effect === "observe") return said;
  const changed = environmentChangedLines(environment, views, Object.values(nodes));
  const toggle = environmentChosen.toggle(environment, views, target, typeof first?.value === "string" ? first.value : undefined);
  const chosen = environmentChosen.standing(environment, views.before);
  return { ...said, ...(changed === undefined ? {} : { changed }), ...(toggle === undefined ? {} : { toggle }), ...(chosen === undefined ? {} : { chosen }) };
}
