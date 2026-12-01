import type { EnvironmentNode, EnvironmentNodeAttributes, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { buildEnvironmentViewEntries } from "./build-entries.ts";
import { ENVIRONMENT_VIEW_DEFAULT_TOKEN_ALLOWANCE } from "./default-token-allowance.ts";
import { estimateEnvironmentViewTokens } from "./estimate-text.ts";
import { layoutEnvironmentEntries, type Layout } from "./layout.ts";
import type { EnvironmentViewRendering } from "./rendering.ts";

const UNSETTLED_LINE = "The environment is still changing; this view may be out of date.";

/**
 * Renders a view as the text the model reads, an id on every shown node, each showing only the attributes the definition opts in plus its actions. Repeated siblings are shown whole while the
 * estimate fits the allowance; past it the longest runs collapse first, to their first members and a line with the counts.
 */
export function renderEnvironmentView(view: EnvironmentView, ids: ReadonlyMap<EnvironmentNode, string>, options: { attributes: EnvironmentNodeAttributes; tokenAllowance?: number }): EnvironmentViewRendering {
  const allowance = options.tokenAllowance ?? ENVIRONMENT_VIEW_DEFAULT_TOKEN_ALLOWANCE;
  if (!Number.isSafeInteger(allowance) || allowance < 1) throw new Error("The environment view token allowance must be a positive integer.");
  const entries = buildEnvironmentViewEntries(view.nodes, options.attributes);
  const textOf = (layout: Layout) => (view.settled ? layout.lines : [UNSETTLED_LINE, ...layout.lines]).join("\n");
  const counts = new Map<string, number>();
  const render = () => {
    const layout = layoutEnvironmentEntries(entries, ids, options.attributes, counts);
    const text = textOf(layout);
    return { layout, text, tokens: estimateEnvironmentViewTokens(text) };
  };
  let current = render();
  const unhelpful = new Set<string>();
  while (current.tokens > allowance) {
    const run = current.layout.runs.filter((r) => r.shownCount > 1 && !unhelpful.has(r.id)).sort((a, b) => b.shownCount - a.shownCount)[0];
    if (!run) break;
    const prior = run.shownCount;
    const reduced = Math.max(1, Math.floor(prior / 2));
    counts.set(run.id, reduced);
    const shortened = render();
    if (shortened.tokens >= current.tokens) {
      counts.set(run.id, prior);
      unhelpful.add(run.id);
      continue;
    }
    current = shortened;
    if (current.tokens <= allowance) {
      // It fits: take back as many members as still fit.
      let low = reduced;
      let high = prior - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        counts.set(run.id, middle);
        if (render().tokens <= allowance) low = middle;
        else high = middle - 1;
      }
      counts.set(run.id, low);
      current = render();
    }
  }
  return {
    text: current.text,
    shown: current.layout.shown,
    runs: current.layout.runs.filter((r) => r.shownCount < r.total).map(({ shownCount: _count, ...run }) => run),
    estimatedTokens: current.tokens,
    allowanceEstimatedTokens: allowance,
    settled: view.settled
  };
}
