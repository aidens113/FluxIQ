// A FluxNode run's offline block (t1114 I-7, I-10): the layers it brings, what the engine said during the run,
// and the result's `offline` with each setting and the level that set it.
import type { ClientGatewayActivityOffline } from "@fluxiq/contracts/client-gateway";
import { fluxNodeRunOfflineSchema } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { emitAutomationStudioActivity, runWithAutomationStudioActivity } from "../../../../../../runtime/activity/index.ts";
import { fluxNodeOfflineResult, fluxNodeOfflineRows, fluxNodeOfflineSettingsLayers, fluxNodeOfflineSettingsOf } from "../index.ts";

const settings = { recordings: { value: true, setBy: "default" as const }, offlineEngine: { value: false, setBy: "run" as const } };

describe("a FluxNode run's offline block", () => {
  it("brings only the layers that say something, each only its two settings", () => {
    expect(fluxNodeOfflineSettingsLayers({ context: { clientSettings: { recordings: false } }, spec: { budgetUsd: 2 }, run: { offlineEngine: false, judge: "off" } })).toEqual({ client: { recordings: false }, run: { offlineEngine: false } });
    expect(fluxNodeOfflineSettingsLayers({ context: undefined, spec: undefined, run: undefined })).toEqual({});
  });

  it("derives the offline settings pair from recorded or resolved provenance with unchanged shape", () => {
    const derived = fluxNodeOfflineSettingsOf({
      recordings: { value: false, setBy: "server", from: "fluxiq.settings.json" },
      offlineEngine: { value: true, setBy: "project", from: "project:p1" },
      budgetUsd: { value: 1, setBy: "client" }
    });
    expect(derived).toEqual({ recordings: { value: false, setBy: "server" }, offlineEngine: { value: true, setBy: "project" } });
    expect(Object.keys(derived.recordings)).toEqual(["value", "setBy"]);
    expect(Object.keys(derived.offlineEngine)).toEqual(["value", "setBy"]);
    expect(fluxNodeOfflineSettingsOf({})).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } });
  });

  it("says what the last pass after the draft found, with the settings and who set them", () => {
    const result = fluxNodeOfflineResult({ simulation: { verdict: "failed", flags: 1 }, rows: { outcome: { passed: 2, failed: 1, notCovered: 0, verdict: "One recording failed." }, note: undefined }, settings, started: true });
    expect(result).toEqual({ ran: true, verdict: "One recording failed.", passed: 2, failed: 1, notCovered: 0, settings });
    expect(fluxNodeRunOfflineSchema.safeParse(result).success).toBe(true);
  });

  it("says plainly why it did not run", () => {
    expect(fluxNodeOfflineResult({ simulation: undefined, rows: { outcome: undefined, note: undefined }, settings, started: true })).toMatchObject({ ran: false, passed: 0, note: "The offline engine is turned off (set by run)." });
    expect(fluxNodeOfflineResult({ simulation: undefined, rows: undefined, settings, started: false }).note).toMatch(/did not start an attempt/u);
    const noted = fluxNodeOfflineResult({ simulation: { verdict: "not_run", flags: 0 }, rows: { outcome: undefined, note: "There were no recordings to run against." }, settings, started: true });
    expect(noted).toMatchObject({ ran: false, verdict: "Not run.", note: "There were no recordings to run against." });
    expect(fluxNodeRunOfflineSchema.safeParse(noted).success).toBe(true);
  });

  it("hears only the offline rows of the run's own project and Flow", async () => {
    const rows = fluxNodeOfflineRows({ projectId: "p1", flowId: "f1" });
    const emit = (flowId: string, offline: ClientGatewayActivityOffline) => runWithAutomationStudioActivity({ kind: "build", id: flowId, projectId: "p1", flowId }, async () => {
      emitAutomationStudioActivity({ phase: "building", label: "Checked", detail: { kind: "offline", title: "Checked", offline } });
    });
    await emit("f2", { phase: "ended", scope: "after_draft", outcome: { passed: 9, failed: 9, notCovered: 9, verdict: "Other." } });
    await emit("f1", { phase: "ended", scope: "tool", outcome: { passed: 1, failed: 0, notCovered: 0, verdict: "Tool pass." } });
    await emit("f1", { phase: "ended", scope: "after_draft", outcome: { passed: 3, failed: 0, notCovered: 1, verdict: "Every recording passed." } });
    rows.stop();
    await emit("f1", { phase: "ended", scope: "after_draft", outcome: { passed: 0, failed: 5, notCovered: 0, verdict: "Late." } });
    expect(rows.outcome).toEqual({ passed: 3, failed: 0, notCovered: 1, verdict: "Every recording passed." });
  });
});
