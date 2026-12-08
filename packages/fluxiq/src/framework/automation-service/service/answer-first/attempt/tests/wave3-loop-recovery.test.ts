// @fluxiq-test-group real-sql
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioAttemptActRecord } from "../../../../../../runtime/answer-first/act-record/index.ts";
import { environmentDataAnswer, environmentRowsRange, EnvironmentRunData } from "../../../../../environments/data/index.ts";
import { ticketData, ticketResult } from "../../../../../environments/data/tests/ticket-data.ts";
import { kioskEnvironment } from "../../../../../environments/tests/made-up-environment.ts";
import type { AutomationStudioLlmTaskRequest } from "../../../../../../runtime/llm/index.ts";
import { judgedNo } from "../../tests/endings/support.ts";
import { fakeLibrary, READ_LOANS, runNode, scriptedAttempt } from "../../tests/fake-library.ts";
import { automationStudioAnswerFirstRoundNote } from "../round-note.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../state.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("Wave 3 loop recovery: finish_with_best, change_approach, and row handle visibility", () => {
  it("ends cleanly when finish_with_best is chosen without trapping in processing_binding_missing", async () => {
    const out = await scriptedAttempt(
      {
        instruction: "List every loan on my library account.",
        script: [
          runNode("read.1", READ_LOANS, {}, [], { add: true }),
          {
            kind: "tool_call",
            callId: "best.1",
            toolId: "core.loop_decision",
            input: { decision: "finish_with_best", result: { answer: "Best partial loan summary." } }
          }
        ]
      },
      cleanups
    );

    expect(out.scriptRanOut).toBe(false);
    expect(out.hung).toBe(false);
    expect(out.requests.filter((request) => request.taskKind === "evidence_tool_decision")).toHaveLength(2);
    expect(out.answered).toBeDefined();
  });

  // t1182 follow-up (user, 2026-11-03: "it NEEDS to keep retrying until final result achieved or budget out"): wave 3 ended
  // the task as `budget_out` when the check refused a `finish_with_best`, with money left. The refusal is a completion
  // refused like any other: the round goes on, the model is told why, finds what was missing, and its next completion reaches the result.
  it("goes on in the same round when the check refuses a finish_with_best, and reaches the result, never budget_out", async () => {
    const told: string[] = [];
    const library = fakeLibrary();
    const out = await scriptedAttempt(
      {
        instruction: "List every loan on my library account.",
        library,
        taskProcessing: { process: {} },
        judge: [judgedNo("Not every loan is there yet.")],
        script: [
          runNode("read.1", READ_LOANS, {}, [], { add: true }),
          { kind: "tool_call", callId: "best.1", toolId: "core.loop_decision", input: { decision: "finish_with_best", result: { summary: "The loans so far." } } },
          (request: AutomationStudioLlmTaskRequest) => {
            told.push(JSON.stringify(request.context.evidenceLoop?.evidence ?? []));
            // What the check said was missing is on the list's next part: reading it gives the next completion something new. The
            // same read again would be refused unrun as a repeat that changed nothing.
            library.loans.push({ title: "Dune", due: "2030-01-04" });
            return runNode("read.2", READ_LOANS, { page: 2 }, [], { add: true });
          },
          { kind: "complete", result: { summary: "Listed every loan." } }
        ]
      },
      cleanups
    );

    expect(out.scriptRanOut).toBe(false);
    expect(out.hung).toBe(false);
    if (out.answered.status !== "answered") throw new Error(`expected an answer, got ${out.answered.status}`);
    expect(out.answered.attempt.status).toBe("achieved");
    expect(out.answered.result).toMatchObject({ kind: "rows", label: "confirmed" });
    // Both completions were judged: the refused best, then the one after it.
    expect(out.requests.filter((request) => request.taskKind === "loop_verification")).toHaveLength(2);
    // The decision after the refusal came in the same round, with the check's no in front of it.
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("Not every loan is there yet.");
    expect(out.said.map((line) => line.split(" | ")[0])).not.toContain("Carrying on");
  });

  it("clears stale set_result_processing repeat locks after change_approach so a fresh processing call succeeds", async () => {
    const out = await scriptedAttempt(
      {
        instruction: "List every loan on my library account, with columns title and due.",
        script: [
          runNode("read.1", READ_LOANS, {}, [], { add: true }),
          {
            kind: "tool_call",
            callId: "proc.1",
            toolId: "core.set_result_processing",
            input: { process: { columns: ["title", "due"] }, why: "Initial columns" }
          },
          {
            kind: "tool_call",
            callId: "chg.1",
            toolId: "core.loop_decision",
            input: { decision: "change_approach", approach: "Re-bind with corrected columns after reset." }
          },
          {
            kind: "tool_call",
            callId: "proc.2",
            toolId: "core.set_result_processing",
            input: { process: { columns: ["title", "due"] }, why: "Fresh processing binding after reset" }
          },
          {
            kind: "complete",
            result: { answer: "Listed loans with title and due." }
          }
        ]
      },
      cleanups
    );

    expect(out.scriptRanOut).toBe(false);
    expect(out.hung).toBe(false);
    expect(out.answered).toMatchObject({ status: "answered" });
    expect(JSON.stringify(out.requests.filter((request) => request.taskKind === "evidence_tool_decision"))).not.toContain("repeat_refused");
  });

  it("reports valid row handles or 'none' in EnvironmentRunData and round-note rowsKept.handles", () => {
    const scope = { projectId: "project.handles", flowId: "flow.handles" };
    const runData = new EnvironmentRunData();
    expect(runData.handles(scope)).toEqual([]);
    const emptyRange = environmentRowsRange(runData, scope, { run: "rows-9", startIndex: 0, endIndexExclusive: 5 });
    expect(emptyRange).toMatchObject({ ok: false });
    expect(JSON.stringify(emptyRange)).toContain("none");

    const first = environmentDataAnswer({ environment: kioskEnvironment, data: ticketData(ticketResult(5)), runData, scope });
    const second = environmentDataAnswer({ environment: kioskEnvironment, data: ticketData(ticketResult(3)), runData, scope });
    const firstHandle = (first.evidence.data as { run: string }).run;
    const secondHandle = (second.evidence.data as { run: string }).run;
    expect(runData.handles(scope)).toEqual([firstHandle, `${firstHandle}-left-out`, secondHandle, `${secondHandle}-left-out`]);

    const staleRange = environmentRowsRange(runData, scope, { run: "rows-99", startIndex: 0, endIndexExclusive: 5 });
    expect(staleRange).toMatchObject({ ok: false });
    expect(JSON.stringify(staleRange)).toContain(firstHandle);
    expect(JSON.stringify(staleRange)).toContain(secondHandle);

    const makeRun = (handles: readonly string[]) =>
      ({
        route: { kind: "run", notes: [{ worked: "Prior round ran." }] },
        record: new AutomationStudioAttemptActRecord(),
        tried: { data: () => ({ tried: [], approaches: 0 }) },
        result: {
          rows: () => ({ totalRows: handles.length ? 8 : 0, columns: [{ id: "title", label: "title" }] }),
          rowHandles: () => handles
        },
        completion: { state: {} }
      }) as unknown as AutomationStudioAnswerFirstAttemptRun;
    const note = automationStudioAnswerFirstRoundNote(makeRun(runData.handles(scope)), undefined);
    expect(note?.rowsKept).toMatchObject({ totalRows: 8, handles: runData.handles(scope) });
    const emptyNote = automationStudioAnswerFirstRoundNote(makeRun([]), undefined);
    expect(emptyNote?.rowsKept).toMatchObject({ totalRows: 0, handles: "none" });
  });
});
