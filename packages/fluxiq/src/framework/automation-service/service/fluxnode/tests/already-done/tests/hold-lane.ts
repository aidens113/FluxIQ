// A FluxNode lane on a lending library whose hold shelf is a switch each press flips (t1130), for `./already-done.test.ts`.
// The shared library lane (`../../library-lane.ts`) presses no control that flips, so this one presses the shelf at both
// doors: by hand, where the domain says what the press flipped (`outputs.toggle`), and through the engine, where a press
// that states the state it keeps (`ensureState`) on a shelf already in it is not made and answers
// `skipped: "already_in_state"` (`../../../../answer-first/tests/fake-library-engine.ts`). A scripted model decides, a
// judge asked says yes, and the developer's check is answered by what the library really holds. A lending library is none
// of the Lab's scenarios.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFluxNodeRunRequest, type FluxNodeEventAnswer, type FluxNodeRunEvent, type FluxNodeRunRequest, type FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult, AutomationStudioLlmTaskRequest } from "../../../../../../../runtime/llm/index.ts";
import { AutomationStudioService } from "../../../../../service.ts";
import { caller as modelCaller, mockProvider } from "../../../../../tests/service-bootstrap/tests/fixtures.ts";
import { automationStudioAnswerFirstAttemptPorts } from "../../../../answer-first/index.ts";
import { automationStudioAnswerFirstTaskKey } from "../../../../answer-first/task-key/index.ts";
import { automationStudioAnswerFirstTaskMemoryOf } from "../../../../answer-first/task-memory/index.ts";
import { fakeLibraryBinding, judgedYes, LOOK_TOOL, toolCall } from "../../../../answer-first/tests/fake-library.ts";
import { HOLD_SHELF, libraryTarget, libraryTargetNodes, type LibraryTarget } from "../../../../answer-first/tests/fake-library-engine.ts";
import { fluxNodeCallerKey } from "../../../caller-key.ts";
import { createFluxNodeService, type FluxNodeService } from "../../../index.ts";
import { FluxNodeOwnerFlows } from "../../../owner-flows.ts";
import { OWNER } from "../../library-lane.ts";

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
const ON = { state: "on" };
const OFF = { state: "off" };
const RUN_GUARD_MS = 90_000;
/** The task a result's judge is asked as. */
const JUDGE = "loop_verification";

