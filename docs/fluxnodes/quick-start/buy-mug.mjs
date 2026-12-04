// buy-mug.mjs
import { defineFluxNode, z } from "@fluxiq/sdk";
import shop from "./shop.mjs";

export default defineFluxNode({
  // The task's name. FluxIQ files what it learns under it.
  name: "shop.buy-mug",
  // Where to run: the environment from step 2, by the `runtime` name you gave it there.
  runtime: shop.runtime,
  // What you want, in your own words.
  goal: "Buy one Coffee mug, then go back to the shop's home page.",
  // Where a run begins, in the environment's own terms. Here it is a page of the shop.
  start: "home",
  // The lasting acts this task may take. It may spend money, and nothing else.
  scope: { acts: ["money"] },
  // This task returns no data of its own. FluxIQ still lists what it did, as `acts`.
  outputs: z.any(),
  // Your own test of the result: true, or the reason it is wrong.
  check: ({ outputs }) => outputs.acts?.length === 1 || "there should be exactly one purchase"
});
