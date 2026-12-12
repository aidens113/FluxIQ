// The field world's environment: a lab instrument. A stage carries a tray of wells under a nozzle;
// places are in millimetres, volumes in microlitres, absorbance in AU, temperatures in degrees
// Celsius. The log shows only its newest readings, and older ones are shown six at a time.

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

/** How far the stage travels, in millimetres. */
export const STAGE = { x: 108, y: 72 };

export default defineEnvironment({
  id: "field",
  runtime: "field",
  title: "Lab instrument",

  attributes: {
    // What sort of thing this is: a value of the instrument, a well, a reading, a control.
    type: { weight: 10 },
    // A well's place on the tray ("B3"), a reading's number ("Reading 12"), a value's or a control's own name.
    name: { weight: 50, compare: "exact", modelFormat: "quoted" },
    // Where a well stands, as the instrument writes it: "x 45 mm, y 27 mm". A well never moves.
    at: { weight: 5 },
    // These change as the instrument is used, so they carry no weight.
    value: {},
    unit: {},
    holds: {},
    well: {},
    absorbance: {},
    temperature: {},
    correction: {},
    shown: {}
  },

  identity: { idFrom: ["type", "name"] },

  actions: {
    move: {
      description: "Move the stage so that the nozzle is over a place of the tray, given in millimetres along x and along y.",
      params: z.object({ x: z.number().min(0).max(STAGE.x), y: z.number().min(0).max(STAGE.y) }),
      lasting: "change"
    },
    dispense: {
      description: "Dispense buffer into the well that is under the nozzle now, as a volume in microlitres. It does nothing when no well is under the nozzle.",
      params: z.object({ volume: z.number().positive() }),
      lasting: "change"
    },
    more: {
      description: "Show the next six older readings of the log, below the ones shown.",
      params: z.object({ target: environmentNodeId() })
    },
    correct: {
      description: "Set a reading's correction, in AU. It may be negative. The log then shows its newest six readings again.",
      params: z.object({ target: environmentNodeId(), offset: z.number().min(-1).max(1) }),
      lasting: "change"
    },
    flush: {
      description: "Run buffer through the waste line once, so that nothing is left in it.",
      params: z.object({}),
      lasting: "change"
    },
    readings: {
      description: "Export the readings the log shows now, newest first, each with its number, well, absorbance in AU, temperature in degrees Celsius and correction in AU. It says whether the log holds older readings that were not shown. The log then shows its newest six readings again.",
      params: z.object({}),
      returns: "data"
    }
  },

  recording: {
    "log.more": (event) => (event.payload?.node ? { action: "more", params: { target: event.payload.node } } : null),
    "reading.corrected": (event) => (event.payload?.node && typeof event.payload.offset === "number" ? { action: "correct", params: { target: event.payload.node, offset: event.payload.offset } } : null)
  },

  guidance: {
    instructions: "You are using a lab instrument. A stage carries a tray of wells under a nozzle. Each line is one thing the instrument shows: a value with its unit, a well with where it stands and what it holds, a reading of the log, or a control. Lengths are in millimetres (mm), volumes in microlitres (µL), absorbance in AU and temperatures in degrees Celsius (°C). The log shows its newest readings; older ones are shown six at a time."
  }
});
