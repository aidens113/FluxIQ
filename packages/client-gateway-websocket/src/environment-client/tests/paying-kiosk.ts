// A ticket kiosk that also takes payment: one act whose definition says
// it makes a lasting change (`pay`, moving money), for the tests of what a client answers about
// such an act when it no longer holds what became of it.
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export const payingKioskEnvironment = defineEnvironment({
  id: "kiosk",
  title: "Ticket kiosk",
  runtime: "kiosk",
  attributes: {
    role: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    text: { weight: 24, showToModel: true, modelFormat: "quoted" }
  },
  identity: { idFrom: ["role", "text"] },
  actions: {
    tap: { description: "Tap a control on the screen.", params: z.object({ target: environmentNodeId() }) },
    pay: { description: "Pay for the tickets chosen.", params: z.object({ target: environmentNodeId() }), lasting: "money" }
  },
  recording: {},
  guidance: { instructions: "The kiosk shows one screen at a time. Tap a control by its id." },
  words: { view: "screen", node: "control" }
});
