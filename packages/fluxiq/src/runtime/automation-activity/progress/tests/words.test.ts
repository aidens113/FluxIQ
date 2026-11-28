import { CLIENT_GATEWAY_ACTION_PROGRESS_KINDS, CLIENT_GATEWAY_ACTION_PROGRESS_REASONS, type ClientGatewayActionProgressKind } from "@fluxiq/contracts/client-gateway";
import { describe, expect, it } from "vitest";
import { automationStudioActivityProgressWords } from "../index.ts";

const words = (kind: ClientGatewayActionProgressKind, extra: object = {}, startedLabel?: string) => automationStudioActivityProgressWords({ commandId: "command.1", kind, ...extra }, startedLabel);

describe("Core's words for a running command's progress (t1099)", () => {
  it("says each reason with its own label and text", () => {
    expect(words("page_loading", { reason: "new_tab" })).toEqual({ label: "Waiting for the new destination to load", status: { kind: "page_loading", text: "Waiting for the new destination to load" } });
    expect(words("retrying", { reason: "page_changed" })).toEqual({ label: "Trying again: the target changed before the action", status: { kind: "retrying", text: "the target changed before the action" } });
    expect(words("site_pace", { reason: "loads_spaced" })).toEqual({ label: "Slowing down: spacing requests to this service", status: { kind: "site_pace", text: "spacing requests to this service" } });
  });

  it("keeps the different loading and retry causes understandable and distinct", () => {
    const reasons = [
      ["page_loading", "loading", "Waiting for loading to finish"],
      ["page_loading", "new_tab", "Waiting for the new destination to load"],
      ["page_loading", "navigation", "Waiting for the destination to load"],
      ["page_loading", "page_busy", "Waiting for the target to finish what it is doing"],
      ["site_pace", "rate_limited", "Slowing down: the service asked FluxIQ to wait"],
      ["site_pace", "loads_spaced", "Slowing down: spacing requests to this service"],
      ["retrying", "target_missing", "Trying again: the action target was not available yet"],
      ["retrying", "page_changed", "Trying again: the target changed before the action"],
      ["retrying", "in_the_way", "Trying again: something was blocking the action"],
      ["retrying", "control_disabled", "Trying again: the control was not ready to use"],
      ["retrying", "ignored_press", "Trying again: the target did not respond to the action"]
    ] as const;
    for (const [kind, reason, label] of reasons) expect(words(kind, { reason }).label).toBe(label);
    expect(new Set(reasons.map(([kind, reason]) => words(kind, { reason }).label)).size).toBe(reasons.length);
  });

  it("says humanness with no text, and carries the client's stated seconds", () => {
    expect(words("humanness", { seconds: 3 })).toEqual({ label: "Pausing like a person would", status: { kind: "humanness", seconds: 3 } });
  });

  it("says a wait with no reason, or a reason of another kind, in the kind's own words", () => {
    expect(words("page_loading")).toEqual({ label: "Waiting for loading to finish", status: { kind: "page_loading" } });
    expect(words("page_loading", { reason: "page_changed" })).toEqual({ label: "Waiting for loading to finish", status: { kind: "page_loading" } });
    expect(words("retrying")).toEqual({ label: "Trying the step again", status: { kind: "retrying" } });
  });

  it("clears the status on acting and says the started row again, else Core's generic words", () => {
    expect(words("acting", {}, "Pressing “Next page”")).toEqual({ label: "Pressing “Next page”", status: null });
    expect(words("acting")).toEqual({ label: "Carrying out the action", status: null });
    expect(words("acting", {}, "   ")).toEqual({ label: "Carrying out the action", status: null });
  });

  it("words every kind and reason in the contract in plain words, never a code", () => {
    for (const kind of CLIENT_GATEWAY_ACTION_PROGRESS_KINDS) {
      for (const reason of [undefined, ...CLIENT_GATEWAY_ACTION_PROGRESS_REASONS]) {
        const said = words(kind, reason === undefined ? {} : { reason });
        for (const text of [said.label, said.status?.text ?? ""]) {
          expect(text).not.toMatch(/_/u);
          expect(text.length).toBeLessThanOrEqual(120);
        }
        expect(said.label).not.toBe("");
      }
    }
  });
});
