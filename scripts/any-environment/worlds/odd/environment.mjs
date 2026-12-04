// The odd world's environment: a small cabinet whose definition is allowed and unusual.
//
// Its identity attribute is named `key` and is never shown to the model. Its one lasting action
// that sets a number is named `set_number`. Its notes are data whose cells name a node's own ref
// and use words a client's own screening might take for something to hold back.

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  id: "odd",
  runtime: "odd",
  title: "Cabinet",

  attributes: {
    // The cabinet's own name for a drawer. It makes the id and is never shown.
    key: { weight: 60, compare: "exact" },
    label: { weight: 30, showToModel: true, modelFormat: "quoted" },
    // What the drawer holds, or the number a dial is at.
    stock: { showToModel: true },
    number: { showToModel: true }
  },
  identity: { idFrom: ["key"] },

  actions: {
    restock: {
      description: "Put a number of items into one drawer. The drawer then holds that number more than it did.",
      params: z.object({ target: environmentNodeId(), amount: z.number().int().min(1) }),
      lasting: "change"
    },
    set_number: {
      description: "Turn the dial to a whole number from 0 to 99.",
      params: z.object({ target: environmentNodeId(), value: z.number().int().min(0).max(99) }),
      lasting: "change"
    },
    notes: {
      description: "Read the cabinet's notes: every note, with the drawer it is about and what it says.",
      params: z.object({}),
      returns: "data"
    }
  },

  guidance: {
    instructions: "You are using a cabinet. Each line is a drawer, with what it holds, or the dial, with the number it is at."
  }
});
