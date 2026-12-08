import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UsageView } from "../UsageView";
import type { WorkspaceUsage } from "../types";

const usage: WorkspaceUsage = {
  month: "2027-01", fromMs: 0, toMs: 1, currency: "USD", estimated: true, estimatedCostUsd: 0.25, runCount: 2, runsWithoutCost: 1,
  projects: [{ projectId: "p", name: "Shop", runCount: 2, estimatedCostUsd: 0.25, flows: [{ flowId: "f", name: "Prices", runCount: 2, estimatedCostUsd: 0.25, creationEstimatedCostUsd: 1.5, runs: [
    { runId: "r1", status: "completed", atMs: 100, estimatedCostUsd: 0.25, costRecorded: true },
    { runId: "r2", status: "completed", atMs: 50, estimatedCostUsd: 0, costRecorded: false }
  ] }] }]
};

describe("UsageView", () => {
  it("says estimated, and shows the cost by project, Flow and run", () => {
    const html = renderToStaticMarkup(<UsageView usage={usage} />);
    expect(html).toContain("Estimated model cost");
    expect(html).toContain("$0.25");
    expect(html).toContain("By project");
    expect(html).toContain("By Flow");
    expect(html).toContain("By run");
    expect(html).toContain("Shop");
    expect(html).toContain("$1.50");
    expect(html).toContain("1 run did not record a cost");
    expect(html).toContain("Not recorded");
  });

  it("names the next step when there are no runs", () => {
    const html = renderToStaticMarkup(<UsageView usage={{ ...usage, projects: [], runCount: 0, runsWithoutCost: 0, estimatedCostUsd: 0 }} />);
    expect(html).toContain("No runs this month.");
  });
});
