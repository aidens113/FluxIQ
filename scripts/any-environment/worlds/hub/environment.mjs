// The hub world's environment: a home hub. Every device value is one flat node, with nothing
// inside it. Some values change by themselves (a temperature drifts, a clock runs).

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  id: "hub",
  runtime: "hub",
  title: "Home hub",

  attributes: {
    // What sort of value this is: a reading, a number, a choice or a switch.
    kind: { weight: 10, showToModel: true },
    // The hub's own address for the value. It makes the id and is never shown.
    address: { weight: 60, compare: "exact" },
    name: { weight: 30, showToModel: true, modelFormat: "quoted" },
    // The value now. It carries no weight, because it changes.
    value: { showToModel: true },
    unit: { showToModel: true },
    // For a number: the least and most it takes. For a choice: what can be chosen.
    range: { showToModel: true },
    choices: { showToModel: true }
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

  guidance: {
    instructions: "You are using a home hub. Each line is one value of one device, with what it reads now. Readings change by themselves. To wait for a reading, use the wait action on it rather than looking again."
  }
});
