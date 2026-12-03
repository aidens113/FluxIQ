// @fluxiq-test-group real-sql
// The keep-going table's rows about a round that cannot go on: a stall, the rounds limit, replies
// that cannot be read, and a provider gone quiet. Each is a fresh round or a wait, from the page
// as it stands, with the same act record and the same tried record, and never an ending.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult, AutomationStudioLlmTaskRequest } from "../../../../../../../runtime/llm/index.ts";
import { AutomationStudioLlmProviderError } from "../../../../../../../runtime/models/failures/index.ts";
import { automationStudioActivityHub } from "../../../../../../../runtime/activity/index.ts";
import { automationStudioAnswerFirstSetupOf } from "../../../index.ts";
import { complete, fakeLibrary, LOOK_TOOL, READ_LOANS, RENEW_CARD, runNode, scriptedAttempt, toolCall } from "../../fake-library.ts";
import { decisions, expectPresses, expectReached, judgedNo, keptAttempt, noWaiting } from "../support.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const noteOf = (request: AutomationStudioLlmTaskRequest): JsonObject | undefined => request.context.evidenceLoop?.evidence.find((entry) => entry.toolId === "core.attempt_note")?.value as JsonObject | undefined;
const failing: AutomationStudioLlmEvidenceToolExecutionResult = { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "target_not_found" }, effectApplied: false, resultCode: "web.action.rejected.target_not_found", failure: { category: "target_not_found", code: "web.target.not_found", retryable: false, stage: "dispatch" } };

