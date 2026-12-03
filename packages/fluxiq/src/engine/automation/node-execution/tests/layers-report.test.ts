// What one attempt may report about layers over the page, in bytes (t1131 H-4): everything below the bound is
// kept whole, and a report past it is refused whole, with the run told in plain words, never cut.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../index.ts";
import { runAutomationStudioGraph } from "../../index.ts";
import { line, page, pageOptions, press } from "../../lifecycle-run/tests/wiring-fixtures.ts";
import { AUTOMATION_STUDIO_LAYERS_REPORT, automationStudioLayersReportFits } from "../layers-report/index.ts";

const layer = (index: number, nameLength: number): JsonObject => ({ kind: "notice", control: "Close", id: `layer.${index}`, name: `Layer ${index} ${"name ".repeat(Math.floor(nameLength / 5))}`.trim() });

/** The page's press of `elementId` also reports `layers` closed. */
function reporting(options: AutomationStudioGraphExecutionOptions, elementId: string, layers: JsonObject[]): void {
  const dispatch = options.effectDispatcher!;
  options.effectDispatcher = async (effect, context) => {
    const answer = await dispatch(effect, context);
    const id = /"elementId":"([^"]+)"/u.exec(JSON.stringify(effect.payload ?? null))?.[1];
    return id === elementId && answer ? { ...answer, outputs: { ...(answer.outputs ?? {}), result: { clearedLayers: layers } } } : answer;
  };
}

describe("t1131 H-4: the size of what one attempt keeps of the layers it reports", () => {
  it("keeps every layer and every name whole below the bound", async () => {
    const layers = Array.from({ length: 40 }, (_, index) => layer(index, 5_000));
    const options = pageOptions(page());
    reporting(options, "s1", layers);
    const trace = await runAutomationStudioGraph(line("graph.main", [press("s1")]), options);
    const kept = trace.attempts.find((attempt) => attempt.nodeId === "s1")!.clearedLayers!;
    expect(kept).toHaveLength(40);
    expect(kept.map((each) => each.name)).toEqual(layers.map((each) => each.name));
  });

  it("refuses a report past the bound whole, keeps nothing of it, and the step still ran as it did", async () => {
    const layers = Array.from({ length: 100 }, (_, index) => layer(index, 42_000));
    const current = page();
    const options = pageOptions(current);
    reporting(options, "s1", layers);
    const trace = await runAutomationStudioGraph(line("graph.main", [press("s1")]), options);
    const attempt = trace.attempts.find((each) => each.nodeId === "s1")!;
    expect(attempt.status).toBe("succeeded");
    expect(attempt.clearedLayers).toBeUndefined();
    expect(current.landed).toEqual(["s1"]);
  });

  it("counts what an attempt's earlier dispatches kept, and refuses the report that would take it past the bound", () => {
    const report = { clearedLayers: Array.from({ length: 12 }, (_, index) => layer(index, 40_000)) };
    const first = automationStudioLayersReportFits(report, 0);
    expect(first.fits).toBe(true);
    const second = automationStudioLayersReportFits({ clearedLayers: Array.from({ length: 30 }, (_, index) => layer(index, 40_000)) }, first.kept);
    expect(second).toEqual({ fits: false, kept: first.kept });
    expect(AUTOMATION_STUDIO_LAYERS_REPORT.code).toBe("executor.layers_report_too_large");
    expect(AUTOMATION_STUDIO_LAYERS_REPORT.said).toMatch(/too|more about the layers/u);
  });

  it("measures an obstruction beside the cleared layers, and stops measuring once past the bound", () => {
    const obstruction = { kind: "overlay", name: "x".repeat(2_000_000), dismiss: [] };
    expect(automationStudioLayersReportFits({ obstruction }, 0).fits).toBe(false);
    expect(automationStudioLayersReportFits({ obstruction: { kind: "overlay", dismiss: [] } }, 0).fits).toBe(true);
    expect(automationStudioLayersReportFits(undefined, 0)).toEqual({ fits: true, kept: 0 });
  });
});
