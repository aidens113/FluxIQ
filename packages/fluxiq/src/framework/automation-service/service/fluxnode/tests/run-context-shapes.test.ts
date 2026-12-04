// What a run's `context` and its new endings make (t1114 I-1, I-2): the caller options a words-keyed run, a run
// that asks at start and an admitted runtime give the attempt; and a result that waits for setup, a person's Stop
// that can be carried on, and the project and attempt a result names.
import { parseFluxNodeRunResult, resolveFluxNodeOptions } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import type { AutomationStudioRuntimeView } from "../../../../../runtime/automation-runtimes/index.ts";
import { fluxNodeCallerOptions, type FluxNodeCallerOptionsInput } from "../caller-options.ts";
import { FLUXNODE_ACT_CONSEQUENCES, fluxNodePermittedConsequences } from "../index.ts";
import type { AutomationStudioGenerateFlowBootstrapAdaptationAnswered } from "../../flow-bootstrap-commands/index.ts";
import { FluxNodeRun } from "../fluxnode-run.ts";
import { fluxNodeResultOf } from "../result-of.ts";

const base: FluxNodeCallerOptionsInput = {
  spec: { name: "chat.task", scope: { sites: ["library.example"], acts: ["send"] }, hasCheck: false, outputs: undefined },
  specHash: "b".repeat(64), runId: "fnr-1", options: resolveFluxNodeOptions(undefined, undefined), inputs: {}, bridge: undefined,
  personAsk: { raised: () => undefined }
};

describe("fluxNodeCallerOptions with a run's context", () => {
  it("by default the task is keyed by the spec and the scope is the standing grant", () => {
    const options = fluxNodeCallerOptions(base);
    expect(options.taskKey).toBe(`fluxnode:chat.task:${"b".repeat(64)}`);
    expect(options.scope).toEqual({ permittedConsequences: ["send_or_publish"], sites: ["library.example"] });
    expect(options.runtime).toBeUndefined();
  });

  it("a words-keyed run gives no key, whatever its binding kept, so the attempt names the task by words and origin", () => {
    const options = fluxNodeCallerOptions({ ...base, words: true, taskKey: `fluxnode:chat.task:${"b".repeat(64)}:words` });
    expect("taskKey" in options).toBe(false);
  });

  it("the act-class table is exported, and the scope's grant is read through it", () => {
    expect(FLUXNODE_ACT_CONSEQUENCES).toEqual({ change: ["modify_existing", "create_new"], send: ["send_or_publish"], money: ["move_money"], delete: ["delete"] });
    expect(fluxNodePermittedConsequences(["send", "change"])).toEqual(["send_or_publish", "modify_existing", "create_new"]);
  });

  it("the admitted runtime goes with the call", () => {
    const runtime = { domainId: "library" } as AutomationStudioRuntimeView;
    expect(fluxNodeCallerOptions({ ...base, runtime }).runtime).toBe(runtime);
  });
});

const target = { name: "library.renew", specHash: "c".repeat(64), projectId: "project.home", flowId: "flow.1", flowPath: "nodes/library/renew" };
const run = () => new FluxNodeRun("fnr-1", target, { inputs: {} }, "/events", () => 100);
const ending = { spec: {}, inputs: {}, bridge: undefined, owner: {}, resumeHandle: "resume.fnr-0000000001", endedAt: 200 };

