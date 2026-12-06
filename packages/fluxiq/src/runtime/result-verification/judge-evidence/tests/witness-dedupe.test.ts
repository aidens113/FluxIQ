import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioRunResultSummary } from "../../contracts/index.ts";
import { automationStudioResultJudgeSummary } from "../index.ts";

const SAME_VIEW = '[n101] heading "Catalogue"\n  [n102] row "Item A"\n  [n103] row "Item B"';
const OTHER_VIEW = '[n101] heading "Summary"\n  [n201] badge "Updated"';
const BEFORE_VIEW = '[n099] heading "Start"\n  [n100] button "Load"';

const BASE: AutomationStudioRunResultSummary & { acts: Array<{ what: string; where: string; classes: string[]; state: string }> } = {
  schemaVersion: "automation-studio.run-result-summary.v1",
  withheld: false,
  recordSets: [],
  flowShape: [],
  totalRecordCount: 0,
  totalRefusedCount: 0,
  totalRowsMissingRequired: 0,
  recordSetCount: 0,
  acts: [{ what: "Load catalogue", where: "", classes: ["modify_existing"], state: "landed" }],
  endView: { view: { view: SAME_VIEW, settled: true } }
};

function project(summary: typeof BASE & { witnesses?: JsonObject }) {
  return automationStudioResultJudgeSummary(summary, {
    judgeEvidenceVersion: 1,
    deniedEvidenceKeys: [],
    projectJudgeEvidence: (input) =>
      input.source === "state"
        ? { role: "observation", evidence: (input.evidence as JsonObject).evidence! }
        : { role: "action", evidence: input.evidence }
  }) as unknown as {
    endView?: unknown;
    witnesses?: { before?: unknown; after?: unknown };
  };
}

describe("judge summary after-witness deduplication", () => {
  it("collapses witnesses.after.evidence to { sameAs: 'endView' } when identical to endView", () => {
    const projected = project({
      ...BASE,
      witnesses: { before: { view: BEFORE_VIEW }, after: { view: SAME_VIEW, settled: true } }
    });
    expect(projected.endView).toEqual({ view: { role: "observation", evidence: { view: SAME_VIEW, settled: true } } });
    expect(projected.witnesses?.before).toEqual({ role: "observation", evidence: { view: BEFORE_VIEW } });
    expect(projected.witnesses?.after).toEqual({ role: "observation", evidence: { sameAs: "endView" } });
    expect(JSON.stringify(projected.witnesses?.after)).not.toContain("Item A");
  });

  it("keeps witnesses.after.evidence intact when it differs from endView", () => {
    const projected = project({
      ...BASE,
      witnesses: { before: { view: BEFORE_VIEW }, after: { view: OTHER_VIEW, settled: true } }
    });
    expect(projected.witnesses?.after).toEqual({ role: "observation", evidence: { view: OTHER_VIEW, settled: true } });
  });
});
