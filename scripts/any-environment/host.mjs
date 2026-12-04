// The host module the harness gives `fluxiq dev` as `FLUXIQ_HOST_MODULE`.
//
// It is what a developer's own host module is: it default-exports the environment, and
// `registerFluxIQHost` wires what an environment definition cannot carry. Here that is the model
// provider: the simulated one, or for a live run Core's own Anthropic provider (`lib/live-model.mjs`).
//
// It also answers the harness over the channel `fluxiq dev` was started with, for the two things a
// person does in the panel and `fluxiq dev` has no other way to do: approving a client's pairing
// code, and reading which clients are connected. And it is told which run's folder is current, so
// the engine's step log and the account of model calls land with the run they belong to.
//
// Read from the environment: `ANY_ENVIRONMENT_WORLD` (the world), `ANY_ENVIRONMENT_MODEL`
// (`simulated` or `live`), `ANY_ENVIRONMENT_STAGE_DIR` (where calls made outside any run are kept).

import path from "node:path";
import { pathToFileURL } from "node:url";
import { answerControl } from "./lib/control.mjs";
import { liveResolver } from "./lib/live-model.mjs";
import { counted } from "./lib/model-calls.mjs";
import { simulatedProvider } from "./lib/simulated-model.mjs";
import { loadTasks, worldFiles } from "./lib/worlds.mjs";

const world = required("ANY_ENVIRONMENT_WORLD");
const model = required("ANY_ENVIRONMENT_MODEL");
const outside = path.join(required("ANY_ENVIRONMENT_STAGE_DIR"), "outside-runs");
if (model !== "simulated" && model !== "live") throw new Error(`ANY_ENVIRONMENT_MODEL is "${model}". It is "simulated" or "live".`);
const environment = (await import(pathToFileURL(worldFiles(world).environment).href)).default;
// A simulated model answers as the world's tasks; a live one needs none of them.
const tasks = model === "simulated" ? await loadTasks(world) : [];

let served;
let runFolder = outside;

/** Points the engine's step log and the account of model calls at one run's folder. */
function useFolder(folder) {
  runFolder = folder;
  process.env.FLUXIQ_LLM_STEP_LOG_DIR = path.join(folder, "steps");
}
useFolder(outside);

answerControl({
  approve: async ({ code }) => {
    const gateway = served.programs.clientGateway;
    const pairing = gateway.snapshot().pairings.find((each) => each.referenceCode === code || each.pairingCode === code);
    if (!pairing) throw new Error(`The engine holds no pairing with the code the client showed (${gateway.snapshot().pairings.length} waiting).`);
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "any-environment.person" });
  },
  sessions: () => served.programs.clientGateway.snapshot().sessions.map((each) => ({ status: each.status, clientId: each.clientId })),
  "run.folder": ({ folder }) => useFolder(folder ?? outside)
});

/** Called by `fluxiq dev` before it serves; once for its own look at the module and once for the instance it serves. */
export function registerFluxIQHost(fluxiq) {
  served = fluxiq;
  const watch = (provider) => counted(provider, { folder: () => runFolder, keepWhole: model === "simulated" });
  if (model === "live") {
    fluxiq.programs.automationStudio.bindLlmExecutionProvider(liveResolver(watch));
    return fluxiq;
  }
  const provider = watch(simulatedProvider(tasks));
  fluxiq.programs.automationStudio.bindLlmExecutionProvider(() => ({ provider }));
  return fluxiq;
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. The harness starts the engine with this host module; see scripts/any-environment/README.md.`);
  return value;
}

export default environment;
