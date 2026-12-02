// @fluxiq-test-group real-sql
// What t869 wired onto the attempt road, through a real service and registry: the Flow a task already
// has, a person's read of a row whose Core died, an attempt's provenance, and that the presses on an
// ended attempt are no program endpoint (they are FluxNode runs, t1114).

import { afterEach, describe, expect, it } from "vitest";
import { automationStudioTaskAttemptNoLoopsCaught, type AutomationStudioTaskAttempt } from "@fluxiq/contracts/automation";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../_shared/api.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../api-contracts/automation.ts";
import { automationStudioAnswerFirstAttemptStoreOf } from "../../../../framework/automation-service/service/answer-first/attempt-store/index.ts";
import { automationStudioAnswerFirstTaskKey, automationStudioAnswerFirstTaskMemoryOf, type AutomationStudioAnswerFirstTaskMemory } from "../../../../framework/automation-service/service/answer-first/index.ts";
import { registerAutomationStudioApi } from "../handlers/index.ts";
import { createCacheApiTestService } from "../handlers/tests/test-service.ts";

const ACTOR: ProgramApiActor = { sessionId: "client-gateway:session.1", userId: "user.person", roleId: "role.owner", permissions: ["programs.read", "programs.write", "runtime.control", "flows.write"], channel: "paired-client" };
const TRIED = { version: 1 as const, tried: [], approaches: 0 };
const TEXT = "List my loans";
const WHERE = "https://library.example/account";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

async function world() {
  const { service, cleanup } = await createCacheApiTestService();
  cleanups.push(cleanup);
  const registry = new GlobalProgramApiRegistry();
  registerAutomationStudioApi(registry, service);
  const project = await service.createProject({ name: "Wiring" });
  const flow = await service.createFlow({ projectId: project.id, name: "Loans" });
  const store = automationStudioAnswerFirstAttemptStoreOf(service, { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects });
  const memory = automationStudioAnswerFirstTaskMemoryOf(service, { paths: service.projectPaths, projects: service.projects });
  const call = (endpoint: string, payload: Record<string, unknown>) => registry.call({ programId: "automation-studio", endpoint, scope: {}, actor: ACTOR, payload }) as Promise<{ ok: boolean; payload?: any; error?: string; errorCode?: string }>;
  const taskId = automationStudioAnswerFirstTaskKey({ instructionText: TEXT, startLocation: WHERE });
  const attempt = (status: AutomationStudioTaskAttempt["status"], attemptId = "attempt.1", extra: Record<string, unknown> = {}): AutomationStudioTaskAttempt => ({
    taskId, attemptId, ordinal: 1, projectId: project.id, flowId: flow.flowId, runId: `explore.${attemptId}`, path: "explore", status,
    spend: { calls: 3, inputTokens: 100, outputTokens: 50, usd: 0.42, ms: 900 }, budget: { usd: 0.5 }, liveSteps: 2, loopsCaught: automationStudioTaskAttemptNoLoopsCaught(), startedAtMs: 1_000,
    ...(status === "working" ? {} : { endedAtMs: 1_900 }), ...extra
  }) as AutomationStudioTaskAttempt;
  const remember = (attempts: unknown[], over: Record<string, unknown> = {}) => memory.update(project.id, taskId, (current) => ({ ...current, flowId: flow.flowId, attempts: attempts as AutomationStudioAnswerFirstTaskMemory["attempts"], ...over }));
  return { service, project, flow, store, memory, call, taskId, attempt, remember };
}

describe("get-task-known-flow", () => {
  const saved = (flowId: string) => ({ attemptId: "attempt.1", flowId, steps: [], stepsDigest: "digest", label: "confirmed" as const, provenWhole: false, savedAtMs: 1, spend: { calls: 1, usd: 0.1 } });

  it("answers the Flow an identical task lives under, and none for another task or another site", async () => {
    const { project, flow, call, remember } = await world();
    expect(await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskKnownFlow, { projectId: project.id, instructionText: TEXT, startLocation: WHERE })).toEqual({ ok: true, payload: {} });
    await remember([], { latest: saved(flow.flowId) });
    expect(await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskKnownFlow, { projectId: project.id, instructionText: `  ${TEXT}  `, startLocation: WHERE })).toEqual({ ok: true, payload: { flowId: flow.flowId } });
    expect(await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskKnownFlow, { projectId: project.id, instructionText: "List my holds", startLocation: WHERE })).toEqual({ ok: true, payload: {} });
    expect(await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskKnownFlow, { projectId: project.id, instructionText: TEXT, startLocation: "https://other.example/" })).toEqual({ ok: true, payload: {} });
  });

  it("answers none, and does not fail, when the Flow is gone", async () => {
    const { project, call, remember } = await world();
    await remember([], { flowId: "flow.gone", latest: saved("flow.gone") });
    expect(await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskKnownFlow, { projectId: project.id, instructionText: TEXT, startLocation: WHERE })).toEqual({ ok: true, payload: {} });
  });
});

