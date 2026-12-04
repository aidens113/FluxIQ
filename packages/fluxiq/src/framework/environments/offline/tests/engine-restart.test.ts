// @fluxiq-test-group real-sql
// An engine that stops under a run, and the run's client coming back to the engine that starts again (t1142), through
// the same real path as `./client-reconnect.test.ts`. The run waits for a person, as every run an engine stopped under
// does; resumed, it goes on with the client where it stands and reaches its result, with no act made twice.
//
// What this does not show: the attempt is then in two recordings, one per engine, and each holds only its part.
// They are not read as one (`docs/architecture/environments.md`, "A client that leaves and comes back").
import { defineFluxNode } from "@fluxiq/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { kioskAction, kioskComplete, shownId } from "../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../tests/kiosk-ticket-screens.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { reconnectingKioskLane } from "./reconnecting-kiosk-lane.ts";

vi.setConfig({ testTimeout: 600_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
const node = () => defineFluxNode({ name: "kiosk.night-ferry", runtime: kioskEnvironment.runtime, goal: "Buy one Night ferry ticket, then press Done to go back to the ticket list.", start: "ticket list", scope: { acts: ["money"] } });

describe("an engine that stops under a run and starts again", () => {
  it("leaves the run waiting, and resumed it goes on with the client that came back, with no act made twice", async () => {
    const lane = await reconnectingKioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    let restarted: Promise<void> | undefined;
    lane.arm([
      NO_DATA,
      (request) => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") }),
      () => {
        restarted = lane.restart();
        return kioskComplete("The engine stops while this is being decided, so nobody hears it.");
      }
    ]);
    // The program's own stream goes with the engine; what it was told of the run by then is not what this shows.
    const started = lane.sdk.run(node(), {}, { overrides: { budgetUsd: 0.05 } }).catch(() => undefined);
    await vi.waitFor(() => { expect(restarted).toBeDefined(); }, { timeout: 120_000 });
    await restarted;
    // The client is back on the new engine by the token it holds: it was paired once.
    expect(lane.pairings()).toBe(1);
    const [run] = (await lane.sdk.listRuns()).runs;
    const waiting = await lane.resultOf(run!.runId);
    expect(waiting).toMatchObject({ status: "waiting_for_person", waitingReason: "person", resumeHandle: expect.any(String) });

    lane.arm([
      (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
      (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }),
      kioskComplete("Bought one Night ferry ticket and went back to the ticket list.")
    ]);
    const resumed = await lane.sdk.resume(node(), waiting.resumeHandle!);
    expect(resumed).toMatchObject({ status: "achieved", outputs: { acts: [expect.objectContaining({ classes: ["move_money"], state: "landed" })] } });
    expect((await lane.resultOf(resumed.runId)).attemptId).toBe(waiting.attemptId);
    expect(lane.performed.map((act) => act.action)).toEqual(["tap", "pay", "tap"]);
    await started;
  });
});
