// @fluxiq-test-group real-sql
// A client that leaves and comes back mid-run is one client (t1142), through the real gateway listener, the real
// `createEnvironmentClient` and `fluxiq.run` with a scripted model (`./reconnecting-kiosk-lane.ts`).
import { writeFileSync } from "node:fs";
import { defineFluxNode } from "@fluxiq/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientGatewayTraceMemoryStore } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { AutomationStudioFlowRecordingTraces, automationStudioFlowRecordingsOf } from "../../../automation-service/service/flow-recordings/index.ts";
import { kioskAction, kioskComplete, shownId, type KioskDecision } from "../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../tests/kiosk-ticket-screens.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { reconnectingKioskLane, type ReconnectingKioskLane } from "./reconnecting-kiosk-lane.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
const node = () => defineFluxNode({ name: "kiosk.night-ferry", runtime: kioskEnvironment.runtime, goal: "Buy one Night ferry ticket, then press Done to go back to the ticket list.", start: "ticket list", scope: { acts: ["money"] } });
const BUDGET = { overrides: { budgetUsd: 0.05 } };

describe("probe", () => {
  it("drop between acts", async () => {
    const lane = await reconnectingKioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const script: KioskDecision[] = [
      NO_DATA,
      (request) => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") }),
      (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
      (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }),
      kioskComplete("Bought one Night ferry ticket and went back to the ticket list.")
    ] as KioskDecision[];
    // Leave after the first act is answered: when the model is asked for the pay decision.
    const before = lane.readySessions();
    const original = script[2] as (request: never) => JsonObject;
    script[2] = ((request: never) => {
      lane.leave();
      return original(request);
    }) as KioskDecision;
    const model = lane.arm(script);
    const run = await lane.sdk.run(node(), {}, BUDGET);
    const result = await lane.resultOf(run.runId);
    const dump: string[] = [`status ${run.status} path ${"path" in run ? run.path : ""} ready ${before}->${lane.readySessions()}`, JSON.stringify(result.offline), JSON.stringify(lane.performed), `asked ${model.asked().length}`];
    await dumpTrace(lane, result, dump);
    writeFileSync(process.env.T1142_DUMP ?? "t1142-dump.txt", dump.join("\n"));
    expect(run.status).toBe("achieved");
  });
});

async function dumpTrace(lane: ReconnectingKioskLane, result: { projectId?: string | undefined; flowId?: string | undefined }, dump: string[]): Promise<void> {
  if (!result.projectId || !result.flowId) return;
  const recordings = await automationStudioFlowRecordingsOf(lane.fluxiq.programs.automationStudio).list(result.projectId, result.flowId);
  for (const recording of recordings) {
    const copied = await AutomationStudioFlowRecordingTraces.traceOf(recording, { asTraceId: recording.recordingId, into: new ClientGatewayTraceMemoryStore() });
    if (!copied) continue;
    const events = await copied.store.readEventRange(copied.traceId, 1, Number.MAX_SAFE_INTEGER);
    dump.push(`recording ${recording.recordingId} route ${recording.route}`);
    for (const event of events) {
      const value = event.payload.encoding === "json" ? JSON.stringify(event.payload.value) : event.payload.encoding === "text" ? event.payload.text : "";
      dump.push(`${event.sequence} ${event.session ?? "-"} ${event.kind} ${event.messageType} cmd=${event.correlation.commandId ?? ""} ${value.slice(0, 420)}`);
    }
  }
}