/** One service on one library whose engine and by-hand door both press the hold shelf, with the FluxNode service over it and a scripted model. */
export async function holdLane(cleanups: (() => Promise<void>)[]) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-already-done-"));
  const target = libraryTarget();
  const requests: AutomationStudioLlmTaskRequest[] = [];
  const current: { script: readonly JsonObject[]; decided: number; runId?: string } = { script: [], decided: 0 };
  let nodes: FluxNodeService | undefined;
  const provider = { ...mockProvider(async (request: AutomationStudioLlmTaskRequest) => {
    requests.push(request);
    if (request.metadata?.source === "instructionAuthority") return { response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }, usage: USAGE };
    if (request.taskKind === JUDGE) return judgedYes(request);
    const next = current.script[current.decided] ?? toolCall(`look.${current.decided}`, LOOK_TOOL, {});
    // Past the script nothing would end the run but its purse, so the program stops it, as a person would.
    if (current.decided >= current.script.length && nodes && current.runId !== undefined) void nodes.stop(OWNER, current.runId, {});
    current.decided += 1;
    return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision: next }, usage: USAGE };
  }), estimateCostUsd: () => USAGE.estimatedCostUsd };
  const service = new AutomationStudioService({
    dataDir,
    llmEvidenceRuntime: fakeLibraryBinding(target.library, ({ value }) => (value.node === HOLD_SHELF ? holdByHand(target, value) : undefined)),
    llmProviderResolver: () => ({ provider })
  });
  service.bindNativeNodeRuntime(libraryTargetNodes(target));
  automationStudioAnswerFirstAttemptPorts(service).sleep = async () => undefined;
  nodes = createFluxNodeService({ service, domainId: "library", modelCaller: modelCaller(), startLocationOf: () => undefined, personWaitMs: 60_000 });
  const fluxNodes = nodes;
  cleanups.push(async () => {
    await service.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  /** Starts a run with this script, answers the developer's check by what the library really holds, and reads it to its end. */
  const run = async (body: unknown, script: readonly JsonObject[] = []) => {
    const parsed = parseFluxNodeRunRequest(body);
    if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
    Object.assign(current, { script, decided: 0 });
    const firstRequest = requests.length;
    const started = await fluxNodes.start(OWNER, parsed.value as FluxNodeRunRequest);
    if (!started.ok) throw new Error(`start refused: ${JSON.stringify(started.refusal)}`);
    current.runId = started.value.runId;
    const guard = setTimeout(() => void fluxNodes.stop(OWNER, started.value.runId, {}), RUN_GUARD_MS);
    const checks: boolean[] = [];
    const stream = await fluxNodes.events(OWNER, started.value.runId, 0, new AbortController().signal);
    if (!stream.ok) throw new Error(`events refused: ${JSON.stringify(stream.refusal)}`);
    const events: FluxNodeRunEvent[] = [];
    for await (const event of stream.value) {
      events.push(event);
      if (event.type !== "check_needed") continue;
      const pass = target.library.onHold === true;
      checks.push(pass);
      const answer: FluxNodeEventAnswer = pass ? { type: "check_answer", eventId: event.eventId, pass } : { type: "check_answer", eventId: event.eventId, pass, reason: "The loans are not on the hold shelf." };
      const taken = await fluxNodes.answer(OWNER, started.value.runId, answer);
      if (!taken.ok) throw new Error(`the check's answer was refused: ${JSON.stringify(taken.refusal)}`);
    }
    clearTimeout(guard);
    const state = await fluxNodes.get(OWNER, started.value.runId);
    if (!state.ok || !state.value.result) throw new Error("the run has no result after its ended event");
    const asked = requests.slice(firstRequest).filter((request) => request.metadata?.source !== "instructionAuthority");
    return { result: state.value.result as FluxNodeRunResult, events, checks, asked, judged: asked.filter((request) => request.taskKind === JUDGE).length };
  };

  /** What the FluxNode's task keeps: whether its Flow is proven whole, and whether it was put into the person's Flow. */
  const kept = async (name: string) => {
    const source = await new FluxNodeOwnerFlows(service, "library", () => 1).find(name);
    if (!("found" in source)) throw new Error("the test's FluxNode was not registered");
    const taskId = automationStudioAnswerFirstTaskKey({ instructionText: "", callerKey: fluxNodeCallerKey({ name, specHash: source.found.specHash }) });
    const memory = await automationStudioAnswerFirstTaskMemoryOf(service, { paths: service.projectPaths, projects: service.projects }).get(source.found.projectId, taskId);
    return { provenWhole: memory?.best?.provenWhole, label: memory?.best?.label, applied: memory?.flowBases?.some((base) => base.applied !== undefined) === true };
  };
  return { target, run, kept };
}

/** The shelf's switch pressed by hand, as a domain answers a press that flips its control: what it flipped, from what to what (`outputs.toggle`). */
function holdByHand(target: LibraryTarget, value: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult | undefined {
  if (value.replay === "verify" || value.replay === "reset") return undefined;
  const parameters = (value.parameters ?? {}) as JsonObject;
  // The handle the model named is resolved to what finds the control again, as a domain resolves a press's handle.
  const { target: _handle, ...resolved } = parameters;
  const ran = { node: HOLD_SHELF, parameters: resolved, consequences: (value.consequences ?? []) as string[] };
  const draft = { actionId: HOLD_SHELF, input: value, ranWith: ran, replay: { from: { location: "library://account" } }, proposes: true, effect: "mutate" as const };
  if (value.write === true) return { kind: "llm_evidence_tool_execution", evidence: { ok: true, written: true }, effectApplied: false, resultCode: "core.run_node.written", draft: { ...draft, written: true } };
  const now = target.library.onHold === true;
  const asked = (parameters.ensureState as JsonObject | undefined)?.state;
  if (asked === (now ? ON : OFF).state) return { kind: "llm_evidence_tool_execution", evidence: { ok: true, skipped: "already_in_state" }, effectApplied: false, outputs: { result: { skipped: "already_in_state" } }, draft };
  target.library.onHold = !now;
  const toggle = { signature: now ? OFF : ON, beforeSignature: now ? ON : OFF };
  return { kind: "llm_evidence_tool_execution", evidence: { ok: true, toggle, page: { heading: "Your account", onHold: !now } }, effectApplied: true, outputs: { success: true, toggle }, draft };
}
