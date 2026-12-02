// The panel assistant's building and running capabilities are FluxNode runs through the SDK client, and the
// capabilities that only existed for the old runtime-session and build endpoints are gone. A fake client stands in
// for the SDK; a recording transport proves no old endpoint is called.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProgramCommandTransport } from "../../../data/program-transport";
import { replacePanelFluxNodeClient } from "../../../fluxnode-runs";
import { fakeFluxNodeClient } from "../../../fluxnode-runs/tests/fake-fluxnode-client";
import { dispatchPanelCapability } from "../index";
import { panelCapabilities, panelCapability } from "../registry";

afterEach(() => replacePanelFluxNodeClient(null));

const NAMED = { ok: true, payload: { flow: { metadata: { fluxNode: { spec: { name: "chat.abc", goal: "Check the kettle price", start: "https://shop.example/" } } } } } };

function recording(answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const post = vi.fn(async (endpoint: string) => {
    calls.push(endpoint);
    if (endpoint in answers) return answers[endpoint];
    if (endpoint === "get-flow-metadata-detail") return NAMED;
    if (endpoint === "list-flow-instructions") return { ok: true, payload: { instructions: [{ body: "Check the kettle price" }] } };
    return { ok: true, payload: {} };
  });
  return { api: { get: vi.fn(), post } as unknown as ProgramCommandTransport, calls };
}

const OLD_ENDPOINTS = ["generate-flow-bootstrap-adaptation", "run-runtime-session", "start-runtime-session", "cancel-runtime-session", "cancel-flow-bootstrap", "pause-runtime-session", "resume-runtime-session", "get-runtime-run-control", "run-project-part", "replay-policy-against-recording", "carry-on-task-attempt", "run-task-again"];

describe("what the assistant can no longer do, because a FluxNode run replaces it", () => {
  it("has no capability for opening a run without running it, or for pausing one between steps", () => {
    expect(panelCapability("run.start")).toBeNull();
    expect(panelCapability("run.pause")).toBeNull();
  });

  it("declares none of the old build or run endpoints on any capability", () => {
    const declared = panelCapabilities().flatMap((capability) => capability.endpoints);
    for (const endpoint of OLD_ENDPOINTS) expect(declared, endpoint).not.toContain(endpoint);
  });

  it("marks exactly the building and running capabilities as FluxNode runs", () => {
    const ids = panelCapabilities().filter((capability) => capability.fluxNode).map((capability) => capability.id).sort();
    expect(ids).toEqual(["flow.build", "flow.explore", "flow.improve", "run.cancel", "run.execute", "run.progress", "run.resume", "run.takeControl"]);
  });
});

describe("building from the assistant", () => {
  it("builds by running the Flow itself, and says how the run ended", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const { api, calls } = recording();
    const dispatch = await dispatchPanelCapability({ transport: api, projectId: "p1", flowId: "f1" }, { capabilityId: "flow.build", arguments: { start: "https://shop.example/" } });
    expect(dispatch.outcome).toMatchObject({ status: "done", summary: expect.stringContaining("I got what you asked for") });
    expect(client.started).toEqual([{ flowId: "f1", home: "p1", start: "https://shop.example/", options: { mode: "auto" }, context: { confirmActs: "at_start" } }]);
    for (const endpoint of OLD_ENDPOINTS) expect(calls).not.toContain(endpoint);
  });

  it("explores fresh, and says in words when it cannot start", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const { api } = recording();
    const explored = await dispatchPanelCapability({ transport: api, projectId: "p1", flowId: "f1" }, { capabilityId: "flow.explore" });
    expect(explored.outcome.status).toBe("done");
    expect(client.started[0]).toMatchObject({ flowId: "f1", home: "p1", options: { mode: "explore" } });
    replacePanelFluxNodeClient(fakeFluxNodeClient({ refuseAll: { apiCode: "invalid_request", message: "Say where this should start: the website address it begins on." } }));
    const refused = await dispatchPanelCapability({ transport: api, projectId: "p1", flowId: "f1" }, { capabilityId: "flow.build" });
    expect(refused.outcome).toMatchObject({ status: "failed", error: "Say where this should start: the website address it begins on." });
  });
});

describe("running and holding a run from the assistant", () => {
  it("starts the Flow itself as a run and names it, without waiting for its end", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const { api, calls } = recording();
    const dispatch = await dispatchPanelCapability({ transport: api, projectId: "p1", flowId: "f1" }, { capabilityId: "run.execute", arguments: { inputs: { query: "kettle" } } });
    expect(dispatch.outcome).toEqual({ status: "done", summary: "The Flow is running (run run-1).", payload: { runId: "run-1", name: "panel.f1" } });
    expect(client.started[0]).toMatchObject({ flowId: "f1", home: "p1", inputs: { query: "kettle" } });
    expect(calls).toEqual([]);
    for (const endpoint of OLD_ENDPOINTS) expect(calls).not.toContain(endpoint);
  });

  it("stops, takes control and hands the page back through the run's own calls", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const { api } = recording();
    const context = { transport: api, projectId: "p1", runId: "run-1" };
    expect((await dispatchPanelCapability(context, { capabilityId: "run.cancel" })).outcome).toMatchObject({ status: "done", summary: "Stopped the run." });
    expect((await dispatchPanelCapability(context, { capabilityId: "run.takeControl" })).outcome).toMatchObject({ status: "done" });
    expect((await dispatchPanelCapability(context, { capabilityId: "run.resume" })).outcome).toMatchObject({ status: "done" });
    expect(client.stopped).toEqual(["run-1"]);
    expect(client.controls).toEqual([{ runId: "run-1", action: "take_over" }, { runId: "run-1", action: "hand_back" }]);
  });

  it("says a refused take-over in the refusal's words", async () => {
    replacePanelFluxNodeClient(fakeFluxNodeClient({ failControl: "That run is not live." }));
    const { api } = recording();
    const dispatch = await dispatchPanelCapability({ transport: api, projectId: "p1", runId: "run-1" }, { capabilityId: "run.takeControl" });
    expect(dispatch.outcome).toMatchObject({ status: "failed", error: "That run is not live." });
  });

  it("says whether a run is still going", async () => {
    replacePanelFluxNodeClient(fakeFluxNodeClient());
    const { api } = recording();
    const dispatch = await dispatchPanelCapability({ transport: api, projectId: "p1", runId: "run-1" }, { capabilityId: "run.progress" });
    expect(dispatch.outcome).toMatchObject({ status: "done", summary: "It is still running." });
  });
});
