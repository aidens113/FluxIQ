// shop-client.mjs
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import shop from "./shop.mjs";

// A pretend website, held in memory. A real client reads a real page, app or device instead.
// `ref` is your own name for a node. FluxIQ hands it back to you and never shows it to the model.
const pages = new Map([
  ["home", [
    { ref: "mug-link", attributes: { type: "link", text: "Coffee mug, 12.50", name: "mug" }, actions: ["click"] },
    { ref: "notebook-link", attributes: { type: "link", text: "Notebook, 4.00", name: "notebook" }, actions: ["click"] }
  ]],
  ["mug", [{ ref: "buy-button", attributes: { type: "button", text: "Buy for 12.50", name: "buy" }, actions: ["buy"] }]],
  ["notebook", [{ ref: "buy-button", attributes: { type: "button", text: "Buy for 4.00", name: "buy" }, actions: ["buy"] }]],
  ["order-placed", [{ ref: "home-link", attributes: { type: "link", text: "Order placed. Back to the shop", name: "home" }, actions: ["click"] }]]
]);
// Which page each node leads to.
const leadsTo = new Map([["mug-link", "mug"], ["notebook-link", "notebook"], ["buy-button", "order-placed"], ["home-link", "home"]]);
let page = "home";

const client = createEnvironmentClient(shop, {
  // Where the engine listens for clients.
  connection: { url: "ws://127.0.0.1:4777/client" },
  // This client's own id. Keep it the same, and a person approves this client only once.
  clientId: "shop-1",

  // FluxIQ asks: what is on the page now? `settled: true` means it has stopped changing.
  capture: () => ({ settled: true, nodes: pages.get(page) ?? [] }),

  // FluxIQ says: do this action. `refs.target` is the `ref` of the node it chose.
  perform: (action, refs) => {
    console.log(`${action} ${refs.target}`);
    page = leadsTo.get(refs.target ?? "") ?? page;
    return {};
  },

  // The first time, a person approves this client (step 4).
  onPairing: (code) => console.log(`Waiting for approval. Code: ${code}`)
});

await client.start();
