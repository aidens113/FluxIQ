// A made-up environment for the environment client tests: a ticket kiosk, a
// kind of environment none of the realistic scenarios is. This package does not
// depend on zod itself: it takes `z` from contracts, the copy the definition is
// built with, as an environment author does.
import { defineEnvironment, environmentNodeId, z, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";

export const kioskEnvironment = defineEnvironment({
  id: "kiosk",
  title: "Ticket kiosk",
  runtime: "kiosk",
  attributes: {
    role: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    text: { weight: 24, showToModel: true, modelFormat: "quoted" },
    pin: { weight: 4, showToModel: false }
  },
  identity: { idFrom: ["role", "text"] },
  actions: {
    tap: { description: "Tap a control on the screen.", params: z.object({ target: environmentNodeId() }) },
    type: { description: "Type text into a field.", params: z.object({ target: environmentNodeId(), text: z.string() }) },
    read: { description: "Read the tickets listed on the screen.", params: z.object({}), returns: "data" }
  },
  recording: {
    pressed: (event) => {
      const node = event.payload?.node;
      return node && typeof node === "object" && !Array.isArray(node) ? { action: "tap", params: { target: node as unknown as EnvironmentNode } } : null;
    }
  },
  guidance: { instructions: "The kiosk shows one screen at a time. Tap a control by its id; type into a field by its id." },
  words: { view: "screen", node: "control" }
});

function control(ref: string, attributes: EnvironmentNode["attributes"], actions: readonly string[] = [], extra: Pick<EnvironmentNode, "secret"> = {}): EnvironmentNode {
  return { ref, attributes, ...(actions.length ? { actions } : {}), ...extra };
}

export const welcomeScreen: EnvironmentView = {
  settled: true,
  nodes: [control("r-heading", { role: "heading", text: "Welcome" }), control("r-start", { role: "button", text: "Start" }, ["tap"])]
};

/** The tickets screen as the kiosk captures it: the PIN field holds its value and marks it secret; the client drops the value before anything is sent. */
export const ticketsScreen: EnvironmentView = {
  settled: true,
  nodes: [
    control("r-heading", { role: "heading", text: "Tickets" }),
    control("r-pin", { role: "field", text: "PIN", pin: "4321" }, ["type"], { secret: ["pin"] }),
    control("r-list", { role: "list", text: "Tickets" }, ["read"])
  ]
};

/** A screen whose node offers an action the environment never declared. */
export const undeclaredActionScreen: EnvironmentView = {
  settled: true,
  nodes: [control("r-bad", { role: "button", text: "Bad" }, ["teleport"])]
};

/** A screen where two controls carry the same ref. */
export const duplicateRefScreen: EnvironmentView = {
  settled: true,
  nodes: [control("r-twin", { role: "button", text: "Left" }, ["tap"]), control("r-twin", { role: "button", text: "Right" }, ["tap"])]
};
