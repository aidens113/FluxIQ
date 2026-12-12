// The hub world's environment: a home hub. Every device value is one flat node, with nothing
// inside it. Some values change by themselves (a temperature drifts, a clock runs).

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  id: "hub",
  runtime: "hub",
  title: "Home hub",

  attributes: {
    // What sort of value this is: a reading, a number, a choice or a switch.
    type: { weight: 10 },
    // The hub's own address for the value. It makes the id and is never shown.
    address: { weight: 60, compare: "exact", showToModel: false },
    name: { weight: 30, modelFormat: "quoted" },
    // The value now. It carries no weight, because it changes.
    value: {},
    unit: {},
    // For a number: the least and most it takes. For a choice: what can be chosen.
    range: {},
    choices: {}
  },

  identity: { idFrom: ["address"] },

  actions: {
    set: {
      description: "Set a number value, such as a target temperature or a brightness, within its range.",
      params: z.object({ target: environmentNodeId(), value: z.number() }),
      lasting: "change"
    },
    choose: {
      description: "Choose one of a choice value's listed choices.",
      params: z.object({ target: environmentNodeId(), choice: z.string().min(1) }),
      lasting: "change"
    },
    switch: {
      description: "Switch something on or off.",
      params: z.object({ target: environmentNodeId(), on: z.boolean() }),
      lasting: "change"
    },
    schedule: {
      description: "Read the hub's weekly schedule: every entry, with its day, its time, the value it sets and the setting.",
      params: z.object({}),
      returns: "data"
    },
    wait_until: {
      description: "Wait until a reading is at least a number, then answer with the hub as it stands. It fails at once when nothing is moving the reading toward that number.",
      params: z.object({ target: environmentNodeId(), atLeast: z.number() })
    }
  },

  recording: {
    "value.set": (event) => (event.payload?.node && typeof event.payload.value === "number" ? { action: "set", params: { target: event.payload.node, value: event.payload.value } } : null),
    "choice.chosen": (event) => (event.payload?.node && typeof event.payload.choice === "string" ? { action: "choose", params: { target: event.payload.node, choice: event.payload.choice } } : null),
    "switch.toggled": (event) => (event.payload?.node && typeof event.payload.on === "boolean" ? { action: "switch", params: { target: event.payload.node, on: event.payload.on } } : null)
  },

  guidance: {
    instructions: "You are using a home hub. Each line is one value of one device, with what it reads now. Readings change by themselves. To wait for a reading, use the wait action on it rather than looking again."
  }
});
