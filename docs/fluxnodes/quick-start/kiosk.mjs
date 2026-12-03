// kiosk.mjs
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  // The environment's id. Its actions are named after it: kiosk.press, kiosk.pay.
  id: "kiosk",
  // The name a FluxNode uses to say "run me here" (step 6). You choose it.
  runtime: "kiosk",
  // What people see it called.
  title: "Ticket kiosk",

  // What your client reports about each environment node (each thing on the screen).
  // `weight`: how much this counts when FluxIQ looks for the same node again later.
  // `showToModel`: the model may read it. Leave it out and the model never sees it.
  attributes: {
    role: { weight: 10, showToModel: true },
    label: { weight: 60, showToModel: true },
    slot: { weight: 30 }
  },

  // The attributes that identify a node. FluxIQ makes each node's id from them.
  identity: { idFrom: ["role", "slot"] },

  // What your client can do. `target` is the node to do it to.
  actions: {
    press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }) },
    // `lasting: "money"` says this one spends money, so a FluxNode needs permission to use it.
    pay: { description: "Pay with the card on file.", params: z.object({ target: environmentNodeId() }), lasting: "money" }
  },

  // What to tell the model about this place.
  guidance: { instructions: "You are using a ticket kiosk. Each line is one thing on its screen. Press a ticket to choose it." }
});