describe("a round that cannot go on is not an ending", () => {
  it("a repeat-without-progress stall changes approach: a fresh round is told what was tried, with no page text, and reaches the result", async () => {
    const notes: JsonObject[] = [];
    const library = fakeLibrary();
    library.shelf = "a page text that must not travel";
    const decide = (request: AutomationStudioLlmTaskRequest) => {
      const note = noteOf(request);
      if (!note) return runNode("read.stuck", READ_LOANS, { from: "the wrong list" }, [], {});
      notes.push(note);
      return notes.length === 1 ? runNode("read", READ_LOANS, {}, [], { add: true }) : complete("Listed.");
    };
    const attempt = await scriptedAttempt({
      taskProcessing: { process: {} },
      library,
      before: noWaiting(),
      fault: (call) => (call.value.parameters as JsonObject | undefined)?.from === "the wrong list" ? failing : undefined,
      script: Array.from({ length: 80 }, () => decide)
    }, cleanups);
    const answer = expectReached(attempt);
    expect(answer.result?.rows?.totalRows).toBe(3);
    // The ladder reached its change of approach, on the record the attempt kept across rounds.
    const caught = Object.values(answer.attempt.loopsCaught);
    expect(caught.reduce((sum, each) => sum + each.changeApproach, 0)).toBeGreaterThanOrEqual(1);
    const told = JSON.stringify(notes[0]);
    expect(told).toContain("already tried");
    expect(told).toContain("core.run_node");
    expect(told).not.toContain("a page text that must not travel");
    expect(told).not.toContain("the wrong list");
    const kept = await keptAttempt(attempt.service, attempt.projectId, attempt.flowId);
    expect(kept?.tried.approaches).toBeGreaterThanOrEqual(1);
    expect(kept?.tried.tried.some((entry) => entry.toolId === "core.run_node" && entry.outcome === "failed")).toBe(true);
  });

  // t1008 (user, 2026-11-24: "THERE SHOULDNT BE ANY ARBITRARY FUCKING CALL LIMIT THAT RANDOMLY JUST RESETS EVERYTHING").
  // A round once ran out of turns at the configured count and the next started with an empty evidence window.
  it("no count of turns ends a round: work past the configured calls goes on in the same round, and reaches the result", async () => {
    const library = fakeLibrary();
    let moved = 0;
    const notes: string[] = [];
    const decide = (request: AutomationStudioLlmTaskRequest) => {
      const note = noteOf(request);
      if (note) notes.push(JSON.stringify(note));
      if (moved < 9) {
        library.shelf = `shelf ${(moved += 1)}`;
        return toolCall(`look.${moved}`, LOOK_TOOL, { shelf: moved });
      }
      return moved++ === 9 ? runNode("read", READ_LOANS, {}, [], { add: true }) : complete("Listed.");
    };
    const attempt = await scriptedAttempt({ taskProcessing: { process: {} }, library, resolver: {}, before: noWaiting(), script: Array.from({ length: 80 }, () => decide) }, cleanups);
    const answer = expectReached(attempt);
    expect(answer.result?.rows?.totalRows).toBe(3);
    // One round: no fresh round's note was ever shown, and nothing said it carried on.
    expect(notes).toEqual([]);
    expect(attempt.said.some((line) => line.includes("Carrying on"))).toBe(false);
    expect(library.calls.filter((call) => call.value.replay === "reset")).toEqual([]);
  });

  // t1014: no count of unreadable replies ends a round any more. The same unreadable reply again is a loop finding for the
  // deciding role, steered and decided; only loop detection's last rung starts the fresh round, which is told what repeated.
  it("unreadable replies sent the same way are caught as a loop, whose last rung is a fresh round told so, and reach the result", async () => {
    let unreadable = 0;
    let told = "";
    const attempt = await scriptedAttempt({
      taskProcessing: { process: {} },
      before: noWaiting(),
      wrapProvider: (provider) => ({
        ...provider,
        runTask: async (request, execution) => {
          const note = request.context.evidenceLoop?.evidence.find((entry) => entry.toolId === "core.attempt_note");
          if (request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority" && !note) {
            unreadable += 1;
            // A reply that arrived and was paid for, as a model's unreadable output is: one the provider never billed is the
            // provider failing, which ends the task as that (t1056), not the model's loop.
            throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", "Mangled.", false, undefined, undefined, undefined, undefined, undefined, undefined, { inputTokens: 1_000, outputTokens: 40, totalTokens: 1_040, estimatedCostUsd: 0.0004 });
          }
          told ||= JSON.stringify(note?.value ?? "");
          return await provider.runTask(request, execution);
        }
      }),
      script: [runNode("read", READ_LOANS, {}, [], { add: true }), complete("Listed.")]
    }, cleanups);
    const answer = expectReached(attempt);
    expect(answer.result?.rows?.totalRows).toBe(3);
    expect(unreadable).toBeGreaterThan(1);
    expect(told).toContain("\"toolIds\":[\"evidence_tool_decision\"]");
    expect(told).toContain("replies could not be read, each the same way");
    expect(Object.values(answer.attempt.loopsCaught).reduce((sum, each) => sum + each.changeApproach, 0)).toBeGreaterThanOrEqual(1);
  });

  it("a provider silent then back is waited out with backoff, said in chat, with no act repeated", async () => {
    const waits: number[] = [];
    let silences = 3;
    const attempt = await scriptedAttempt({
      taskProcessing: null,
      instruction: "Renew the card on my library account.",
      permittedConsequences: ["modify_existing"],
      before: noWaiting(waits),
      wrapProvider: (provider) => ({
        ...provider,
        runTask: async (request, execution) => {
          if (request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority" && decisions({ requests: spent }).filter((each) => each.metadata?.source !== "instructionAuthority").length === 1 && silences > 0) {
            silences -= 1;
            throw new AutomationStudioLlmProviderError("llm.provider_timeout", "No answer.", false);
          }
          spent.push(request);
          return await provider.runTask(request, execution);
        }
      }),
      script: [runNode("card", RENEW_CARD, {}, ["modify_existing"], { add: true }), complete("Renewed.")]
    }, cleanups);
    expect(waits).toEqual([1_000, 2_000, 4_000]);
    // Each wait is a note in the chat, and ends its live status (t1099) with an event that carries a label and no detail.
    const waiting = attempt.said.filter((line) => line.includes("Waiting for the model service"));
    expect(waiting.filter((line) => !line.endsWith("| null"))).toHaveLength(3);
    expect(waiting.filter((line) => line.endsWith("| null"))).toHaveLength(3);
    expect(attempt.said.some((line) => /Stop works at any time/u.test(line))).toBe(true);
    const answer = expectReached(attempt);
    expectPresses(attempt, { card: 1 });
    expect(answer.result?.acts).toHaveLength(1);
    // What a silence costs is held by the Stop during such a wait: the wait nothing, the unanswered request its hold (`./person.test.ts`).
  });

  // t1100: the panel's replay (2026-11-28) read every 400 as silence, waiting 5, 10, 20 and 40 seconds and asking the
  // identical request again each time, with "The model service is not answering" in the chat. t1131: it is not the
  // build failing either, but a step only the person can take, with what was done kept.
  it("a request the provider refused is said once in its words as what the person must set up, never waited on and never asked again", async () => {
    const waits: number[] = [];
    const said: string[] = [];
    const message = "tools.8.custom: For 'object' type, 'additionalProperties' must be explicitly set to false";
    let refused = 0;
    const stop = automationStudioActivityHub.subscribe((event) => { said.push(`${event.label ?? ""} | ${JSON.stringify(event.detail ?? null)}`); });
    try {
      const attempt = await scriptedAttempt({
        taskProcessing: null,
        instruction: "Renew the card on my library account.",
        permittedConsequences: ["modify_existing"],
        before: noWaiting(waits),
        wrapProvider: (provider) => ({
          ...provider,
          runTask: async (request, execution) => {
            if (request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority" && refusedAfter.length === 1) {
              refused += 1;
              throw new AutomationStudioLlmProviderError("llm.provider_http_error", "Anthropic refused the request.", false, 400, undefined, undefined, { status: 400, contentType: "application/json", bodyBytes: 160, error: { code: null, type: "invalid_request_error", param: null, message }, withheld: [], request: null });
            }
            if (request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority") refusedAfter.push(request);
            return await provider.runTask(request, execution);
          }
        }),
        script: [runNode("card", RENEW_CARD, {}, ["modify_existing"], { add: true }), complete("Renewed.")]
      }, cleanups);
      const setup = automationStudioAnswerFirstSetupOf(attempt.answered);
      expect(setup).toMatchObject({ status: "setup_needed", say: expect.stringContaining(`The model provider refused the request: ${message}.`) });
      // What was done before it is kept, so going on from there presses nothing again.
      const kept = await keptAttempt(attempt.service, attempt.projectId, attempt.flowId);
      expect(kept?.result?.acts).toHaveLength(1);
      expectPresses(attempt, { card: 1 });
    } finally {
      stop();
    }
    expect(refused).toBe(1);
    expect(waits).toEqual([]);
    expect(said.filter((line) => line.includes("Waiting for the model service") || line.includes("not answering"))).toEqual([]);
    // Said once, as what the person must do, in the provider's words, and never as a failure.
    const told = said.filter((line) => /the model provider refused the request/iu.test(line));
    expect(told, told.join(" || ")).toHaveLength(1);
    expect(told[0]).toContain("Before I can go on");
    expect(said.join("\n")).not.toMatch(/Build failed/u);
  });

  it("a task with a failing step, a judge's no, a stall and provider errors all in one still reaches its result", async () => {
    const waits: number[] = [];
    const library = fakeLibrary();
    let silences = 2;
    let fresh = 0;
    let afterNote = 0;
    const decide = (request: AutomationStudioLlmTaskRequest) => {
      if (!noteOf(request)) return runNode("read.stuck", READ_LOANS, { from: "the wrong list" }, [], {});
      afterNote += 1;
      if (afterNote === 1) {
        fresh += 1;
        return runNode("read", READ_LOANS, {}, [], { add: true });
      }
      if (afterNote === 2) return complete("Listed.");
      if (afterNote === 3) {
        library.shelf = "looked again";
        return runNode("read.again", READ_LOANS, { again: true }, [], {});
      }
      return complete("Listed, and looked again.");
    };
    const attempt = await scriptedAttempt({
      taskProcessing: { process: {} },
      library,
      instruction: "Renew the card and list every loan on my library account.",
      permittedConsequences: ["modify_existing"],
      before: noWaiting(waits),
      judge: [judgedNo("The list is not confirmed.")],
      fault: (call) => (call.value.parameters as JsonObject | undefined)?.from !== undefined ? failing : undefined,
      wrapProvider: (provider) => ({
        ...provider,
        runTask: async (request, execution) => {
          if (request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority" && decisions({ requests: spent }).filter((each) => each.metadata?.source !== "instructionAuthority").length === 2 && silences > 0) {
            silences -= 1;
            throw new AutomationStudioLlmProviderError("llm.provider_http_error", "Bad gateway.", false, 503);
          }
          spent.push(request);
          return await provider.runTask(request, execution);
        }
      }),
      script: [
        runNode("card", RENEW_CARD, {}, ["modify_existing"], { add: true }),
        runNode("read.bad", READ_LOANS, { from: "somewhere" }, [], {}),
        ...Array.from({ length: 30 }, () => decide)
      ]
    }, cleanups);
    expect(fresh).toBe(1);
    expect(waits.length).toBeGreaterThanOrEqual(2);
    const answer = expectReached(attempt);
    expect(answer.result?.rows?.totalRows).toBe(3);
    expect(answer.result?.acts).toHaveLength(1);
    expectPresses(attempt, { card: 1 });
    expect(attempt.requests.filter((request) => request.taskKind === "loop_verification").length).toBeGreaterThanOrEqual(1);
  });
});

/** The requests answered so far in the test that is running: reset by nothing, read by count from its own start. */
const spent: AutomationStudioLlmTaskRequest[] = [];
const refusedAfter: AutomationStudioLlmTaskRequest[] = [];
afterEach(() => { spent.length = 0; });
