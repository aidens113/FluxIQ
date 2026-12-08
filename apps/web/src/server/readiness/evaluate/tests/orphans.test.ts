import { describe, expect, it } from "vitest";
import { evaluateOrphans } from "../../index";

describe("evaluateOrphans", () => {
  it("is not configured without a driver", () => expect(evaluateOrphans({ orphanCount: null, nowMs: 0 })).toEqual({ state: "not-configured" }));
  it("raises with a count and clears at zero", () => {
    expect(evaluateOrphans({ orphanCount: 2, nowMs: 0 })).toEqual({ state: "alerts", alerts: [{ kind: "orphaned_paid_resource", severity: "critical", since: new Date(0).toISOString(), code: "unowned_resources_found", count: 2 }] });
    expect(evaluateOrphans({ orphanCount: 0, nowMs: 0 })).toEqual({ state: "ok" });
  });
});
