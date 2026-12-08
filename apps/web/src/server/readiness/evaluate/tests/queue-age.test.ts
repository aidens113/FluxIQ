import { describe, expect, it } from "vitest";
import { evaluateQueueAge } from "../../index";

const base = { nowMs: 10_000_000, thresholdMs: 900_000 };

describe("evaluateQueueAge", () => {
  it("is not configured without a source", () => expect(evaluateQueueAge({ ...base, oldestWaitingSinceMs: undefined })).toEqual({ state: "not-configured" }));
  it("raises for old waiting work and clears when the queue drains", () => {
    expect(evaluateQueueAge({ ...base, oldestWaitingSinceMs: 1_000_000 })).toEqual({ state: "alerts", alerts: [{ kind: "queue_age", severity: "warning", since: new Date(1_000_000).toISOString(), code: "oldest_work_waiting_too_long" }] });
    expect(evaluateQueueAge({ ...base, oldestWaitingSinceMs: null })).toEqual({ state: "ok" });
    expect(evaluateQueueAge({ ...base, oldestWaitingSinceMs: 9_500_000 })).toEqual({ state: "ok" });
  });
});