describe("a run's result", () => {
  it("an attempt that needs setting up first waits for a person, saying what to set up, and can be resumed", async () => {
    const result = await fluxNodeResultOf({ ...ending, run: run(), answered: undefined, setup: { say: "Add a model key in Settings, then ask again.\u0007" } });
    expect(result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", waitingFor: "Add a model key in Settings, then ask again.", resumeHandle: "resume.fnr-0000000001", projectId: "project.home", cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(parseFluxNodeRunResult(result).ok).toBe(true);
  });

  it("a person's Stop leaves a resume handle; the program's does not", async () => {
    const byPerson = run();
    byPerson.stop("Changed my mind.", true);
    const stopped = await fluxNodeResultOf({ ...ending, run: byPerson, answered: undefined });
    expect(stopped).toMatchObject({ status: "stopped", resumeHandle: "resume.fnr-0000000001" });
    expect(parseFluxNodeRunResult(stopped).ok).toBe(true);
    const byProgram = run();
    byProgram.stop("Shutting down.");
    expect((await fluxNodeResultOf({ ...ending, run: byProgram, answered: undefined })).resumeHandle).toBeUndefined();
  });

  /** An attempt's answer, stopped by the person with its result confirmed by `confirmedBy`. */
  const stoppedAnswer = (confirmedBy?: "judge" | "check") => ({
    attempt: { attemptId: "attempt.0b6c", status: "stopped_by_person", path: "explore", spend: { calls: 4, inputTokens: 40, outputTokens: 20, usd: 0.004 } },
    ...(confirmedBy === undefined ? {} : { confirmedBy })
  }) as unknown as AutomationStudioGenerateFlowBootstrapAdaptationAnswered;

  it("a Stop keeps what confirmed the result it came after, with the outputs that passed", async () => {
    const stopped = run();
    stopped.stop("Enough.");
    const judged = await fluxNodeResultOf({ ...ending, run: stopped, answered: stoppedAnswer("judge") });
    expect(judged).toMatchObject({ status: "stopped", verdict: { label: "confirmed", by: "judge" }, attemptId: "attempt.0b6c", cost: { calls: 4, tokens: 60, usd: 0.004 } });
    expect(judged.resumeHandle).toBeUndefined();
    expect(parseFluxNodeRunResult(judged).ok).toBe(true);
    const bridge = { check: async () => true, passed: () => ({ outputs: ["card"], lineage: [], by: "type" as const }), refused: () => undefined };
    const checked = await fluxNodeResultOf({ ...ending, run: stopped, answered: stoppedAnswer("check"), bridge });
    expect(checked).toMatchObject({ status: "stopped", verdict: { label: "confirmed", by: "type" }, outputs: ["card"] });
    expect(parseFluxNodeRunResult(checked).ok).toBe(true);
    expect((await fluxNodeResultOf({ ...ending, run: stopped, answered: stoppedAnswer() })).verdict).toEqual({ label: "unverified" });
  });

  it("a Stop given where a person answered one of the run's checks leaves a resume handle, as their press on the run does", async () => {
    const result = await fluxNodeResultOf({ ...ending, run: run(), answered: stoppedAnswer() });
    expect(result).toMatchObject({ status: "stopped", resumeHandle: "resume.fnr-0000000001", attemptId: "attempt.0b6c" });
  });

  it("stopped before the attempt it carried on opened, it is that attempt as it stood, and stopped", async () => {
    const stopped = run();
    stopped.stop(undefined, true);
    const before = { attempt: { ...stoppedAnswer().attempt, status: "budget_out" } } as unknown as AutomationStudioGenerateFlowBootstrapAdaptationAnswered;
    const result = await fluxNodeResultOf({ ...ending, run: stopped, answered: before, unopened: true });
    expect(result).toMatchObject({ status: "stopped", attemptId: "attempt.0b6c", cost: { calls: 4, tokens: 60, usd: 0.004 }, resumeHandle: "resume.fnr-0000000001" });
    expect(parseFluxNodeRunResult(result).ok).toBe(true);
    // Sent to set something up first, it waits for that, and is the same attempt.
    const waiting = await fluxNodeResultOf({ ...ending, run: run(), answered: before, unopened: true, setup: { say: "Add a model key in Settings, then ask again." } });
    expect(waiting).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", waitingFor: "Add a model key in Settings, then ask again.", attemptId: "attempt.0b6c", cost: { calls: 4, tokens: 60, usd: 0.004 } });
    expect(parseFluxNodeRunResult(waiting).ok).toBe(true);
  });

  it("names the attempt it ran as, and a wait that is a person's says so", async () => {
    const answered = {
      projectId: target.projectId, flowId: target.flowId, status: "answered", sourceInstructionIds: [], baseDependencyDigest: "d", baseSettingsRevision: 1, accounting: {},
      attempt: { attemptId: "attempt.0b6c", status: "waiting_for_person", waitingFor: "permission", path: "explore", spend: { calls: 1, inputTokens: 5, outputTokens: 5, usd: 0.001 } }
    } as unknown as AutomationStudioGenerateFlowBootstrapAdaptationAnswered;
    const result = await fluxNodeResultOf({ ...ending, run: run(), answered });
    expect(result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", attemptId: "attempt.0b6c", projectId: "project.home" });
    expect(parseFluxNodeRunResult(result).ok).toBe(true);
  });
});
