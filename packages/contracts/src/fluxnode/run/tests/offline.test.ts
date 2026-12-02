// The offline engine's pieces on the run: the event, the result's `offline` block and the context's clientSettings.
import { describe, expect, it } from "vitest";
import { FLUXNODE_RUN_EVENT_TYPES, FLUXNODE_SETTING_SOURCES, parseFluxNodeRunEvent, parseFluxNodeRunRequest, parseFluxNodeRunResult } from "../index.ts";

const COMMON = { runId: "run_1", seq: 1, at: 1_000 };
const OUTCOME = { passed: 3, failed: 0, notCovered: 1, verdict: "All covered recordings passed" };
const SETTINGS = { recordings: { value: true, setBy: "default" }, offlineEngine: { value: false, setBy: "client" } };
const RESULT = {
  runId: "run_1",
  name: "market.cheapest-listings",
  specHash: "b".repeat(64),
  flowId: "flow_9",
  flowPath: "market/cheapest-listings",
  status: "achieved",
  verdict: { label: "confirmed", by: "check" },
  path: "replayed",
  cost: { calls: 0, tokens: 0, usd: 0 },
  timings: { startedAt: 1_000, endedAt: 4_000, durationMs: 3_000 }
};

describe("offline event", () => {
  it("is a run event type and takes both phases and scopes", () => {
    expect(FLUXNODE_RUN_EVENT_TYPES).toContain("offline");
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", phase: "started", scope: "after_draft" }).ok).toBe(true);
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", phase: "ended", scope: "tool", outcome: OUTCOME, note: "Checked the tool offline." }).ok).toBe(true);
  });

  it("refuses an unknown phase or scope, a bad outcome, an extra key and a missing phase", () => {
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", phase: "paused", scope: "tool" }).ok).toBe(false);
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", phase: "started", scope: "everything" }).ok).toBe(false);
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", phase: "ended", scope: "tool", outcome: { ...OUTCOME, passed: -1 } }).ok).toBe(false);
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", phase: "ended", scope: "tool", outcome: { passed: 1, failed: 0, notCovered: 0 } }).ok).toBe(false);
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", phase: "started", scope: "tool", extra: 1 }).ok).toBe(false);
    expect(parseFluxNodeRunEvent({ ...COMMON, type: "offline", scope: "tool" }).ok).toBe(false);
  });
});

describe("result offline block", () => {
  it("is optional and accepts a full block", () => {
    expect(parseFluxNodeRunResult(RESULT).ok).toBe(true);
    expect(parseFluxNodeRunResult({ ...RESULT, offline: { ran: true, verdict: "passed", passed: 3, failed: 0, notCovered: 1, note: "Ok.", settings: SETTINGS } }).ok).toBe(true);
    expect(parseFluxNodeRunResult({ ...RESULT, offline: { ran: false, passed: 0, failed: 0, notCovered: 0, settings: SETTINGS } }).ok).toBe(true);
  });

  it("names every setting source and refuses others, missing settings and extra keys", () => {
    expect(FLUXNODE_SETTING_SOURCES).toEqual(["default", "server", "workspace", "project", "client", "fluxnode", "run"]);
    for (const setBy of FLUXNODE_SETTING_SOURCES) {
      expect(parseFluxNodeRunResult({ ...RESULT, offline: { ran: true, passed: 0, failed: 0, notCovered: 0, settings: { ...SETTINGS, recordings: { value: true, setBy } } } }).ok, setBy).toBe(true);
    }
    const base = { ran: true, passed: 0, failed: 0, notCovered: 0, settings: SETTINGS };
    expect(parseFluxNodeRunResult({ ...RESULT, offline: { ...base, settings: { ...SETTINGS, recordings: { value: true, setBy: "admin" } } } }).ok).toBe(false);
    expect(parseFluxNodeRunResult({ ...RESULT, offline: { ...base, settings: { recordings: SETTINGS.recordings } } }).ok).toBe(false);
    expect(parseFluxNodeRunResult({ ...RESULT, offline: { ...base, passed: -1 } }).ok).toBe(false);
    expect(parseFluxNodeRunResult({ ...RESULT, offline: { ...base, extra: 1 } }).ok).toBe(false);
    expect(parseFluxNodeRunResult({ ...RESULT, offline: { passed: 0, failed: 0, notCovered: 0, settings: SETTINGS } }).ok).toBe(false);
  });
});

describe("context clientSettings", () => {
  it("takes the offline switches and any behaviour setting a client may set, and refuses bad values, unknown keys and access settings", () => {
    expect(parseFluxNodeRunRequest({ name: "a", context: { clientSettings: {} } }).ok).toBe(true);
    expect(parseFluxNodeRunRequest({ name: "a", context: { clientSettings: { recordings: false, offlineEngine: true } } }).ok).toBe(true);
    expect(parseFluxNodeRunRequest({ name: "a", context: { clientSettings: { recordings: "off" } } }).ok).toBe(false);
    expect(parseFluxNodeRunRequest({ name: "a", context: { clientSettings: { humanness: 1, budgetUsd: 2 } } }).ok).toBe(true);
    expect(parseFluxNodeRunRequest({ name: "a", context: { clientSettings: { colour: 1 } } }).ok).toBe(false);
    expect(parseFluxNodeRunRequest({ name: "a", context: { clientSettings: { permissions: { askAtStart: "always" } } } }).ok).toBe(false);
  });
});
