import { environmentNodeParamSites } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentChangedLines } from "./changed-lines.ts";
import { environmentChosen } from "./chosen.ts";
import { environmentDismissedInterruption } from "./interruption.ts";
import { environmentLine } from "./line.ts";
import type { EnvironmentDraftFactsCall } from "./of-call.ts";

/** What a call's two views say of it, as Core's draft statement carries it. */
export type EnvironmentDraftFacts = Pick<NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>, "control" | "changed" | "toggle" | "chosen" | "interruption">;

/**
 * The facts of one call, from the view it found and the one it left, both
 * without what changes by itself, and the nodes it was on. Everything is in the
 * words the view shows, screened as the view's are; Core carries each only where
 * the call's own evidence shows it. A call that only observes says which node it
 * was on, and nothing else. Every line it changed and every option that stood
 * chosen is kept: Core's statement reads them all (`runtime/llm/draft-statement/`).
 */
export function environmentDraftFacts(input: EnvironmentDraftFactsCall): EnvironmentDraftFacts {
  const { environment, views, nodes } = input;
  const first = environmentNodeParamSites(input.action, input.shownParams).find(({ path }) => nodes[path] !== undefined);
  const target = first === undefined ? undefined : nodes[first.path];
  const control = target === undefined ? undefined : environmentLine.label(environment, target);
  const said: EnvironmentDraftFacts = control === undefined ? {} : { control };
  if (input.effect === "observe") return said;
  const changed = environmentChangedLines(environment, views, Object.values(nodes));
  const toggle = environmentChosen.toggle(environment, views, target, typeof first?.value === "string" ? first.value : undefined);
  const chosen = environmentChosen.standing(environment, views.before);
  const interruption = environmentDismissedInterruption({ environment, views, target, changed, toggle });
  return { ...said, ...(changed === undefined ? {} : { changed }), ...(toggle === undefined ? {} : { toggle }), ...(chosen === undefined ? {} : { chosen }), ...(interruption ? { interruption } : {}) };
}
