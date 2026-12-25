import { describe, expect, it } from "vitest";
import {
  METRIC_TRENDS,
  actionExecutionModeSchema,
  metricTrendSchema
} from "../index.ts";

describe("temporal contracts", () => {
  it("validates all canonical metric trends", () => {
    expect(METRIC_TRENDS).toHaveLength(5);
    for (const trend of METRIC_TRENDS) {
      expect(metricTrendSchema.parse(trend)).toBe(trend);
    }
    expect(metricTrendSchema.safeParse("spiking").success).toBe(false);
  });

  it("validates all four supervisory action execution modes", () => {
    const instant = actionExecutionModeSchema.parse({ kind: "instant" });
    expect(instant.kind).toBe("instant");

    const hold = actionExecutionModeSchema.parse({
      kind: "hold_ms",
      durationMs: 250
    });
    expect(hold.kind).toBe("hold_ms");

    const until = actionExecutionModeSchema.parse({
      kind: "until_condition",
      stopWhen: [
        {
          atom: {
            predicate: "distance_bucket",
            args: [
              { kind: "variable", name: "actor" },
              { kind: "nodeId", nodeId: "n42" },
              { kind: "literal", value: "contact" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      maxDurationMs: 5_000,
      feedbackMetric: "separation"
    });
    expect(until.kind).toBe("until_condition");

    const stepToward = actionExecutionModeSchema.parse({
      kind: "step_toward",
      target: { kind: "nodeId", nodeId: "n42" },
      metric: "progress_ratio",
      goalValue: { kind: "literal", value: 1 },
      tolerance: 0.02,
      maxDurationMs: 10_000
    });
    expect(stepToward.kind).toBe("step_toward");
  });

  it("rejects invalid durations, empty stop conditions, and negative tolerance", () => {
    expect(actionExecutionModeSchema.safeParse({ kind: "hold_ms", durationMs: 0 }).success).toBe(
      false
    );
    expect(
      actionExecutionModeSchema.safeParse({
        kind: "until_condition",
        stopWhen: [],
        maxDurationMs: 1_000
      }).success
    ).toBe(false);
    expect(
      actionExecutionModeSchema.safeParse({
        kind: "step_toward",
        target: { kind: "nodeId", nodeId: "n42" },
        metric: "progress_ratio",
        goalValue: { kind: "literal", value: 1 },
        tolerance: -0.1,
        maxDurationMs: 1_000
      }).success
    ).toBe(false);
  });
});
