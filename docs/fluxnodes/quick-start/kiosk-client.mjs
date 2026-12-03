// kiosk-client.mjs
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import kiosk from "./kiosk.mjs";

// A pretend kiosk, held in memory. Yours is a real device or program.
// `ref` is your own name for a node. FluxIQ hands it back to you and never shows it to the model.
const screens = new Map([
  ["menu", [
    { ref: "day", attributes: { role: "button", label: "Day pass, 12.50", slot: "1" }, actions: ["press"] },
    { ref: "week", attributes: { role: "button", label: "Week pass, 40.00", slot: "2" }, actions: ["press"] }
  ]],
  ["day-checkout", [{ ref: "pay", attributes: { role: "button", label: "Pay 12.50", slot: "3" }, actions: ["pay"] }]],
  ["week-checkout", [{ ref: "pay", attributes: { role: "button", label: "Pay 40.00", slot: "3" }, actions: ["pay"] }]],
  ["printed", [{ ref: "back", attributes: { role: "button", label: "Ticket printed. Back to menu", slot: "4" }, actions: ["press"] }]]
]);
// Which screen each node leads to.
const leadsTo = new Map([["day", "day-checkout"], ["week", "week-checkout"], ["pay", "printed"], ["back", "menu"]]);
let screen = "menu";

const client = createEnvironmentClient(kiosk, {
  // Where the engine listens for clients.
  connection: { url: "ws://127.0.0.1:4777/client" },
  // This kiosk's own id. Keep it the same, and a person approves this client only once.
  clientId: "kiosk-1",

  // FluxIQ asks: what does the kiosk show now? `settled: true` means it has stopped changing.
  capture: () => ({ settled: true, nodes: screens.get(screen) ?? [] }),

  // FluxIQ says: do this action. `refs.target` is the `ref` of the node it chose.
  perform: (action, refs) => {
    console.log(`${action} ${refs.target}`);
    screen = leadsTo.get(refs.target ?? "") ?? screen;
    return {};
  },

  // The first time, a person approves this client (step 4).
  onPairing: (code) => console.log(`Waiting for approval. Code: ${code}`)
});

await client.start();
