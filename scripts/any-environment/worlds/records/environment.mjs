// The records world's environment: a records program on a desk computer. A ledger of 300 lines,
// listed 40 at a time, with boxes that narrow the list, and a pane that holds one open record.
//
// A line shows its name, its account and its number in the ledger. Two lines entered twice are alike
// in name and account, so only the line number tells them apart, as it does on a real program's screen.

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  id: "records",
  runtime: "records",
  title: "Records program",

  attributes: {
    // What sort of thing this is: a field, a switch, a button, a pane, a text, the list, a row.
    kind: { weight: 10, showToModel: true },
    // A control's own name, or a row's record name.
    label: { weight: 60, showToModel: true, modelFormat: "quoted" },
    // A row's account number. Two rows with other accounts are never the same row.
    account: { weight: 30, compare: "exact", showToModel: true },
    // A row's line in the ledger. It never changes, so it names a line whatever part or narrowing it is on.
    line: { weight: 40, compare: "exact", showToModel: true },
    // What a field, a switch or a text holds now. It carries no weight, because it changes.
    value: { showToModel: true },
    town: { showToModel: true },
    owed: { showToModel: true },
    opened: { showToModel: true },
    paused: { showToModel: true },
    limit: { showToModel: true },
    // On the list: which lines are on show, and which part that is.
    showing: { showToModel: true },
    part: { showToModel: true }
  },

  identity: { idFrom: ["kind", "label", "account", "line"] },

  actions: {
    type: {
      description: "Type text into a text field, in place of what it holds. Typing nothing empties it.",
      params: z.object({ target: environmentNodeId(), text: z.string() })
    },
    enter: {
      description: "Enter a number into a number field, in place of what it holds.",
      params: z.object({ target: environmentNodeId(), number: z.number() })
    },
    switch: {
      description: "Switch a switch on or off.",
      params: z.object({ target: environmentNodeId(), on: z.boolean() })
    },
    press: {
      description: "Press a button.",
      params: z.object({ target: environmentNodeId() })
    },
    pause: {
      description: "Pause a record's line, or take its pause off.",
      params: z.object({ target: environmentNodeId(), paused: z.boolean() }),
      lasting: "change"
    },
    read: {
      description: "Read the list: every line it holds now, on every part, with every column.",
      params: z.object({ target: environmentNodeId() }),
      returns: "data"
    }
  },

  // Entering a number is lasting only where the number is kept in a record: the open record's credit limit.
  lastingAct: (call) => (call.action === "enter" && call.nodes.target?.label === "Credit limit" ? "change" : undefined),

  guidance: {
    instructions: "You are using a records program. The list shows 40 lines at a time; the fields above it narrow the list to the lines that fit, and the buttons under it move between its parts. A line is one entry of a record. The same record can be entered on two lines. The pane holds the one record that was gone to by its account."
  }
});
