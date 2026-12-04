// Test support: what the scripted model decides on the kiosk's tickets (t1138), one ticket bought and its run over.
import type { JsonObject } from "../../../../../../../core/index.ts";
import { kioskAction, kioskComplete, shownId, type KioskDecision } from "../../../../../../tests/kiosk-fluxnode-lane.ts";

export const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
export const open = (run = "1"): KioskDecision => (request) => kioskAction(`open-ferry-${run}`, "tap", { target: shownId(request, "Night ferry") });
export const pay = (run = "1"): KioskDecision => (request) => kioskAction(`pay-${run}`, "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]);
export const done = (run = "1"): KioskDecision => (request) => kioskAction(`done-${run}`, "tap", { target: shownId(request, "Done") });
export const BOUGHT = kioskComplete("Bought one Night ferry ticket.");
export const BUY_FERRY: readonly KioskDecision[] = [NO_DATA, open(), pay(), done(), BOUGHT];
/** Never reached by a run that was stopped; a run that reaches one made a call it should not have. */
export const PAST: readonly KioskDecision[] = Array.from({ length: 4 }, (_, index) => kioskAction(`past-${index}`, "tap", { target: `n${index}` }));
