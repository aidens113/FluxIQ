// A page the judge reads is whole while it fits the one model-view allowance, past the old 20,000
// characters; past the allowance it keeps whole leading lines and says how many it left out.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS } from "../../../model-presentation/index.ts";
import { AutomationStudioJudgePageViews } from "../page-views.ts";

const view = (lines: readonly string[]): JsonObject => ({ pageView: { key: "https://garden.test/big", lines: lines.map((text, at) => ({ key: `k${at}`, text })) }, judgeState: { title: "big" } });

describe("the judge's page views and the allowance", () => {
  it("shows a page of about 40,000 characters whole", () => {
    const lines = Array.from({ length: 400 }, (_, index) => `t${index} "${"a".repeat(96)}"`);
    const shown = AutomationStudioJudgePageViews.read({ endView: { view: view(lines) } }, false, [])!;
    expect((shown.endView as JsonObject).text).toBe(lines.join("\n"));
    expect(shown.endView).not.toHaveProperty("linesNotShown");
  });

  it("collapses a page past the allowance to whole leading lines and counts the lines left out", () => {
    const lines = Array.from({ length: 1_000 }, (_, index) => `t${index} "${"a".repeat(296)}"`);
    const shown = AutomationStudioJudgePageViews.read({ endView: { view: view(lines) } }, false, [])!;
    const endView = shown.endView as JsonObject;
    const kept = (endView.text as string).split("\n").length;
    expect(endView.linesNotShown).toBe(1_000 - kept);
    expect(Math.ceil(Buffer.byteLength(endView.text as string, "utf8") / 3)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
  });
});
