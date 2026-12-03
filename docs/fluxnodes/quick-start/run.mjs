// run.mjs
import { FluxIQ } from "@fluxiq/sdk";
import buyDayPass from "./buy-day-pass.mjs";

const fluxiq = await FluxIQ.connect(); // the engine from step 5
const run = await fluxiq.run(buyDayPass, {});
console.log(run.status, run.path, run.cost.calls);
