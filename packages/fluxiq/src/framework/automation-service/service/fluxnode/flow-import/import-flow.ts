// POST flows/import (t1114 B13): an exported Flow (`../flow-export.ts`) taken into a project here under a FluxNode
// name, so the next run of that FluxNode replays it. The spec the export served is registered under the name, in the
// home project the request names or the owner project, as a run would register it (`../owner-flows.ts`); then the
// export's steps become the learned Flow an unpinned run replays (`../pin/`), with the data declaration they were
// written for. Nothing runs and no model is asked. A person imports only into a home project they may use, so a member
// imports into their own project (t1114 phase B2, `../homes/home-refusal.ts`).
//
// **A name is never taken over silently.** Registered there with another spec, the name is refused unless the request
// says `replace`, which registers the imported spec under it as a run with a new spec would. A FluxNode pinned at this
// very spec is refused too: its runs replay the pin, so an import would never run.

import { fluxNodeSpecHash, type FluxNodeImportFlowRequest, type FluxNodeImportFlowResponse } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioService } from "../../../service.ts";
import type { FluxNodeCaller, FluxNodeServiceOutcome, FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import { fluxNodeHomeRefusal, type FluxNodeHomes, type FluxNodeHomeSource } from "../homes/index.ts";
import type { FluxNodePins } from "../pin/index.ts";
import { isRegisteredPipeline } from "../pipeline/index.ts";
import { fluxNodeSpecRefusal } from "../spec-refusal.ts";
import { fluxNodeImportedSpec } from "./imported-spec.ts";
import { fluxNodeImportedSteps } from "./imported-steps.ts";

export type FluxNodeFlowImportSource = FluxNodeHomeSource & {
  service: Pick<AutomationStudioService, "projects">;
  homes: Pick<FluxNodeHomes, "of">;
  pins: Pick<FluxNodePins, "view" | "learn">;
  now: () => number;
};

export async function fluxNodeImportFlow(given: FluxNodeFlowImportSource, caller: FluxNodeCaller, request: FluxNodeImportFlowRequest): Promise<FluxNodeServiceOutcome<FluxNodeImportFlowResponse>> {
  const exported = request.flow;
  const read = await fluxNodeImportedSpec(exported);
  if ("refusal" in read) return refuse(read.refusal);
  const steps = await fluxNodeImportedSteps(exported, given.now());
  if ("refusal" in steps) return refuse(steps.refusal);
  const name = request.name ?? exported.name;
  const spec = name === read.spec.name ? read.spec : { ...read.spec, name };
  const badSpec = fluxNodeSpecRefusal(spec);
  if (badSpec) return refuse(badSpec);
  const home = request.home?.projectId;
  // A person imports only into a project they may use (`../homes/home-refusal.ts`), checked before anything is filed.
  const unhomed = home === undefined ? undefined : await fluxNodeHomeRefusal(given, caller, home, "home");
  if (unhomed) return refuse(unhomed);
  const flows = given.homes.of(home);
  const specHash = await fluxNodeSpecHash(spec);
  const found = await flows.find(name);
  if ("found" in found) {
    const held = found.found;
    if (isRegisteredPipeline(held)) return refuse(nameRefusal("That name is a pipeline's here, so a FluxNode's Flow cannot be filed under it."));
    if (held.specHash !== specHash && !request.replace) return refuse(nameRefusal("That name is already a FluxNode here with another spec. Import it under another name, or say replace to file this one under the name instead."));
    if (held.specHash === specHash && (await given.pins.view(held)).record) return refuse(nameRefusal("That FluxNode is pinned here, so its runs replay the pinned version and would never run an import."));
  }
  const done = await flows.register(spec);
  const { registered } = done;
  await given.pins.learn(registered, { ...steps.saved, flowId: registered.flowId }, steps.processing);
  return {
    ok: true,
    value: {
      name, specHash: registered.specHash, projectId: registered.projectId, flowId: registered.flowId, flowPath: registered.flowPath, stepsDigest: steps.saved.stepsDigest, created: done.created,
      ...(done.previousSpecHash === undefined ? {} : { previousSpecHash: done.previousSpecHash })
    }
  };
}

function nameRefusal(message: string): FluxNodeServiceRefusal {
  return { code: "invalid_request", message, issues: [{ path: "/name", code: "import_flow.name_taken", message }] };
}

function refuse(refusal: FluxNodeServiceRefusal): FluxNodeServiceOutcome<FluxNodeImportFlowResponse> {
  return { ok: false, refusal };
}
