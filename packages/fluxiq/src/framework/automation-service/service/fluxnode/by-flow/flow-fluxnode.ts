// "Run this Flow" (t1114 B13 follow-up, a run request's `flow`): the FluxNode an existing Flow of the run's home project
// is, resolved the one way every client gets it (the panel's Run, the extension's automations, the chat's "run it"):
// `./spec-of-flow.ts`, the resolution an export by the Flow's id shares. A FluxNode not registered in the home yet is
// registered here, bound to this Flow (`../bound-flow/`), so the next run of any client names the same FluxNode and the
// Flow from then on says it is.
//
// **Its task identity** is the caller's when given. Otherwise it is the identity the Flow's learned steps are kept
// under: by the spec where a run of the spec saved them, else by the words, where the chat and the panel keep a Flow's
// task, so what any of them saved replays.

import type { FluxNodeRunFlow, FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import { FluxNodeBoundFlowRefused } from "../bound-flow/index.ts";
import type { FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import type { FluxNodeOwnerFlows, FluxNodeRegisteredSpec } from "../owner-flows.ts";
import type { FluxNodePins } from "../pin/index.ts";
import { fluxNodeFlowRefused, fluxNodeSpecOfFlow, type FluxNodeSpecOfFlowSource } from "./spec-of-flow.ts";

export type FluxNodeOfFlowSource = FluxNodeSpecOfFlowSource & { pins: Pick<FluxNodePins, "view"> };

export type FluxNodeOfFlow = { registered: FluxNodeRegisteredSpec; taskIdentity: "spec" | "words" } | { refusal: FluxNodeServiceRefusal };

export async function fluxNodeOfFlow(source: FluxNodeOfFlowSource, home: string, flow: FluxNodeRunFlow, asked: "spec" | "words" | undefined): Promise<FluxNodeOfFlow> {
  const resolved = await fluxNodeSpecOfFlow(source, home, flow);
  if ("refusal" in resolved) return resolved;
  const registered = resolved.registered ?? await bound(resolved.flows, resolved.spec, flow.flowId);
  if ("refusal" in registered) return registered;
  if (asked !== undefined || resolved.fromGoal) return { registered, taskIdentity: asked ?? "words" };
  return { registered, taskIdentity: (await source.pins.view(registered)).learned ? "spec" : "words" };
}

async function bound(flows: FluxNodeOwnerFlows, spec: FluxNodeSpec, flowId: string): Promise<FluxNodeRegisteredSpec | { refusal: FluxNodeServiceRefusal }> {
  try {
    return (await flows.register(spec, { boundFlowId: flowId })).registered;
  } catch (error) {
    if (error instanceof FluxNodeBoundFlowRefused) return fluxNodeFlowRefused(error.words);
    throw error;
  }
}
