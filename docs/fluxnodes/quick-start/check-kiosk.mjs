// check-kiosk.mjs
import assert from "node:assert/strict";
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import kiosk from "./kiosk.mjs";

// Two recorded screens, and what moves the kiosk from one to the other.
const day = { ref: "day", attributes: { role: "button", label: "Day pass, 12.50", slot: "1" }, actions: ["press"] };
const pay = { ref: "pay", attributes: { role: "button", label: "Pay 12.50", slot: "3" }, actions: ["pay"] };
const client = createTestEnvironmentClient(kiosk, {
  screens: { menu: { settled: true, nodes: [day] }, checkout: { settled: true, nodes: [pay] } },
  on: [{ action: "press", target: "day", from: "menu", to: "checkout" }]
});

// Hand it the message the engine would send, and see what it did.
await client.attach({ send: async () => {} });
await client.receive({ type: "server.execute_action", payload: { commandId: "1", actionType: "kiosk.press", lasting: false, parameters: { target: "day" } } });
assert.equal(client.screen(), "checkout");
console.log("The kiosk environment works.");
