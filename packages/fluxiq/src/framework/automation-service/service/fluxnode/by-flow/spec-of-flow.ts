// Which FluxNode an existing Flow of a home project is (t1114 B13): the one resolution a run of `flow`
// (`./flow-fluxnode.ts`) and an export by the Flow's id (`./export-of-flow.ts`) share. It reads and registers nothing.
//
// - **The Flow must be the home's, and a run's to work in**: listed in the home project (a Flow of another project is
//   not found there) and not a read-only legacy task or routine, as a bound Flow must be (`../bound-flow/`).
// - **A Flow that says which FluxNode it is** (`fluxNode.spec`, written when a run registered it, `../owner-flows.ts`)
//   is that FluxNode, which must live in this Flow when its name is registered there. A pipeline's Flow is refused.
// - **A Flow that says none** (made before every run went through FluxNodes, or in the panel) is the FluxNode its
//   generation goal and the start its task kept (else `flow.start`) name, under the name the chat gives those words
//   (`./chat-name.ts`), in the project's environment (`./project-runtime.ts`).

import { parseFluxNodeSpec, type FluxNodeRunFlow, type FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioService } from "../../../service.ts";
import type { FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import type { FluxNodeHomes } from "../homes/index.ts";
import type { FluxNodeOwnerFlows, FluxNodeRegisteredSpec } from "../owner-flows.ts";
import { isRegisteredPipeline } from "../pipeline/index.ts";
import { fluxNodeChatName } from "./chat-name.ts";

export type FluxNodeSpecOfFlowSource = {
  service: Pick<AutomationStudioService, "listFlows" | "getFlow" | "getFlowInstructionSet" | "projectPaths" | "projects">;
  homes: Pick<FluxNodeHomes, "of">;
  /** The runtime the project's work runs in, or none where its environment names none (`./project-runtime.ts`). */
  runtimeOf: (projectId: string) => Promise<string | undefined>;
};

/**
 * The Flow's FluxNode: its spec; its registration in the home when its name is registered there (in this Flow); whether
 * the spec was made from the Flow's goal (`fromGoal`), so it is keyed by the words the chat and the panel keep a Flow's
 * task under; and the Flow as it stands.
 */
export type FluxNodeSpecOfFlow =
  | { spec: FluxNodeSpec; registered?: FluxNodeRegisteredSpec | undefined; fromGoal: boolean; flows: FluxNodeOwnerFlows; flow: Awaited<ReturnType<AutomationStudioService["getFlow"]>> }
  | { refusal: FluxNodeServiceRefusal };

export async function fluxNodeSpecOfFlow(source: FluxNodeSpecOfFlowSource, home: string, flow: FluxNodeRunFlow): Promise<FluxNodeSpecOfFlow> {
  const { service } = source;
  const entry = (await service.listFlows(home)).find((listed) => listed.flow.flowId === flow.flowId);
  if (!entry) return fluxNodeFlowRefused("No Flow with the id given as flow.flowId is in the project given as context.home.");
  if (entry.readOnly) return fluxNodeFlowRefused("The Flow given as flow.flowId is a read-only legacy task or routine, so a run cannot work in it.");
  const artifact = await service.getFlow(home, flow.flowId);
  const said = artifact.metadata?.fluxNode;
  const flows = source.homes.of(home);
  if (isRecord(said)) {
    if (said.pipeline !== undefined) return fluxNodeFlowRefused("The Flow given as flow.flowId is a pipeline's. Run the pipeline by its name.");
    const spec = parseFluxNodeSpec(said.spec);
    if (spec.ok) return await own(flows, spec.value, flow.flowId, false, artifact);
  }
  const { automationStudioAnswerFirstGoalWords } = await import("../../answer-first/run-again/index.ts");
  const words = (await automationStudioAnswerFirstGoalWords(service, home, flow.flowId))?.trim();
  if (!words) return fluxNodeFlowRefused("The Flow given as flow.flowId has no goal saved, so there is nothing to tell its run to do.");
  let kept: string | undefined;
  try {
    const { automationStudioAnswerFirstTaskOfFlow } = await import("../../answer-first/route/index.ts");
    kept = (await automationStudioAnswerFirstTaskOfFlow(service, { paths: service.projectPaths, projects: service.projects }, { projectId: home, flowId: flow.flowId }))?.startLocation;
  } catch {
    return { refusal: { code: "internal", message: "Core could not read what this Flow's task kept, so it did not start it from a guess. Repair its task memory, then try again." } };
  }
  const start = kept || flow.start;
  if (!start) return fluxNodeFlowRefused("The Flow given as flow.flowId keeps no start of its own and none was given, so there is nowhere to begin. Give flow.start.");
  const runtime = await source.runtimeOf(home);
  if (!runtime) return fluxNodeFlowRefused("The environment this project works in does not say what it runs on, so there is nothing to run the Flow in.");
  const name = await fluxNodeChatName(words, start);
  const spec = name === undefined ? undefined : parseFluxNodeSpec({ name, runtime, goal: words.replaceAll("{", "{{").replaceAll("}", "}}"), start, scope: { acts: [] } });
  if (!spec?.ok) return fluxNodeFlowRefused("The Flow's goal and start cannot be made into a FluxNode.");
  return await own(flows, spec.value, flow.flowId, true, artifact);
}

/** A Flow that cannot be run or exported by its id, refused in words before anything is made. */
export function fluxNodeFlowRefused(message: string): { refusal: FluxNodeServiceRefusal } {
  return { refusal: { code: "invalid_request", message, issues: [{ path: "/flow/flowId", code: "run_flow.not_runnable", message }] } };
}

/** The spec, with its registration when its name lives in this Flow; refused when it lives in another. */
async function own(flows: FluxNodeOwnerFlows, spec: FluxNodeSpec, flowId: string, fromGoal: boolean, flow: Awaited<ReturnType<AutomationStudioService["getFlow"]>>): Promise<FluxNodeSpecOfFlow> {
  const found = await flows.find(spec.name);
  if ("found" in found && !isRegisteredPipeline(found.found)) {
    if (found.found.flowId !== flowId) return fluxNodeFlowRefused(`The Flow given as flow.flowId is the FluxNode "${spec.name}", which lives in another Flow of this project.`);
    return { spec, registered: found.found, fromGoal, flows, flow };
  }
  return { spec, fromGoal, flows, flow };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
