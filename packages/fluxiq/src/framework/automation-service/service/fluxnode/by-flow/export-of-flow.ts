// POST flows/export (t1114 B13): an existing Flow of a home project exported by its id, whether or not it is any
// FluxNode's yet, as the same document POST fluxnodes/{name}/export answers (`../flow-export.ts`), so POST flows/import
// takes it unchanged. What a client cloning a Flow into another project needs (the Lab's clone mode).
//
// **Its FluxNode is the one a run of `flow` would run** (`./spec-of-flow.ts`), resolved without registering anything:
// an export changes nothing. A spec absent from the export would push that same resolution onto every importer, and an
// import is refused without one; so the export names it, in the exported copy's metadata, never in the Flow itself.
//
// **Its steps are the Flow's learned steps.** Where the Flow's FluxNode is registered and has learned a Flow, the export
// is exactly the export by its name. Otherwise they are the learned Flow of the task the Flow holds (the chat and the
// panel keep a Flow's task by its words), the newest kept where several tasks live under it, with that task's data
// declaration. A Flow nothing has learned exports with no steps, as a FluxNode that learned nothing does; an import then
// refuses it, in words.
//
// **No secret input's value**: the spec's secret inputs lose any default in the artifact and the steps, as an export by
// name drops them (`../secrets/`).

import { FLUXNODE_FLOW_EXPORT_FORMAT, fluxNodeNameToFlowPath, fluxNodeSecretInputs, fluxNodeSpecHash, type FluxNodeExportFlowByIdRequest, type FluxNodeFlowExport } from "@fluxiq/contracts/fluxnode";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioService } from "../../../service.ts";
import type { AutomationStudioAnswerFirstTaskMemory } from "../../answer-first/task-memory/index.ts";
import { fluxNodeFlowExport } from "../flow-export.ts";
import type { FluxNodeCaller, FluxNodeServiceOutcome } from "../fluxnode-service.ts";
import { fluxNodeHomeRefusal, type FluxNodeHomeSource } from "../homes/index.ts";
import { FluxNodePins } from "../pin/index.ts";
import type { FluxNodeRunRegistry } from "../run-registry.ts";
import { fluxNodeWithoutSecretDefaults } from "../secrets/index.ts";
import { fluxNodeSpecOfFlow, type FluxNodeSpecOfFlowSource } from "./spec-of-flow.ts";

export type FluxNodeExportOfFlowSource = FluxNodeSpecOfFlowSource & FluxNodeHomeSource & {
  service: AutomationStudioService;
  pins: Pick<FluxNodePins, "view" | "pin">;
  runs: FluxNodeRunRegistry;
  now: () => number;
};

export async function fluxNodeExportOfFlow(source: FluxNodeExportOfFlowSource, caller: FluxNodeCaller, request: FluxNodeExportFlowByIdRequest): Promise<FluxNodeServiceOutcome<FluxNodeFlowExport>> {
  const home = request.home.projectId;
  // A person exports only from a project they may use (`../homes/home-refusal.ts`).
  const unhomed = await fluxNodeHomeRefusal(source, caller, home, "home");
  if (unhomed) return { ok: false, refusal: unhomed };
  const resolved = await fluxNodeSpecOfFlow(source, home, { flowId: request.flowId, ...(request.start === undefined ? {} : { start: request.start }) });
  if ("refusal" in resolved) return { ok: false, refusal: resolved.refusal };
  const at = source.now();
  if (resolved.registered && (await source.pins.view(resolved.registered)).learned) return await fluxNodeFlowExport(source.service, source.runs, source.pins, resolved.registered, { pin: false }, at);
  const { spec, flow } = resolved;
  const specHash = await fluxNodeSpecHash(spec);
  const flowPath = fluxNodeNameToFlowPath(spec.name);
  const secrets = fluxNodeSecretInputs(spec.inputs).names;
  const task = await learnedTaskOf(source.service, home, request.flowId);
  const saved = task?.best;
  const said: JsonObject = { name: spec.name, specHash, flowPath, spec: json(spec) };
  const artifact = fluxNodeWithoutSecretDefaults(json({ ...flow, metadata: { ...(flow.metadata ?? {}), fluxNode: said } }), secrets) as JsonObject;
  return {
    ok: true,
    value: {
      format: FLUXNODE_FLOW_EXPORT_FORMAT, formatVersion: 1, name: spec.name, specHash, flowId: request.flowId, flowPath, flowVersion: 1, pinned: false, exportedAt: at,
      stepsDigest: saved?.stepsDigest ?? (await FluxNodePins.nothingLearned()),
      flow: { artifact, ...(saved ? { saved: fluxNodeWithoutSecretDefaults(json(saved), secrets) } : {}), ...(task?.processing === undefined ? {} : { processing: json(task.processing) }) }
    }
  };
}

/** The task the Flow holds with a learned Flow, the newest kept where several do; none where nothing learned one. */
async function learnedTaskOf(service: AutomationStudioService, projectId: string, flowId: string): Promise<AutomationStudioAnswerFirstTaskMemory | undefined> {
  const { automationStudioAnswerFirstTaskMemoryOf } = await import("../../answer-first/task-memory/index.ts");
  const tasks = (await automationStudioAnswerFirstTaskMemoryOf(service, { paths: service.projectPaths, projects: service.projects }).list(projectId))
    .filter((task) => (task.flowId || task.best?.flowId) === flowId && (task.best?.steps.length ?? 0) > 0);
  return tasks.sort((one, other) => (other.best?.savedAtMs ?? 0) - (one.best?.savedAtMs ?? 0))[0];
}

function json(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}
