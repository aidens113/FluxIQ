import type { EnvironmentNode, EnvironmentNodeAttributes, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { buildEnvironmentViewEntries } from "./build-entries.ts";
import { environmentViewContextLines } from "./context-lines.ts";
import { ENVIRONMENT_VIEW_DEFAULT_TOKEN_ALLOWANCE } from "./default-token-allowance.ts";
import { estimateEnvironmentViewTokens } from "./estimate-text.ts";
import { fitEnvironmentPlan } from "./fit.ts";
import { layoutEnvironmentPlan } from "./layout.ts";
import type { EnvironmentViewLine } from "./line.ts";
import { environmentViewLineBytes, planEnvironmentEntries } from "./plan/index.ts";
import { environmentNodeIdsByRef, type EnvironmentNodeIdOfRef } from "./references/index.ts";
import type { EnvironmentViewRendering } from "./rendering.ts";

const UNSETTLED_LINE: EnvironmentViewLine = { key: "settled", text: "The environment is still changing; this view may be out of date." };

/**
 * Renders a view as the text the model reads: the view's `context` as
 * `name: value` lines first, then an id on every shown node, each showing only
 * the shown attributes (all declared attributes except `showToModel: false` and node secrets) plus its actions, every shown value
 * screened for credential and card-number shapes. Lists are shown whole while
 * the estimate fits the allowance; past it the longest runs of similar entries
 * collapse first, to their first entries and a line with the counts
 * (`fitEnvironmentPlan`).
 *
 * Nodes marked hidden, with everything beneath them, are left out, and never
 * change what the rest of the view shows.
 */
export function renderEnvironmentView(view: EnvironmentView, ids: ReadonlyMap<EnvironmentNode, string>, options: { attributes: EnvironmentNodeAttributes; tokenAllowance?: number; idOfRef?: EnvironmentNodeIdOfRef }): EnvironmentViewRendering {
  const allowance = options.tokenAllowance ?? ENVIRONMENT_VIEW_DEFAULT_TOKEN_ALLOWANCE;
  if (!Number.isSafeInteger(allowance) || allowance < 1) throw new Error("The environment view token allowance must be a positive integer.");
  const { attributes } = options;
  const idOfRef = options.idOfRef ?? environmentNodeIdsByRef(ids);
  const head = [...(view.settled ? [] : [UNSETTLED_LINE]), ...environmentViewContextLines(view.context)];
  const plan = planEnvironmentEntries(buildEnvironmentViewEntries(view.nodes, attributes, idOfRef), { ids, attributes, idOfRef });
  const headBytes = head.reduce((bytes, line) => bytes + environmentViewLineBytes(line.text), 0);
  const layout = layoutEnvironmentPlan(plan, fitEnvironmentPlan(plan, { allowance, headBytes }));
  const lines = [...head, ...layout.lines];
  const text = lines.map((line) => line.text).join("\n");
  return { text, lines, shown: layout.shown, runs: layout.runs, estimatedTokens: estimateEnvironmentViewTokens(text), allowanceEstimatedTokens: allowance, settled: view.settled };
}