describe("a person's read of a row whose Core died", () => {
  it("reads as interrupted by attempt and by thread, never as still working", async () => {
    const { project, flow, store, call, attempt } = await world();
    await store.locator.noteConversation(project.id, "conversation.1", flow.flowId);
    await store.save(project.id, flow.flowId, { attempt: attempt("working", "attempt.1", { startedAtMs: Date.now() }), tried: TRIED });
    const one = await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskAttempt, { projectId: project.id, attemptId: "attempt.1" });
    expect(one.error).toBeUndefined();
    expect(one.payload.outcome.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "interrupted" });
    const listed = await call(AUTOMATION_STUDIO_ENDPOINTS.listConversationTaskAttempts, { projectId: project.id, conversationId: "conversation.1" });
    expect(listed.payload.outcomes.map((each: { attempt: { status: string } }) => each.attempt.status)).toEqual(["waiting_for_person"]);
  });
});

describe("provenance", () => {
  it("is told in a person's words where the task remembers the attempt, and absent where it does not", async () => {
    const { project, flow, store, call, attempt, remember } = await world();
    await store.save(project.id, flow.flowId, { attempt: attempt("stopped_by_person", "attempt.1"), tried: TRIED });
    await store.save(project.id, flow.flowId, { attempt: attempt("stopped_by_person", "attempt.2", { ordinal: 2 }), tried: TRIED });
    await remember([{ attemptId: "attempt.1", flowId: flow.flowId, ordinal: 1, route: "repair", startedFrom: { attemptId: "attempt.0", flowId: flow.flowId, stepsDigest: "d", steps: 2, notes: 0, provenWhole: false }, steps: [{ position: 1, label: "Open loans", from: "saved", ran: "passed" }, { position: 2, from: "worked_out", ran: "not_reached" }] }]);
    const one = await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskAttempt, { projectId: project.id, attemptId: "attempt.1" });
    expect(one.error).toBeUndefined();
    expect(one.payload.outcome.provenance).toEqual({ route: "repaired the Flow it had saved", startedFrom: "a saved Flow of 2 steps", steps: [{ position: 1, label: "Open loans", from: "saved", ran: true }, { position: 2, label: "Step 2", from: "worked_out", ran: false }] });
    const none = await call(AUTOMATION_STUDIO_ENDPOINTS.getTaskAttempt, { projectId: project.id, attemptId: "attempt.2" });
    expect(none.payload.outcome).not.toHaveProperty("provenance");
  });
});

describe("an ended attempt's presses", () => {
  // Run again is a FluxNode run started by name, and Carry on resumes the attempt's run with budget added; neither
  // is a program endpoint any more (t1114 B8b), so no route reaches the build but the FluxNode service.
  it("are not program endpoints, and nothing is started by calling one", async () => {
    const lane = await world();
    await lane.store.save(lane.project.id, lane.flow.flowId, { attempt: lane.attempt("budget_out"), tried: TRIED });
    for (const [endpoint, payload] of [["carry-on-task-attempt", { projectId: lane.project.id, attemptId: "attempt.1", addUsd: 0.5 }], ["run-task-again", { projectId: lane.project.id, taskId: lane.taskId }]] as const) {
      expect(await lane.call(endpoint, payload)).toMatchObject({ ok: false, error: `Global program API handler not found: automation-studio/${endpoint}` });
    }
    expect((await lane.store.list(lane.project.id, lane.flow.flowId)).map((stored) => stored.attempt.attemptId)).toEqual(["attempt.1"]);
  });
});
