// shop.mjs
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  // The environment's id. Its actions are named after it: shop.click, shop.buy.
  id: "shop",
  // The name a FluxNode uses to say "run me here" (step 6). You choose it.
  runtime: "shop",
  // What people see it called.
  title: "Small shop",

  // What your client reports about each environment node (each link or button on the page).
  // `weight`: how much this counts when FluxIQ looks for the same node again later.
  // `showToModel`: shown to the model by default. Set `false` so the model never sees it.
  attributes: {
    type: { weight: 10 },
    text: { weight: 60 },
    name: { weight: 30, showToModel: false }
  },

  // The attributes that identify a node. FluxIQ makes each node's id from them.
  identity: { idFrom: ["type", "name"] },

  // What your client can do. `target` is the node to do it to.
  actions: {
    click: { description: "Click a link.", params: z.object({ target: environmentNodeId() }) },
    // `lasting: "money"` says this one spends money, so a FluxNode needs permission to use it.
    buy: { description: "Click a Buy button. It pays with the saved card.", params: z.object({ target: environmentNodeId() }), lasting: "money" }
  },

  // What to tell the model about this place.
  guidance: { instructions: "You are using a small online shop. Each line is one link or button on the page. Click a product to open its page." }
});
