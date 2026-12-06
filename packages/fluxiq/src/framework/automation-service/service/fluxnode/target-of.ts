// What a run request runs (`./create-fluxnode-service.ts`): an inline spec, registered on the way; a registered
// name; or the run a resume handle continues. A run with a home project (`context.home`, t1114 I-2) registers
// and finds its FluxNode there (`./homes/`); a words-keyed one met there for the first time takes the Flow the
// task already lives under (`./run-context/known-flow.ts`). One that names a Flow there (`context.flowId`, t1114 B13)
// is filed under that Flow (`./bound-flow/`), and by name runs only when its FluxNode lives in that Flow. One that
// names a Flow to run (`flow`, t1114 B13 follow-up) runs that Flow's FluxNode, resolved one way for every client
// (`./by-flow/`), with the task identity its learned steps are kept under unless the caller says one.
//
// **A resume** continues the run with the same inputs, key, options, overrides and context, and only a caller who
// may see that run can continue it. `addBudgetUsd` raises its budget by that much. Where the first run's result names
// its attempt, the resume carries that same attempt on (`carriesOn`, `./carry-on/`), never a new one. A run read back from its record
// is found again by its name and hash where it lives.
//
// **A run whose secret inputs were withheld from its record** (read back after Core restarted, `./run-store/`) is
// carried on the same way once its resume gives them again (`secretInputs`, t1130): every input its record withheld
// something in, and no other, as it was but for the secret values (`./secrets/resume-inputs.ts`), put back into the inputs
// it kept, which the start then checks as a new run's (`./create-fluxnode-service.ts`). Without them it is refused in the
// words it waits with, and stays waiting. A run that still holds its secret inputs takes none.

