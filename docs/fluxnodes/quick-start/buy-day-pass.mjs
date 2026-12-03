// buy-day-pass.mjs
import { defineFluxNode, z } from "@fluxiq/sdk";
import kiosk from "./kiosk.mjs";

export default defineFluxNode({
  // The task's name. FluxIQ files what it learns under it.
  name: "kiosk.buy-day-pass",
  // Where to run: the environment from step 2, by the `runtime` name you gave it there.
  runtime: kiosk.runtime,
  // What you want, in your own words.
  goal: "Buy one Day pass, then go back to the menu.",
  // Where the kiosk stands when a run begins, in the kiosk's own terms.
  start: "menu",
  // The lasting acts this task may take. It may spend money, and nothing else.
  scope: { acts: ["money"] },
  // This task returns no data of its own. FluxIQ still lists what it did, as `acts`.
  outputs: z.any(),
  // Your own test of the result: true, or the reason it is wrong.
  check: ({ outputs }) => outputs.acts?.length === 1 || "there should be exactly one payment"
});
