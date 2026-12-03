// What a refused plan is told, within the model-view allowance: every issue and every name while they fit; past it the
// first that fit, and how many are left out (t1131).
import { describe, expect, it } from "vitest";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewTokens } from "../../../../model-presentation/index.ts";
import type { AutomationStudioFlowBootstrapIssue } from "../contracts.ts";
import { automationStudioFlowBootstrapIssueFeedback } from "../issue-feedback.ts";

const misfit = (index: number, words = ""): AutomationStudioFlowBootstrapIssue => ({ severity: "error", code: "bootstrap.parameter_schema_mismatch", message: `The step's "zoom" takes no field "extra${index}".${words}`, path: "plan.subflows.0.nodes.0.parameters.zoom", detail: { field: `zoom.extra${index}` } });

describe("what a refused plan is told", () => {
  it("is every issue while they fit, and every name a field takes, past the 5 and the 64 once said", () => {
    const valid = Array.from({ length: 200 }, (_, index) => `column_${index}`);
    const issues = [...Array.from({ length: 70 }, (_, index) => misfit(index)), { severity: "error" as const, code: "ledger.column_unknown", message: "", path: "plan", detail: { field: "status", valid } }];
    const told = automationStudioFlowBootstrapIssueFeedback({ issues });
    expect(told).toHaveLength(71);
    expect(told.at(-1)).toMatchObject({ field: "status", valid });
    expect(told.at(-1)!.message).toContain('"column_199"');
    expect(told.at(-1)).not.toHaveProperty("validLeftOut");
  });

  it("past the allowance is the first issues that fit and how many are left out", () => {
    const told = automationStudioFlowBootstrapIssueFeedback({ issues: Array.from({ length: 500 }, (_, index) => misfit(index, " word".repeat(100))) });
    expect(modelViewTokens(told.slice(0, -1))).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS + told.length);
    expect(told.length).toBeGreaterThan(50);
    expect(told.at(-1)).toMatchObject({ code: "bootstrap.issues_left_out", leftOut: 500 - (told.length - 1) });
    expect(told.at(-1)!.message).toContain("estimated");
  });

  it("past the allowance names the field and the names that fit, and how many more there are", () => {
    const valid = Array.from({ length: 5_000 }, (_, index) => `a_column_with_a_long_name_${index}`);
    const told = automationStudioFlowBootstrapIssueFeedback({ issues: [{ severity: "error", code: "ledger.column_unknown", message: "", path: "plan", detail: { field: "status", valid } }] });
    expect(told).toHaveLength(1);
    const shown = told[0]!.valid as string[];
    expect(shown).toEqual(valid.slice(0, shown.length));
    expect(told[0]!.validLeftOut).toBe(5_000 - shown.length);
    expect(told[0]!.message).toContain(`and ${5_000 - shown.length} more not listed here`);
  });

  it("t1131 finding 11: the valid names of many issues draw on one allowance, never one each", () => {
    const issues = Array.from({ length: 40 }, (_, issue) => ({ severity: "error" as const, code: "ledger.column_unknown", message: "", path: "plan", detail: { field: `status${issue}`, valid: Array.from({ length: 600 }, (_, index) => `a_column_with_a_long_name_${issue}_${index}`) } }));
    const told = automationStudioFlowBootstrapIssueFeedback({ issues });
    expect(modelViewTokens(told)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS * 1.2);
    expect(told.some((entry) => typeof entry.validLeftOut === "number")).toBe(true);
  });
});
