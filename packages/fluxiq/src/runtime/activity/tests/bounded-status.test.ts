import { CLIENT_GATEWAY_ACTIVITY_STATUS_KINDS } from "@fluxiq/contracts/client-gateway";
import { describe, expect, it } from "vitest";
import { boundedAutomationStudioActivity, type AutomationStudioActivityInput } from "../index.ts";

const base: AutomationStudioActivityInput = { activityId: "run:r1", subject: { kind: "run", id: "r1", projectId: "p1" }, phase: "running", label: "Waiting for the page to finish loading" };
const withStatus = (status: unknown) => boundedAutomationStudioActivity({ ...base, status } as AutomationStudioActivityInput).status;

describe("the bounds on an event's live status (t1099)", () => {
  it("keeps every kind the contract names", () => {
    for (const kind of CLIENT_GATEWAY_ACTIVITY_STATUS_KINDS) expect(withStatus({ kind })).toEqual({ kind });
  });

  it("leaves the status off the event when its kind is unknown or it is not an object", () => {
    for (const status of [{ kind: "acting" }, { kind: "dreaming", text: "x" }, {}, "thinking", [], null]) {
      expect(boundedAutomationStudioActivity({ ...base, status } as AutomationStudioActivityInput)).not.toHaveProperty("status");
    }
    expect(boundedAutomationStudioActivity(base)).not.toHaveProperty("status");
  });

  it("keeps a role only on thinking and only when the contract names it", () => {
    expect(withStatus({ kind: "thinking", role: "result_check" })).toEqual({ kind: "thinking", role: "result_check" });
    expect(withStatus({ kind: "thinking", role: "daydreaming" })).toEqual({ kind: "thinking" });
    expect(withStatus({ kind: "retrying", role: "repair" })).toEqual({ kind: "retrying" });
  });

  it("trims its text, leaves out an empty one and cuts a long one at a word to 120 characters", () => {
    expect(withStatus({ kind: "retrying", text: "  the page changed before the press  " })).toEqual({ kind: "retrying", text: "the page changed before the press" });
    expect(withStatus({ kind: "retrying", text: "   " })).toEqual({ kind: "retrying" });
    expect(withStatus({ kind: "retrying", text: 42 })).toEqual({ kind: "retrying" });
    const cut = withStatus({ kind: "site_pace", text: "spacing page loads ".repeat(20) })?.text ?? "";
    expect(cut.length).toBeLessThanOrEqual(120);
    expect(cut.length).toBeGreaterThan(80);
    expect("spacing page loads ".repeat(20).startsWith(cut.replace(/…$/u, "").trimEnd())).toBe(true);
  });

  it("keeps seconds as whole seconds within 0..600, else leaves them out", () => {
    expect(withStatus({ kind: "humanness", seconds: 2.6 })).toEqual({ kind: "humanness", seconds: 3 });
    expect(withStatus({ kind: "humanness", seconds: 600 })).toEqual({ kind: "humanness", seconds: 600 });
    for (const seconds of [601, -1, Number.NaN, Number.POSITIVE_INFINITY, "5"]) expect(withStatus({ kind: "humanness", seconds })).toEqual({ kind: "humanness" });
  });

  it("never copies a field the contract does not name", () => {
    expect(withStatus({ kind: "page_loading", url: "https://example.test/a", text: "the page is still busy" })).toEqual({ kind: "page_loading", text: "the page is still busy" });
  });
});
