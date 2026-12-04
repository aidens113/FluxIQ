// run.mjs
import { FluxIQ } from "@fluxiq/sdk";
import buyMug from "./buy-mug.mjs";

const fluxiq = await FluxIQ.connect(); // the engine from step 5
const run = await fluxiq.run(buyMug, {});
console.log(run.status, run.path, run.cost.calls);
