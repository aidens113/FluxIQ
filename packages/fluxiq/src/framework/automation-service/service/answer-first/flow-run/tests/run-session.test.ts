// The saved Flow's run, recorded as a run of the Flow (`../flow-run.ts`, `automationStudioAnswerFirstFlowRunSession`,
// t1114 B13): opened as it starts under the attempt's run id with `.flow-run`, written once with the engine's own trace as
// it ends, and never costing the run its answer when the sessions refuse.
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDocument, AutomationStudioRuntimeSession } from "../../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioGraphExecutionTrace } from "../../../../executor/index.ts";
import { automationStudioAnswerFirstFlowRunSession, automationStudioAnswerFirstFlowRunSessionId } from "../flow-run.ts";
import type { AutomationStudioAnswerFirstFlowRunEngine } from "../ports.ts";

type Sessions = NonNullable<AutomationStudioAnswerFirstFlowRunEngine["sessions"]>;

/** Only `sessions` is read by the recorder. */
function engineWith(sessions: Sessions | undefined): Pick<AutomationStudioAnswerFirstFlowRunEngine, "sessions"> {
  return sessions ? { sessions } : {};
}

function recordingSessions(fail?: "open" | "write"): { sessions: Sessions; written: AutomationStudioRuntimeSession[]; opened: { runId: string; metadata: unknown }[] } {
  const written: AutomationStudioRuntimeSession[] = [];
  const opened: { runId: string; metadata: unknown }[] = [];
  const flow: AutomationStudioFlowDocument = JSON.parse("{}") as AutomationStudioFlowDocument;
  const sessions: Sessions = {
    openSession: async (input) => {
      if (fail === "open") throw new Error("no sessions");
      opened.push(input);
      return { schemaVersion: "0.1", runId: input.runId, targetKind: "flow", targetId: "flow_1", flowId: "flow_1", status: "queued", queuedAt: 1, flow, metadata: input.metadata };
    },
    writeSession: async (session) => {
      if (fail === "write" && session.status !== "running") throw new Error("disk full");
      written.push(structuredClone(session));
    }
  };
  return { sessions, written, opened };
}

const trace: AutomationStudioGraphExecutionTrace = JSON.parse(JSON.stringify({ status: "succeeded", attempts: [{ nodeId: "node.s1", status: "succeeded", startedAt: 2 }] })) as AutomationStudioGraphExecutionTrace;

describe("the saved Flow's run, recorded as a run of the Flow", () => {
  it("opens its own session under the attempt's run id and ends it once, with the engine's trace and how it ended", async () => {
    const kept = recordingSessions();
    const recorded = automationStudioAnswerFirstFlowRunSession("explore.1", "a".repeat(64), () => 10);
    await recorded.begin(engineWith(kept.sessions));
    await recorded.end({ trace, reachedEnd: true });
    await recorded.end({ reachedEnd: false, code: "late" });
    expect(automationStudioAnswerFirstFlowRunSessionId("explore.1")).toBe("explore.1.flow-run");
    expect(kept.opened).toEqual([{ runId: "explore.1.flow-run", metadata: { attemptFlowRun: { attemptRunId: "explore.1", stepsDigest: "a".repeat(64) } } }]);
    expect(kept.written.map((session) => session.status)).toEqual(["running", "succeeded"]);
    expect(kept.written[1]).toMatchObject({ runId: "explore.1.flow-run", trace, startedAt: 10, finishedAt: 10, metadata: { attemptFlowRun: { attemptRunId: "explore.1", reachedEnd: true } } });
  });

  it("reads a Stop as cancelled and a run with no trace by whether it reached its end", async () => {
    const stopped = recordingSessions();
    const one = automationStudioAnswerFirstFlowRunSession("explore.2", "b".repeat(64));
    await one.begin(engineWith(stopped.sessions));
    await one.end({ reachedEnd: false, code: "candidate.execution_cancelled", stopped: true });
    expect(stopped.written.at(-1)).toMatchObject({ status: "cancelled", metadata: { attemptFlowRun: { reachedEnd: false, code: "candidate.execution_cancelled" } } });
    const threw = recordingSessions();
    const two = automationStudioAnswerFirstFlowRunSession("explore.3", "c".repeat(64));
    await two.begin(engineWith(threw.sessions));
    await two.end({ reachedEnd: false, code: "answer_first.flow_run_threw" });
    expect(threw.written.at(-1)?.status).toBe("failed");
  });

  it("records nothing without sessions, and never throws when they refuse", async () => {
    const none = automationStudioAnswerFirstFlowRunSession("explore.4", "d".repeat(64));
    await none.begin(engineWith(undefined));
    await expect(none.end({ reachedEnd: true })).resolves.toBeUndefined();
    for (const fail of ["open", "write"] as const) {
      const kept = recordingSessions(fail);
      const recorded = automationStudioAnswerFirstFlowRunSession("explore.5", "e".repeat(64));
      await expect(recorded.begin(engineWith(kept.sessions))).resolves.toBeUndefined();
      await expect(recorded.end({ reachedEnd: true })).resolves.toBeUndefined();
    }
  });
});
