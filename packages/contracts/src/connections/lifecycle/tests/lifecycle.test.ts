import { describe, expect, it } from "vitest";
import {
  LIFECYCLE_STATES,
  TERMINAL_LIFECYCLE_STATES,
  lifecycleStateSchema,
  lifecycleTransitionSchema
} from "../index.ts";

describe("lifecycle contracts", () => {
  it("accepts all 11 canonical lifecycle states and rejects unknown states", () => {
    expect(LIFECYCLE_STATES).toHaveLength(11);
    for (const state of LIFECYCLE_STATES) {
      expect(lifecycleStateSchema.parse(state)).toBe(state);
    }
    for (const terminal of TERMINAL_LIFECYCLE_STATES) {
      expect(LIFECYCLE_STATES).toContain(terminal);
    }
    expect(lifecycleStateSchema.safeParse("in_progress").success).toBe(false);
  });

  it("validates lifecycle transitions with optional retry safety and compensating actions", () => {
    const transition = lifecycleTransitionSchema.parse({
      machineId: "work_item.v1",
      fromState: "draft",
      toState: "pending",
      actionClass: "submit",
      prerequisites: ["required_fields_present"],
      compensatingActionClass: "withdraw",
      retrySafety: "reconcile_first",
      idempotent: false,
      terminalTarget: false
    });
    expect(transition.fromState).toBe("draft");
    expect(transition.toState).toBe("pending");
    expect(transition.compensatingActionClass).toBe("withdraw");

    expect(
      lifecycleTransitionSchema.safeParse({
        machineId: "work_item.v1",
        fromState: "pending",
        toState: "completed",
        actionClass: "finalize",
        extraUnknownField: true
      }).success
    ).toBe(false);

    expect(
      lifecycleTransitionSchema.safeParse({
        machineId: "",
        fromState: "draft",
        toState: "active",
        actionClass: "activate"
      }).success
    ).toBe(false);
  });
});
