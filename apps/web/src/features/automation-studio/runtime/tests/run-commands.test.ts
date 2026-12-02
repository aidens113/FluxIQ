// The commands the panel sends to a run, against a fake SDK client: each is the run's own call, and a refusal comes
// back in words while a lost connection says it may be tried again.

import { afterEach, describe, expect, it } from "vitest";
import { replacePanelFluxNodeClient } from "../../fluxnode-runs";
import { fakeFluxNodeClient } from "../../fluxnode-runs/tests/fake-fluxnode-client";
import { followRuntimeRun, handBackRuntimeRun, readRuntimeRun, startRuntimeRun, stopRuntimeRun, takeOverRuntimeRun } from "../run-commands";

afterEach(() => replacePanelFluxNodeClient(null));

describe("the run commands", () => {
  it("starts the Flow's FluxNode and follows the run to its result", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const started = await startRuntimeRun({ projectId: "p", flowId: "f" });
    expect(started).toEqual({ ok: true, run: { runId: "run-1", name: "panel.f" } });
    const ended = await followRuntimeRun("run-1");
    expect(ended).toMatchObject({ ok: true, result: { status: "achieved" } });
  });

  it("stops, takes over and hands back through the run's own calls", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    expect(await stopRuntimeRun("run-1")).toEqual({ ok: true });
    expect(await takeOverRuntimeRun("run-1")).toEqual({ ok: true });
    expect(await handBackRuntimeRun("run-1")).toEqual({ ok: true });
    expect(client.stopped).toEqual(["run-1"]);
    expect(client.controls).toEqual([{ runId: "run-1", action: "take_over" }, { runId: "run-1", action: "hand_back" }]);
  });

  it("reads a run's state as the server holds it", async () => {
    replacePanelFluxNodeClient(fakeFluxNodeClient());
    expect(await readRuntimeRun("run-1")).toMatchObject({ ok: true, state: { runId: "run-1", state: "running" } });
  });

  it("gives a refusal's words, and does not call it a lost connection", async () => {
    replacePanelFluxNodeClient(fakeFluxNodeClient({ failControl: "That run is not live." }));
    expect(await takeOverRuntimeRun("run-1")).toEqual({ ok: false, error: "That run is not live." });
    expect(await stopRuntimeRun("run-1")).toEqual({ ok: false, error: "That run is not live." });
  });

  it("says a lost connection may be tried again, and a refusal may not", async () => {
    replacePanelFluxNodeClient({ ...fakeFluxNodeClient(), control: async () => { throw Object.assign(new Error("The server could not be reached."), { code: "connection" }); } } as any);
    expect(await takeOverRuntimeRun("run-1")).toEqual({ ok: false, error: "The server could not be reached.", retryable: true });
    replacePanelFluxNodeClient(fakeFluxNodeClient({ failStart: "network down" }));
    expect(await startRuntimeRun({ projectId: "p", flowId: "f" })).toEqual({ ok: false, error: "network down", retryable: true });
    replacePanelFluxNodeClient(fakeFluxNodeClient({ refuseAll: { apiCode: "forbidden", message: "Not allowed." } }));
    expect(await startRuntimeRun({ projectId: "p", flowId: "f" })).toEqual({ ok: false, error: "Not allowed." });
  });
});