import { FLUXNODE_DEFAULT_BUDGET_USD, FLUXNODE_PIPELINE_OVERRIDES_MESSAGE, fillFluxNodeGoal, type FluxNodeRunRequest, type FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import { SettingsCallerFrame, resolveSettingsForRun } from "../../../settings/index.ts";
import type { AutomationStudioService } from "../../service.ts";
import type { FluxNodeRun, FluxNodeRunCarried } from "./fluxnode-run.ts";
import { FluxNodeBoundFlowRefused } from "./bound-flow/index.ts";
import { fluxNodeOfFlow, type FluxNodeOfFlowSource } from "./by-flow/index.ts";
import type { FluxNodeCaller, FluxNodeServiceRefusal } from "./fluxnode-service.ts";
import type { FluxNodeHomes } from "./homes/index.ts";
import { fluxNodeCallerSettingsLayers, fluxNodeResolvedSettingsView } from "./overrides-frame.ts";
import { isRegisteredPipeline, type FluxNodeRegistered } from "./pipeline/index.ts";
import { fluxNodeKnownFlow } from "./run-context/index.ts";
import type { FluxNodeRunRegistry } from "./run-registry.ts";
import { FLUXNODE_SECRETS_NEEDED, fluxNodeResumeInputs } from "./secrets/index.ts";

const MOST_BUDGET_USD = 100_000;

export type FluxNodeTarget = {
  registered: FluxNodeRegistered;
  carried: FluxNodeRunCarried;
  home?: string | undefined;
  /** The attempt a resumed run carries on (`./carry-on/`): the first run's, where its result names one. */
  carriesOn?: { projectId: string; attemptId: string } | undefined;
} | { refusal: FluxNodeServiceRefusal };

export type FluxNodeTargetSource = {
  service: AutomationStudioService;
  homes: FluxNodeHomes;
  runs: FluxNodeRunRegistry;
  startLocationOf: (spec: FluxNodeSpec) => string | undefined;
  /** What resolving a request's `flow` reads (`./by-flow/`); absent, a request naming a Flow is refused. */
  ofFlow?: FluxNodeOfFlowSource | undefined;
};

export async function fluxNodeTargetOf(given: FluxNodeTargetSource, caller: FluxNodeCaller, request: FluxNodeRunRequest): Promise<FluxNodeTarget> {
  const home = request.context?.home?.projectId;
  const flows = given.homes.of(home);
  const carried = (inputs: JsonObject): FluxNodeRunCarried => ({ inputs, ...(request.options === undefined ? {} : { options: request.options }), ...(request.overrides === undefined ? {} : { overrides: request.overrides }), ...(request.correlationId === undefined ? {} : { correlationId: request.correlationId }), ...(request.context === undefined ? {} : { context: request.context }) });
  const at = (registered: FluxNodeRegistered, inputs: JsonObject): FluxNodeTarget => ({ registered, carried: carried(inputs), ...(home === undefined ? {} : { home }) });
  const boundFlowId = request.context?.flowId;
  if (request.spec !== undefined) {
    const spec = request.spec;
    const words = fillFluxNodeGoal(spec.goal, request.inputs ?? {});
    let knownFlowId: string | undefined;
    try {
      knownFlowId = boundFlowId === undefined && home !== undefined && request.context?.taskIdentity === "words" ? await fluxNodeKnownFlow(given.service, home, words.ok ? words.value : spec.goal, given.startLocationOf(spec)) : undefined;
    } catch {
      return { refusal: { code: "internal", message: "Core could not read what this task kept in its home project, so it did not start a second Flow beside it. Repair its task memory, then try again." } };
    }
    try {
      return at((await flows.register(spec, { knownFlowId, boundFlowId })).registered, request.inputs ?? {});
    } catch (error) {
      if (error instanceof FluxNodeBoundFlowRefused) return boundRefusal(error.words);
      throw error;
    }
  }
  if (request.pipeline !== undefined) return at((await flows.registerPipeline(request.pipeline)).registered, request.inputs ?? {});
  if (request.name !== undefined) {
    const found = await flows.find(request.name, request.specHash);
    if ("missing" in found) return { refusal: found.missing === "name" ? { code: "unknown_fluxnode", message: "No FluxNode has that name." } : { code: "unknown_spec_hash", message: "That FluxNode has no spec with that hash." } };
    // A name may hold a pipeline, which the contract cannot see from the request: refused here as it refuses an inline one.
    if (isRegisteredPipeline(found.found) && request.overrides !== undefined) return { refusal: { code: "invalid_request", message: FLUXNODE_PIPELINE_OVERRIDES_MESSAGE, issues: [{ path: "/overrides", code: "run_request.overrides_on_pipeline", message: FLUXNODE_PIPELINE_OVERRIDES_MESSAGE }] } };
    if (boundFlowId !== undefined && found.found.flowId !== boundFlowId) return boundRefusal(`The FluxNode "${request.name}" lives in another Flow of this project, not the one given as context.flowId.`);
    return at(found.found, request.inputs ?? {});
  }
  if (request.flow !== undefined) {
    if (home === undefined || !given.ofFlow) return { refusal: { code: "invalid_request", message: "A Flow is run in its project: give context.home with flow." } };
    const resolved = await fluxNodeOfFlow(given.ofFlow, home, request.flow, request.context?.taskIdentity);
    if ("refusal" in resolved) return resolved;
    const ran = carried(request.inputs ?? {});
    return { registered: resolved.registered, carried: { ...ran, context: { ...(ran.context ?? {}), taskIdentity: resolved.taskIdentity } }, home };
  }
  return await resumed(given, caller, request);
}

/** A run that cannot be filed under the Flow its `context.flowId` names, refused in words before anything is made. */
function boundRefusal(message: string): FluxNodeTarget {
  return { refusal: { code: "invalid_request", message, issues: [{ path: "/context/flowId", code: "run_context.flow_not_bound", message }] } };
}

/** The run a resume handle continues, with its budget raised when asked. */
async function resumed(given: FluxNodeTargetSource, caller: FluxNodeCaller, request: FluxNodeRunRequest): Promise<FluxNodeTarget> {
  const held = request.resumeHandle === undefined ? undefined : given.runs.resumable(caller, request.resumeHandle);
  if (!held) return { refusal: { code: "unknown_run", message: "That resume handle names no run this engine can continue." } };
  const back = givenAgain(held.run, request.secretInputs);
  if ("refusal" in back) return back;
  const { target } = held.run;
  const again = held.registered ?? await given.homes.of(held.kept.home).find(target.name, target.specHash).then((found) => ("found" in found ? found.found : undefined));
  if (!again) return { refusal: { code: "unknown_run", message: "That run's FluxNode is no longer registered here, so it cannot be continued." } };
  // The same inputs, key, options, overrides and context; a correlation id given now ties this run in, else the first one's.
  const first = held.run.carried;
  const options = request.addBudgetUsd === undefined ? first.options : await raised(given, held.run, again, first, request.addBudgetUsd);
  if (options === "too_much") return { refusal: { code: "invalid_request", message: `A run's budget cannot go above ${MOST_BUDGET_USD} US dollars.` } };
  // The attempt it goes on with: a pipeline's map steps are runs of their own, and a run that never reached its attempt names none.
  const attemptId = isRegisteredPipeline(again) ? undefined : held.run.result?.attemptId;
  const carriesOn = attemptId === undefined ? undefined : { projectId: held.run.result?.projectId ?? held.run.target.projectId, attemptId };
  return {
    registered: again, carried: { ...structuredClone(first), inputs: structuredClone(back.inputs),...(options === undefined ? {} : { options }), ...(request.correlationId === undefined ? {} : { correlationId: request.correlationId }) },
    ...(held.kept.home === undefined ? {} : { home: held.kept.home }), ...(carriesOn ? { carriesOn } : {})
  };
}

/** A refusal about a resume's `secretInputs`, at that field. */
function secretRefusal(message: string, code: string): { refusal: FluxNodeServiceRefusal } {
  return { refusal: { code: "invalid_request", message, issues: [{ path: "/secretInputs", code, message }] } };
}

/** The inputs a resumed run goes on with: what the run it resumes carries, with what that run's record withheld given again. */
function givenAgain(run: FluxNodeRun, secretInputs: JsonObject | undefined): { inputs: JsonObject } | { refusal: FluxNodeServiceRefusal } {
  const kept = run.carried.inputs;
  if (!run.inputsWithheld) return secretInputs === undefined ? { inputs: kept } : secretRefusal("This run needs no secret inputs given again, so leave secretInputs out.", "resume.secret_inputs_kept");
  if (secretInputs === undefined) return secretRefusal(FLUXNODE_SECRETS_NEEDED, "resume.secret_inputs_needed");
  const back = fluxNodeResumeInputs(kept, secretInputs);
  return "issues" in back ? { refusal: { code: "invalid_inputs", message: "The secret inputs given do not fit this run.", issues: back.issues } } : back;
}

/** The first run's options with its budget raised by `add`, or `too_much` past the contract's ceiling. */
async function raised(given: FluxNodeTargetSource, run: FluxNodeRun, registered: FluxNodeRegistered, first: FluxNodeRunCarried, add: number): Promise<FluxNodeRunCarried["options"] | "too_much"> {
  let base = run.budgetUsd ?? (typeof run.settings?.["budgetUsd"]?.value === "number" ? run.settings["budgetUsd"].value : undefined);
  if (base === undefined) {
    const callerLayers = fluxNodeCallerSettingsLayers({ context: first.context, spec: isRegisteredPipeline(registered) ? undefined : registered.spec, run: first });
    const resolved = await SettingsCallerFrame.within(callerLayers, async () => await resolveSettingsForRun(given.service, {
      projectId: run.target.projectId,
      flowId: run.target.flowId,
      ...(run.owner.principal === "person" ? { personId: run.owner.actorUserId } : {})
    }));
    base = fluxNodeResolvedSettingsView(resolved).options.budgetUsd ?? FLUXNODE_DEFAULT_BUDGET_USD;
  }
  const budgetUsd = base + add;
  return budgetUsd > MOST_BUDGET_USD ? "too_much" : { ...(first.options ?? {}), budgetUsd };
}
