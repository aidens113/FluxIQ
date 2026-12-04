import { CORE_SHOW_MORE_TOOL_ID } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentChangedLines } from "./changed-lines.ts";
import { environmentChosen } from "./chosen.ts";
import { ENVIRONMENT_MOST_DRAFT_FACTS } from "./most.ts";
import type { EnvironmentDraftFactsCall } from "./of-call.ts";

/**
 * What a call's step does not keep of what the call did, in words for the model
 * beside the view it left: how many there were, how many are kept, and where the
 * rest is seen. Nothing where the step keeps all of it.
 */
export function environmentDraftFactsLeftOut(call: Pick<EnvironmentDraftFactsCall, "environment" | "nodes" | "views" | "effect">): string | undefined {
  if (call.effect === "observe") return undefined;
  const { environment, views } = call;
  const { view } = environment.words;
  const most = ENVIRONMENT_MOST_DRAFT_FACTS;
  const changed = environmentChangedLines(environment, views, Object.values(call.nodes))?.length ?? 0;
  const chosen = environmentChosen.standing(environment, views.before)?.length ?? 0;
  const said = [
    ...(changed > most ? [`This call changed ${changed} lines of the ${view}; its step keeps ${most} of them, what rose or reads otherwise first.`] : []),
    ...(chosen > most ? [`${chosen} stood chosen in the ${view} as this call found it; its step keeps the first ${most}.`] : [])
  ];
  if (said.length === 0) return undefined;
  return `${said.join(" ")} Those that still stand are all in the ${view} above; where it collapses like lines, ${CORE_SHOW_MORE_TOOL_ID} shows them.`;
}
