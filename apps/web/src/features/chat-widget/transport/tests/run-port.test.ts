// Stop, Take over and Hand back go through the FluxNode run port (the SDK client), never through Core's build
// and session endpoints, and each press that moved a run tells the rest of the panel (`runtime-run.changed`).

import { describe, expect, it } from "vitest";
import type { ChatResult, FluxNodeRunPort } from "@fluxiq/ui-components";
import { subscribeToAutomationStudioMutations } from "../../../automation-studio/stores";
import { createRunPort } from "../run-port";

function fakeFluxNodes(refuse?: string) {
  const calls: unknown[][] = [];
  const answer = (): ChatResult<void> => (refuse ? { ok: false, code: "failed", sentence: refuse } : { ok: true, value: undefined });
  const port = {
    stop: async (runId: string) => {
      calls.push(["stop", runId]);
      return answer();
    },
    control: async (runId: string, action: string) => {
      calls.push(["control", runId, action]);
      return answer();
    }
  } as unknown as FluxNodeRunPort;
  return { port, calls };
}

function running(refuse?: string) {
  const heard: unknown[] = [];
  const stop = subscribeToAutomationStudioMutations((transaction) => heard.push(transaction.mutation), { kinds: ["runtime-run.changed"] });
  const fake = fakeFluxNodes(refuse);
  return { ...fake, port: createRunPort(fake.port, { projectId: () => "p1" }), heard, stop };
}

describe("the panel chat's run port", () => {
  it("stops, takes over and hands back through the FluxNode port, and tells the panel the run moved", async () => {
    const { port, calls, heard, stop } = running();
    expect(await port.stop({ projectId: "p1", runId: "run-1" })).toEqual({ ok: true, value: { cancellationRequested: true } });
    await port.takeOver({ projectId: "p1", runId: "run-2" });
    await port.handBack({ projectId: "p1", runId: "run-3" });
    stop();
    expect(calls).toEqual([["stop", "run-1"], ["control", "run-2", "take_over"], ["control", "run-3", "hand_back"]]);
    expect(heard).toEqual([
      { kind: "runtime-run.changed", projectId: "p1", runId: "run-1" },
      { kind: "runtime-run.changed", projectId: "p1", runId: "run-2" },
      { kind: "runtime-run.changed", projectId: "p1", runId: "run-3" }
    ]);
  });

  it("tells nobody when the FluxNode port refuses, and passes its words on", async () => {
    const { port, heard, stop } = running("That run is not yours.");
    expect(await port.stop({ projectId: "p1", runId: "run-1" })).toMatchObject({ ok: false, sentence: "That run is not yours." });
    expect(await port.takeOver({ projectId: "p1", runId: "run-1" })).toMatchObject({ ok: false });
    stop();
    expect(heard).toEqual([]);
  });

  it("refuses in words a stop that names no run, and sends nothing", async () => {
    const { port, calls, stop } = running();
    expect(await port.stop({ projectId: "p1", flowId: "flow-7" })).toMatchObject({ ok: false, code: "invalid_request" });
    expect(await port.stop({ projectId: "p1" })).toMatchObject({ ok: false });
    stop();
    expect(calls).toEqual([]);
  });
});
