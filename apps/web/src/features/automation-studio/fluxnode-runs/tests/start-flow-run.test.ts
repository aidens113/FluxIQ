// Starting a Flow's FluxNode run: bound to the Flow on screen through the SDK's `startFlowRun`, with the person's
// project as home, and never by a name the panel guessed or by a build or run endpoint of Core's own.

import { describe, expect, it } from "vitest";
import { flowRunRequest, startFlowRun } from "..";
import { fakeFluxNodeClient } from "./fake-fluxnode-client";

const flow = { projectId: "project.one", flowId: "flow.kettle" };

describe("starting the run of a Flow", () => {
  it("binds the run to the Flow itself, in the person's project, asking once at the start", async () => {
    const client = fakeFluxNodeClient();
    const started = await startFlowRun(client, flow);
    expect(started).toEqual({ ok: true, run: { runId: "run-1", name: "panel.flow.kettle" } });
    expect(client.started).toEqual([{ flowId: "flow.kettle", home: "project.one", context: { confirmActs: "at_start" } }]);
  });

  it("sends the start address only when one was given, trimmed", async () => {
    const client = fakeFluxNodeClient();
    await startFlowRun(client, { ...flow, start: " https://shop.example/ " });
    await startFlowRun(client, { ...flow, start: "  " });
    expect(client.started[0]).toMatchObject({ start: "https://shop.example/" });
    expect(client.started[1]).not.toHaveProperty("start");
  });

  it("carries the inputs, leaving empty ones out", async () => {
    const client = fakeFluxNodeClient();
    await startFlowRun(client, { ...flow, inputs: { query: "lamp" } });
    await startFlowRun(client, { ...flow, inputs: {} });
    expect(client.started[0]).toMatchObject({ inputs: { query: "lamp" } });
    expect(client.started[1]).not.toHaveProperty("inputs");
  });

  it("carries the run mode and budget as the run's options", async () => {
    const client = fakeFluxNodeClient();
    await startFlowRun(client, { ...flow, mode: "auto", budgetUsd: 0 });
    expect(client.started[0]).toMatchObject({ options: { mode: "auto", budgetUsd: 0 } });
  });

  it("guesses no FluxNode name and sends no spec", async () => {
    const client = fakeFluxNodeClient();
    await startFlowRun(client, flow);
    for (const key of ["name", "spec", "specHash"]) expect(client.started[0]).not.toHaveProperty(key);
  });

  it("gives the refusal's own words, and rethrows anything that is not a refusal", async () => {
    const refused = fakeFluxNodeClient({ refuseAll: { apiCode: "forbidden", message: "This person may not run FluxNodes." } });
    expect(await startFlowRun(refused, flow)).toEqual({ ok: false, error: "This person may not run FluxNodes." });
    const lost = { startFlowRun: async () => { throw new Error("network down"); } } as any;
    await expect(startFlowRun(lost, flow)).rejects.toThrow("network down");
  });

  it("builds the request beside the Flow", () => {
    expect(flowRunRequest({ ...flow, start: "https://shop.example/", mode: "explore", idempotencyKey: "k1" })).toEqual({ start: "https://shop.example/", options: { mode: "explore" }, idempotencyKey: "k1", context: { confirmActs: "at_start" } });
  });
});
