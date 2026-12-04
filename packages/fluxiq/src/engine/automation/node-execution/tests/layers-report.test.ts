// What one attempt may report about layers over the page, in bytes (t1131 H-4, B-4): everything below the bound is
// kept whole, and a part past it is refused whole, never cut: the attempt stores its code and size, and the other
// part is still read.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../index.ts";
import { runAutomationStudioGraph } from "../../index.ts";
import { line, page, pageOptions, press } from "../../lifecycle-run/tests/wiring-fixtures.ts";
import { AUTOMATION_STUDIO_LAYERS_REPORT, automationStudioLayersReportBytes, automationStudioLayersReportRead } from "../layers-report/index.ts";

const NOTHING_KEPT = { clearedLayers: 0, obstruction: 0 };
const layer = (index: number, nameLength: number): JsonObject => ({ kind: "notice", control: "Close", id: `layer.${index}`, name: `Layer ${index} ${"name ".repeat(Math.floor(nameLength / 5))}`.trim() });
const OBSTRUCTION: JsonObject = { kind: "overlay", id: "layer.over", name: "Sign in to go on", dismiss: [{ intent: "dismiss", definitionId: "site.press", controlRef: { elementId: "close" } }] };

/** The page's press of `elementId` also reports `report` beside its own answer. */
function reporting(options: AutomationStudioGraphExecutionOptions, elementId: string, report: JsonObject): void {
  const dispatch = options.effectDispatcher!;
  options.effectDispatcher = async (effect, context) => {
    const answer = await dispatch(effect, context);
    const id = /"elementId":"([^"]+)"/u.exec(JSON.stringify(effect.payload ?? null))?.[1];
    return id === elementId && answer ? { ...answer, outputs: { ...(answer.outputs ?? {}), result: report } } : answer;
  };
}

describe("t1131 H-4: the size of what one attempt keeps of the layers it reports", () => {
  it("keeps every layer and every name whole below the bound", async () => {
    const layers = Array.from({ length: 40 }, (_, index) => layer(index, 5_000));
    const options = pageOptions(page());
    reporting(options, "s1", { clearedLayers: layers });
    const trace = await runAutomationStudioGraph(line("graph.main", [press("s1")]), options);
    const kept = trace.attempts.find((attempt) => attempt.nodeId === "s1")!.clearedLayers!;
    expect(kept).toHaveLength(40);
    expect(kept.map((each) => each.name)).toEqual(layers.map((each) => each.name));
  });

  it("refuses a list of closed layers past the bound whole, and the step still ran as it did", async () => {
    const layers = Array.from({ length: 100 }, (_, index) => layer(index, 42_000));
    const current = page();
    const options = pageOptions(current);
    reporting(options, "s1", { clearedLayers: layers });
    const trace = await runAutomationStudioGraph(line("graph.main", [press("s1")]), options);
    const attempt = trace.attempts.find((each) => each.nodeId === "s1")!;
    expect(attempt.status).toBe("succeeded");
    expect(attempt.clearedLayers).toBeUndefined();
    expect(current.landed).toEqual(["s1"]);
  });

  it("B-4: stores of a refused list its code and its size, and nothing else of it anywhere in the trace", async () => {
    const layers = Array.from({ length: 100 }, (_, index) => layer(index, 42_000));
    const size = automationStudioLayersReportBytes({ clearedLayers: layers }).clearedLayers;
    expect(size).toBeGreaterThan(4 * AUTOMATION_STUDIO_LAYERS_REPORT.maxBytes);
    const options = pageOptions(page());
    reporting(options, "s1", { clearedLayers: layers, landedOn: "s1" });
    const trace = await runAutomationStudioGraph(line("graph.main", [press("s1")]), options);
    const attempt = trace.attempts.find((each) => each.nodeId === "s1")!;
    expect(attempt.outputs.result).toEqual({ clearedLayers: { refused: "executor.layers_report_too_large", bytes: size }, landedOn: "s1" });
    expect(JSON.stringify(trace)).not.toContain("Layer 7 name");
    expect(Buffer.byteLength(JSON.stringify(trace))).toBeLessThan(100_000);
  });

  it("B-4: still reads the obstruction that came with a refused list, and stores it as it came", async () => {
    const layers = Array.from({ length: 100 }, (_, index) => layer(index, 42_000));
    const options = pageOptions(page());
    reporting(options, "s1", { clearedLayers: layers, obstruction: OBSTRUCTION });
    const trace = await runAutomationStudioGraph(line("graph.main", [press("s1")]), options);
    const attempt = trace.attempts.find((each) => each.nodeId === "s1")!;
    expect(attempt.clearedLayers).toBeUndefined();
    expect(attempt.obstruction).toEqual({ kind: "overlay", id: "layer.over", name: "Sign in to go on", dismiss: [{ intent: "dismiss", definitionId: "site.press", controlRef: { elementId: "close" } }] });
    expect((attempt.outputs.result as JsonObject).obstruction).toEqual(OBSTRUCTION);
  });

  it("B-4: refuses an obstruction past the bound by itself, with its code and size, and still reads the closed layers beside it", () => {
    const obstruction = { kind: "overlay", name: "x".repeat(2_000_000), dismiss: [] };
    const read = automationStudioLayersReportRead({ clearedLayers: [layer(1, 10)], obstruction }, NOTHING_KEPT);
    const bytes = Buffer.byteLength(JSON.stringify(obstruction));
    expect(read.obstruction).toBeUndefined();
    expect(read.refused).toEqual({ obstruction: bytes });
    expect(read.cleared.map((each) => each.id)).toEqual(["layer.1"]);
    expect(read.stored).toEqual({ clearedLayers: [layer(1, 10)], obstruction: { refused: AUTOMATION_STUDIO_LAYERS_REPORT.code, bytes } });
    expect(read.kept.obstruction).toBe(0);
  });

  it("counts what an attempt's earlier dispatches kept, and refuses the list that would take it past the bound", () => {
    const report = { clearedLayers: Array.from({ length: 12 }, (_, index) => layer(index, 40_000)) };
    const first = automationStudioLayersReportRead(report, NOTHING_KEPT);
    expect(first.refused).toEqual({});
    expect(first.stored).toBe(report);
    const later = { clearedLayers: Array.from({ length: 30 }, (_, index) => layer(index, 40_000)) };
    const second = automationStudioLayersReportRead(later, first.kept);
    expect(second.refused).toEqual({ clearedLayers: automationStudioLayersReportBytes(later).clearedLayers });
    expect(second.kept).toEqual(first.kept);
    expect(second.cleared).toEqual([]);
    expect(AUTOMATION_STUDIO_LAYERS_REPORT.said.clearedLayers).toMatch(/left out and only its size was kept/u);
    expect(AUTOMATION_STUDIO_LAYERS_REPORT.said.obstruction).toMatch(/left out and only its size was kept/u);
  });

  it("holds one obstruction, the latest that read: an attempt's dispatches may each report one without using the bound up", () => {
    const obstruction = { ...OBSTRUCTION, name: "name ".repeat(80_000).trim() };
    let kept = NOTHING_KEPT;
    for (let dispatch = 0; dispatch < 10; dispatch += 1) {
      const read = automationStudioLayersReportRead({ obstruction }, kept);
      expect(read.obstruction?.name).toBe(obstruction.name);
      kept = read.kept;
    }
    expect(kept).toEqual({ clearedLayers: 0, obstruction: Buffer.byteLength(JSON.stringify(obstruction)) });
    expect(automationStudioLayersReportRead(undefined, kept)).toEqual({ cleared: [], kept, refused: {}, stored: undefined });
  });
});
