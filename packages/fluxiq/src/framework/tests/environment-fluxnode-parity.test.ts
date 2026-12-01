// @fluxiq-test-group real-sql
// Parity (environment-definition plan, phase 1 acceptance 5 and 7): a FluxNode on
// the made-up kiosk's runtime goes through Core's real build engine, the one the
// chat uses -- the FluxNode runner into `generateFlowBootstrapAdaptation`'s
// Answer First attempt -- with a scripted model and the test client from
// `@fluxiq/client-gateway-websocket` over Core's own client gateway
// (`./kiosk-fluxnode-lane.ts`). The model reads ids off the views it is sent and
// acts through `core.run_node`; nothing here stands in for the engine. Last, a
// recorded act the client sends over the gateway maps to the action it names.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../core/index.ts";
import { KIOSK_OWNER, kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision } from "./kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "./kiosk-ticket-screens.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** An action-only task declares that it asks for no data, as Core's completion check requires of every task. */
const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };

/** The model's whole first exploration: open Night ferry, pay 18, press Done, and say it is done. */
const BUY_FERRY: readonly KioskDecision[] = [
  NO_DATA,
  (request) => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") }),
  (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
  (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }),
  kioskComplete("Bought one Night ferry ticket and went back to the ticket list.")
];

describe("a FluxNode on an environment's runtime runs through Core's build engine", () => {
  it("explores through core.run_node on shown ids to achieved, judged, and saves the framework-drafted Flow with identities", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const first = await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });

    expect(first.result).toMatchObject({ status: "achieved", path: "explored", flowPath: "nodes/kiosk/night-ferry", verdict: { label: "confirmed", by: "judge" } });
    // Model calls: five decisions (the declaration, three acts, the completion) and one judge call; nothing else.
    expect(first.decisions).toHaveLength(5);
    expect(first.judgeCalls).toHaveLength(1);
    expect(first.asked).toHaveLength(6);
    expect(first.result.cost.calls).toBe(6);
    // The client received its own refs, on the screens it showed.
    expect(lane.client.performed()).toEqual([
      { action: "tap", refs: { target: "r-ticket-ferry" }, params: {}, screen: "list" },
      { action: "pay", refs: { target: "r-pay" }, params: { amount: 18 }, screen: "checkout" },
      { action: "tap", refs: { target: "r-done" }, params: {}, screen: "receipt" }
    ]);
    // Every act decision named its node by an id a view showed, never by a ref.
    for (const decision of first.decided.slice(1, 4)) expect(JSON.stringify(decision)).toMatch(/"target":"n[a-z0-9]{4,}"/u);

    // The Flow the framework drafted from the calls that worked, kept with the FluxNode: three action steps,
    // each target saved as its identity attributes, never the run's id or the client's ref.
    const exported = await lane.fluxNodes.exportFlow(KIOSK_OWNER, "kiosk.night-ferry", { pin: false });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    const saved = (exported.value.flow.saved as unknown as { steps: { actionId: string; disposition: string; ranWith?: JsonObject }[] }).steps.filter((step) => step.disposition === "kept");
    expect(saved.map((step) => step.actionId)).toEqual(["kiosk.tap", "kiosk.pay", "kiosk.tap"]);
    expect(saved.map((step) => (step.ranWith?.parameters as JsonObject).target)).toEqual([
      { attributes: { role: "row", text: "Night ferry", handle: "ticket-ferry", path: "screen/tickets/1", area: { x: 10, y: 140, width: 300, height: 30 } } },
      { attributes: { role: "button", text: "Pay", handle: "pay", path: "screen/actions/pay", area: { x: 10, y: 400, width: 80, height: 30 } } },
      { attributes: { role: "button", text: "Done", handle: "done", path: "screen/done", area: { x: 10, y: 300, width: 80, height: 30 } } }
    ]);
    expect(JSON.stringify(saved.map((step) => step.ranWith))).not.toMatch(/r-(ticket|pay|done)/u);
    expect((saved[1]?.ranWith?.parameters as JsonObject).amount).toBe(18);
  });

  it("later attempts replay the saved Flow by identity on moved controls: a judged whole run, then one with zero model calls", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    expect(lane.client.screen()).toBe("list-moved");

    const judged = await lane.run({ name: "kiosk.night-ferry" });
    expect(judged.result).toMatchObject({ status: "achieved", path: "replayed", verdict: { label: "confirmed", by: "judge" } });
    expect(judged.decisions).toHaveLength(0);
    expect(judged.judgeCalls).toHaveLength(1);
    expect(judged.asked).toHaveLength(1);

    const unjudged = await lane.run({ name: "kiosk.night-ferry", options: { judge: "off" } });
    expect(unjudged.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(unjudged.asked).toHaveLength(0);
    // Every control moved and has a new ref; each was found again by identity.
    const opened = { action: "tap", refs: { target: "r-ticket-ferry-moved" }, params: {}, screen: "list-moved" };
    const paid = { action: "pay", refs: { target: "r-pay-moved" }, params: { amount: 18 }, screen: "checkout-moved" };
    const done = { action: "tap", refs: { target: "r-done-moved" }, params: {}, screen: "receipt-moved" };
    expect(lane.client.performed().slice(3)).toEqual([opened, paid, done, opened, paid, done]);
  });

  it("asks the permission gate for a lasting act: granted by the FluxNode's scope it is dispatched, outside it it never is", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const granted = await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    expect(granted.result.status).toBe("achieved");
    // The gate read the act's declaration and the act record kept it as landed.
    expect(granted.result.outputs).toEqual({ acts: [expect.objectContaining({ classes: ["move_money"], state: "landed" })] });
    expect(lane.client.performed().filter((act) => act.action === "pay")).toEqual([{ action: "pay", refs: { target: "r-pay" }, params: { amount: 18 }, screen: "checkout" }]);

    const told: string[] = [];
    const denied = await lane.run({ spec: kioskSpec({ name: "kiosk.night-ferry-unpaid", scope: { acts: [] } }) }, {
      script: [
        NO_DATA,
        (request) => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") }),
        // The model declares nothing lasting: the environment's own declaration (`pay` is `lasting: "money"`) reaches the gate.
        (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }),
        (request) => {
          told.push(JSON.stringify(request.context.evidenceLoop?.evidence ?? null));
          // Declared, the act is outside the FluxNode's scope and is refused before the environment hears of it.
          return kioskAction("pay-declared", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]);
        },
        (request) => {
          told.push(JSON.stringify(request.context.evidenceLoop?.evidence ?? null));
          return kioskComplete("Could not pay.");
        }
      ]
    });
    expect(denied.result.status).not.toBe("achieved");
    // Nothing paid: the only act the client saw in this run is opening the checkout.
    expect(lane.client.performed().slice(3)).toEqual([{ action: "tap", refs: { target: "r-ticket-ferry-moved" }, params: {}, screen: "list-moved" }]);
    expect(told).toHaveLength(2);
    expect(told[0]).toContain("permission_required");
    expect(told[0]).toContain("move_money");
    expect(told[1]).toContain("answer_first.outside_scope");
  });
});

