// The commands world's environment: a storeroom keeper that is spoken to in commands.
//
// There is nothing to see. A view of the storeroom holds no nodes at all: everything is asked for
// with a command that takes parameters, and everything is answered as data. The answer of one
// command is the parameter of the next: a part is looked up by its name, which answers its code,
// and every other command names a part by that code.

import { defineEnvironment, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  id: "commands",
  runtime: "commands",
  title: "Storeroom keeper",

  // No view of this world ever holds a node. `defineEnvironment` still wants one attribute and an
  // identity made of it (`environment.empty_id_from`), so this one is declared and never sent.
  attributes: {
    nothing: { weight: 1, showToModel: false }
  },
  identity: { idFrom: ["nothing"] },

  actions: {
    find: {
      description: "Look a part up by its exact name. Answers the part's code, its name, its shelf and how many units are on hand. Answers no rows when no part has that name.",
      params: z.object({ name: z.string().min(1) }),
      returns: "data"
    },
    take: {
      description: "Take units of one part out of the storeroom. The part is named by its code. Answers the slip written for it: the slip's number, the part's code, how many were taken and how many are left.",
      params: z.object({ code: z.string().min(1), count: z.number().int().min(1) }),
      returns: "data",
      lasting: "change"
    },
    count: {
      description: "Count one part. The part is named by its code. Answers the part's code and how many units are on hand now.",
      params: z.object({ code: z.string().min(1) }),
      returns: "data"
    },
    shelf: {
      description: "Read one shelf: every part on it, in the storeroom's own order, each with its code, its name and how many units are on hand.",
      params: z.object({ shelf: z.string().min(1) }),
      returns: "data"
    }
  },

  guidance: {
    instructions: "You are speaking to a storeroom keeper. There is nothing to look at: you give a command with its parameters and read its answer. A part is named by its code in every command but the one that looks a part up by its name, so look a part up first when you know only its name."
  }
});
