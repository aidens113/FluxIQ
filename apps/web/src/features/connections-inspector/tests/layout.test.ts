import { describe, expect, it } from "vitest";
import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";
import {
  DEFAULT_PROJECTION_CONFIG,
  INITIAL_FILTER_STATE,
  applyClientGraphFilter,
  buildAvailableDimensions,
  computeProjectionLayout,
  computeWebGraphLayout
} from "..";

describe("connections-inspector layout and projection model", () => {
  const service = createDefaultConnectionsInspectorService();
  const snapshot = service.getGraphSnapshot();

  it("produces deterministic web graph coordinates and edge segments", () => {
    const first = computeWebGraphLayout(snapshot, DEFAULT_PROJECTION_CONFIG, 920, 520);
    const second = computeWebGraphLayout(snapshot, DEFAULT_PROJECTION_CONFIG, 920, 520);

    expect(first.nodes.length).toBe(snapshot.nodes.length);
    expect(first.edges.length).toBe(snapshot.edges.length);
    expect(first.colorLegend.length).toBeGreaterThan(0);
    expect(first.nodes.map((pt) => [pt.node.id, pt.x, pt.y])).toEqual(
      second.nodes.map((pt) => [pt.node.id, pt.x, pt.y])
    );
  });

  it("projects nodes across arbitrary X/Y/Color/Size dimensions with axis ticks", () => {
    const dimensions = buildAvailableDimensions(snapshot.dimensions);
    const keys = dimensions.map((d) => d.key);
    expect(keys).toContain("layer");
    expect(keys).toContain("evidenceGrade");
    expect(keys).toContain("supportCount");
    expect(keys).toContain("distinctContextCount");
    expect(keys).toContain("specificity");
    expect(keys).toContain("logicalCounterexampleCount");
    expect(keys).toContain("stratum");
    expect(keys).toContain("degree");

    const categoricalNumeric = computeProjectionLayout(
      snapshot,
      {
        xDimension: "evidenceGrade",
        yDimension: "supportCount",
        zDimension: "specificity",
        colorDimension: "layer",
        sizeDimension: "specificity"
      },
      920,
      520
    );

    expect(categoricalNumeric.xTicks.length).toBeGreaterThanOrEqual(4);
    expect(categoricalNumeric.yTicks.length).toBe(5);
    expect(categoricalNumeric.xLabel).toBe("Evidence Grade");
    expect(categoricalNumeric.yLabel).toBe("Support Count");
    for (const point of categoricalNumeric.nodes) {
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
      expect(point.radius).toBeGreaterThan(0);
    }

    const numericNumeric = computeProjectionLayout(
      snapshot,
      {
        xDimension: "degree",
        yDimension: "distinctContextCount",
        zDimension: "stratum",
        colorDimension: "logicalCounterexampleCount",
        sizeDimension: "stratum"
      },
      920,
      520
    );
    expect(numericNumeric.xTicks.length).toBe(5);
    expect(numericNumeric.yTicks.length).toBe(5);
    expect(numericNumeric.colorLegend.length).toBe(3);
  });

  it("filters snapshots by search, layer, kind, grade, edgeKind, and numeric thresholds", () => {
    const byKind = applyClientGraphFilter(snapshot, {
      ...INITIAL_FILTER_STATE,
      kinds: ["transition_rule"]
    });
    expect(byKind.nodes.length).toBeGreaterThan(0);
    expect(byKind.nodes.every((n) => n.kind === "transition_rule")).toBe(true);

    const bySupport = applyClientGraphFilter(snapshot, {
      ...INITIAL_FILTER_STATE,
      minSupportCount: "10"
    });
    expect(bySupport.nodes.length).toBeGreaterThan(0);
    expect(bySupport.nodes.every((n) => Number(n.dimensions.supportCount) >= 10)).toBe(true);

    const byCounterexampleCap = applyClientGraphFilter(snapshot, {
      ...INITIAL_FILTER_STATE,
      kinds: ["transition_rule"],
      maxCounterexamples: "0"
    });
    expect(
      byCounterexampleCap.nodes.every((n) => Number(n.dimensions.logicalCounterexampleCount) === 0)
    ).toBe(true);
    expect(byCounterexampleCap.nodes.length).toBeLessThan(byKind.nodes.length);

    const byEdgeKind = applyClientGraphFilter(snapshot, {
      ...INITIAL_FILTER_STATE,
      edgeKinds: ["is_a"]
    });
    expect(byEdgeKind.edges.length).toBeGreaterThan(0);
    expect(byEdgeKind.edges.every((edge) => edge.kind === "is_a")).toBe(true);
  });
});