describe("a recorded act from the environment's client", () => {
  it("maps a recorded act the test client sends over the gateway to the action node it names, its control saved as identity", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const program = lane.fluxiq.programs.automationStudio;
    const project = await program.createProject({ name: "Kiosk recording", domainId: "kiosk" });
    const recordingId = "recording.kiosk.ferry";
    const ferry = lane.client.view().nodes.find((node) => node.attributes.role === "list")!.children!.find((node) => node.attributes.text === "Night ferry")!;
    await lane.send("client.start_recording", { recordingId, projectId: project.id, domainId: "kiosk", description: "A person opens the Night ferry ticket." });
    await lane.send("client.recording_event", { recordingId, domainId: "kiosk", eventType: "pressed", payload: { node: ferry as unknown as JsonObject } });
    await lane.send("client.stop_recording", { recordingId, projectId: project.id });

    const made = await program.createRecordingFlowProposals({ projectId: project.id, recordingId });
    expect(made.proposals).toHaveLength(1);
    expect(made.proposals[0]!.candidates.map((candidate) => ({ outputId: candidate.outputId, parameters: candidate.parameters }))).toEqual([
      { outputId: "kiosk.tap", parameters: { target: { attributes: { role: "row", text: "Night ferry", handle: "ticket-ferry", path: "screen/tickets/1", area: { x: 10, y: 140, width: 300, height: 30 } } } } }
    ]);
    expect(JSON.stringify(made.proposals[0])).not.toContain("r-ticket-ferry");
  });
});
