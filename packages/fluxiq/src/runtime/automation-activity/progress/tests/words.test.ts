import { CLIENT_GATEWAY_ACTION_PROGRESS_KINDS, CLIENT_GATEWAY_ACTION_PROGRESS_REASONS, type ClientGatewayActionProgressKind } from "@fluxiq/contracts/client-gateway";
import { describe, expect, it } from "vitest";
import { automationStudioActivityProgressWords } from "../index.ts";

const words = (kind: ClientGatewayActionProgressKind, extra: object = {}, startedLabel?: string) => automationStudioActivityProgressWords({ commandId: "command.1", kind, ...extra }, startedLabel);

describe("Core's words for a running command's progress (t1099)", () => {
  it("says each reason with its own label and text", () => {
    expect(words("page_loading", { reason: "new_tab" })).toEqual({ label: "Waiting for the new tab to load", status: { kind: "page_loading", text: "Waiting for the new tab to load" } });
    expect(words("retrying", { reason: "page_changed" })).toEqual({ label: "Trying again: the page changed before the press", status: { kind: "retrying", text: "the page changed before the press" } });
    expect(words("site_pace", { reason: "loads_spaced" })).toEqual({ label: "Slowing down: spacing page loads on this site", status: { kind: "site_pace", text: "spacing page loads on this site" } });
  });

  it("says humanness with no text, and carries the client's stated seconds", () => {
    expect(words("humanness", { seconds: 3 })).toEqual({ label: "Pausing like a person would", status: { kind: "humanness", seconds: 3 } });
  });

  it("says a wait with no reason, or a reason of another kind, in the kind's own words", () => {
    expect(words("page_loading")).toEqual({ label: "Waiting for the page to finish loading", status: { kind: "page_loading" } });
    expect(words("page_loading", { reason: "page_changed" })).toEqual({ label: "Waiting for the page to finish loading", status: { kind: "page_loading" } });
    expect(words("retrying")).toEqual({ label: "Trying the step again", status: { kind: "retrying" } });
  });

  it("clears the status on acting and says the started row again, else Core's generic words", () => {
    expect(words("acting", {}, "Pressing “Next page”")).toEqual({ label: "Pressing “Next page”", status: null });
    expect(words("acting")).toEqual({ label: "Working on the page", status: null });
    expect(words("acting", {}, "   ")).toEqual({ label: "Working on the page", status: null });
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
