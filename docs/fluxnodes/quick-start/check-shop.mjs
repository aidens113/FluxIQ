// check-shop.mjs
import assert from "node:assert/strict";
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import shop from "./shop.mjs";

// Two recorded pages, and what moves the shop from one to the other.
const mugLink = { ref: "mug-link", attributes: { type: "link", text: "Coffee mug, 12.50", name: "mug" }, actions: ["click"] };
const buyButton = { ref: "buy-button", attributes: { type: "button", text: "Buy for 12.50", name: "buy" }, actions: ["buy"] };
const client = createTestEnvironmentClient(shop, {
  // `screens` is the option's name whatever the environment is. Here each one is a page.
  screens: { home: { settled: true, nodes: [mugLink] }, mug: { settled: true, nodes: [buyButton] } },
  on: [{ action: "click", target: "mug-link", from: "home", to: "mug" }]
});

// Hand it the message the engine would send, and see what it did.
await client.attach({ send: async () => {} });
await client.receive({ type: "server.execute_action", payload: { commandId: "1", actionType: "shop.click", lasting: false, parameters: { target: "mug-link" } } });
assert.equal(client.screen(), "mug");
console.log("The shop environment works.");
