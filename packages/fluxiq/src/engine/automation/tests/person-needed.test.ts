import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../core/index.ts";
import type { AutomationStudioFlowDocument } from "./fixture-contracts.ts";
import type { AutomationNodeExecutionResult } from "../../../components/automation/index.ts";
import { AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION, AUTOMATION_STUDIO_PERSON_NEEDED_TEXT, automationStudioAskEffect, type AutomationStudioAsk, type AutomationStudioAskAnswer, type AutomationStudioParkingPort } from "../../../runtime/parking/index.ts";
import { AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN, resumeAutomationStudioGraph, runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions, type AutomationStudioGraphExecutionTrace } from "../index.ts";

const NOW = 1_000;
const CHECK_CODE = "web.intervention.required";

/** Four page steps in a row, then End. Which of them meet a check is up to each test. */
function pageFlow(stepIds: string[], extraEdges: AutomationStudioFlowDocument["edges"] = []): AutomationStudioFlowDocument {
  const nodes: AutomationStudioFlowDocument["nodes"] = [
    { id: "start", definitionId: "builtin.control.start", parameterValues: { emitTimestamp: false } },
    ...stepIds.map((id) => ({ id, definitionId: "domain.page.step" })),
    { id: "done", definitionId: "builtin.control.end" }
  ];
  const chain = ["start", ...stepIds, "done"];
  return {
    schemaVersion: "0.1",
    flowId: "flow.person-needed",
    ownerKind: "routine",
    ownerId: "routine.person-needed",
    name: "Person needed",
    createdAt: 1,
    updatedAt: 1,
    nodes,
    edges: [
      ...chain.slice(1).map((target, index) => ({ id: `e.${chain[index]}`, sourceNodeId: chain[index]!, targetNodeId: target, sourcePortId: "success", targetPortId: "in" })),
      ...extraEdges
    ]
  };
}

const CHECK_RESULT: AutomationNodeExecutionResult = {
  status: "failed",
  route: "failed",
  outputs: {},
  message: "A robot check is on the page.",
  failure: { category: "user_intervention_required", code: CHECK_CODE, retryable: false, stage: "execution" }
};

/**
 * What the domain's floor says of each page step: a press, which commits. A
 * press the check answered was made, so once the person clears the check the
 * run goes on from it (`../person-cleared.ts`); a step whose act was not made
 * runs again, which `./person-cleared.test.ts` covers.
 */
const PRESS_FLOOR = { effectClass: "commit" as const, permissionConsequences: [] };

/** A host that executes page steps, each a press: those in `checked` meet a check, the rest read the page. */
function pageHost(checked: ReadonlySet<string>, extra: AutomationStudioGraphExecutionOptions = {}): { executed: string[]; inputs: Record<string, Record<string, JsonValue>>; options: AutomationStudioGraphExecutionOptions } {
  const executed: string[] = [];
  const inputs: Record<string, Record<string, JsonValue>> = {};
  return {
    executed,
    inputs,
    options: {
      now: () => NOW,
      delay: () => Promise.resolve(),
      nativeNodeExecutor: (request) => {
        executed.push(request.node.id);
        inputs[request.node.id] = request.inputs;
        return Promise.resolve({ result: checked.has(request.node.id) ? CHECK_RESULT : { status: "success", route: "success", outputs: { text: `read by ${request.node.id}` } } });
      },
      resolveActionEffect: (node) => node.definitionId === "domain.page.step" ? PRESS_FLOOR : undefined,
      ...extra
    }
  };
}

function choice(askId: string, value: string): AutomationStudioAskAnswer {
  return { askId, answeredAt: NOW + 5, kind: "choice", value, actorId: null };
}

/** A port that holds the run open and answers every ask the same way; `null` is nobody answering. */
function inPlacePort(value: string | null): { asked: AutomationStudioAsk[]; port: AutomationStudioParkingPort } {
  const asked: AutomationStudioAsk[] = [];
  return {
    asked,
    port: {
      open: (ask) => void asked.push(ask),
      awaitAnswer: (ask) => Promise.resolve(value === null ? undefined : choice(ask.askId, value))
    }
  };
}

function attemptOf(trace: AutomationStudioGraphExecutionTrace, nodeId: string) {
  return trace.attempts.filter((attempt) => attempt.nodeId === nodeId).at(-1);
}

describe("a step that meets something only a person can get past", () => {
  it("asks the person with the person-needed ask instead of failing", async () => {
    const host = pageHost(new Set(["check"]));
    const { asked, port } = inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);

    await runAutomationStudioGraph(pageFlow(["check", "read"]), { ...host.options, parking: port });

    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      askId: expect.stringMatching(/^person-needed\./),
      kind: "choice",
      parks: true,
      status: "pending",
      text: AUTOMATION_STUDIO_PERSON_NEEDED_TEXT,
      control: { kind: AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND },
      raisedBy: { stage: "execution", nodeId: "check", definitionId: "domain.page.step", attemptId: "check.attempt.2" }
    });
    expect(asked[0]?.options?.map((option) => option.id)).toEqual([AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION]);
  });

  it("goes on down success after Continue, and the next step reads the page fresh", async () => {
    const host = pageHost(new Set(["check"]));
    const { port } = inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);

    const trace = await runAutomationStudioGraph(pageFlow(["check", "read"]), { ...host.options, parking: port });

    expect(trace.status).toBe("succeeded");
    expect(trace.attempts.map((attempt) => attempt.nodeId)).toEqual(["start", "check", "read", "done"]);
    // The check was not retried by the ladder: the person got past it, once.
    expect(host.executed).toEqual(["check", "read"]);
    const check = attemptOf(trace, "check")!;
    expect(check.status).toBe("failed");
    expect(check.failure).toMatchObject({ category: "user_intervention_required", code: CHECK_CODE });
    expect(check.ask).toMatchObject({ status: "answered", route: "success", personNeeded: true });
    expect(check.recoveryDecision).toBeUndefined();
    // The failed step produced nothing, and nothing it did not produce reaches the next one.
    expect(host.inputs.read).toEqual({});
    expect(attemptOf(trace, "read")).toMatchObject({ status: "succeeded", outputs: { text: "read by read" } });
    // "Continue" is not Flow data: it is not written over an `answer` output.
    expect(trace.values.answer).toBeUndefined();
    expect(trace.values["check.answer"]).toBeUndefined();
  });

  it("t1131 finding 16: a wait nobody answered parks the run where it stands, takes no route, and goes on from there on Continue", async () => {
    const host = pageHost(new Set(["check"]));
    // A failed route the Flow has: nobody having come must not take it.
    const flow = pageFlow(["check", "read"], [{ id: "e.failed", sourceNodeId: "check", targetNodeId: "done", sourcePortId: "failed", targetPortId: "in" }]);
    const asked: AutomationStudioAsk[] = [];
    const waits: Array<{ expiresAtMs?: number }> = [];
    const trace = await runAutomationStudioGraph(flow, { ...host.options, parking: { open: (ask) => void asked.push(ask), awaitAnswer: async (_ask, wait) => {
      waits.push(wait);
      return undefined;
    } } });

    expect(waits).toHaveLength(1);
    expect(waits[0]!.expiresAtMs).toBeUndefined();
    expect(trace).toMatchObject({ status: "waiting", currentNodeId: "check", parked: { nodeId: "check", ask: { askId: asked[0]!.askId, status: "pending" } } });
    expect(trace.parked!.expiresAtMs).toBeUndefined();
    expect(host.executed).toEqual(["check"]);
    expect(attemptOf(trace, "check")?.ask).toMatchObject({ status: "pending", personNeeded: true });

    const resumed = await resumeAutomationStudioGraph({ flow, trace, resumption: { kind: "answer", answer: choice(asked[0]!.askId, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION) }, options: host.options });
    expect(resumed).toMatchObject({ outcome: "resumed", trace: { status: "succeeded" } });
    expect(host.executed).toEqual(["check", "read"]);
  });

  it("t1131 finding 16: a question its author gave a time of its own still takes its own way out when nobody answers in it", async () => {
    const host = pageHost(new Set());
    const raised: AutomationNodeExecutionResult = { status: "success", route: "success", outputs: {}, effects: [automationStudioAskEffect({ kind: "confirm", parks: true, timeoutMs: 500, onTimeout: "deny", routes: { granted: "success", denied: "failed", timedOut: "failed" }, text: "Go on?" })] };
    const trace = await runAutomationStudioGraph(pageFlow(["one", "two"]), { ...host.options, nativeNodeExecutor: (request) => Promise.resolve({ result: request.node.id === "one" ? raised : { status: "success", route: "success", outputs: {} } }), parking: { open: () => undefined, awaitAnswer: () => Promise.resolve(undefined) } });
    expect(trace.status).toBe("failed");
    expect(attemptOf(trace, "one")?.ask).toMatchObject({ status: "expired", route: "failed" });
  });

  it("ends failed with a person-needed ending when the person presses Stop, and runs no ladder", async () => {
    const host = pageHost(new Set(["check"]));
    const { port } = inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION);

    const trace = await runAutomationStudioGraph(pageFlow(["check", "read"]), { ...host.options, parking: port });

    expect(trace.status).toBe("failed");
    expect(trace.currentNodeId).toBe("check");
    expect(trace.message).toContain("a person was needed");
    expect(trace.message).toContain("the person pressed Stop");
    expect(trace.message).toContain("user_intervention_required");
    expect(trace.message).toContain(CHECK_CODE);
    expect(host.executed).toEqual(["check"]);
    const last = trace.attempts.at(-1)!;
    expect(last.nodeId).toBe("check");
    expect(last.failure).toMatchObject({ category: "user_intervention_required", code: CHECK_CODE });
    expect(last.ask).toMatchObject({ status: "answered", route: "failed", personNeeded: true });
    expect(last.recoveryDecision).toBeUndefined();
  });

  it("does not let the Flow's last step succeed by being stopped", async () => {
    const host = pageHost(new Set(["check"]));
    const flow = pageFlow(["check"]);
    const lastStep = { ...flow, edges: flow.edges.filter((edge) => edge.sourceNodeId !== "check"), nodes: flow.nodes.filter((node) => node.id !== "done") };

    const trace = await runAutomationStudioGraph(lastStep, { ...host.options, parking: inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION).port });

    expect(trace.status).toBe("failed");
    expect(trace.message).toContain("the person pressed Stop");
  });

  it("reaches the Flow's end on Continue when the check met its last step, which has no edge on (F18)", async () => {
    // `run-mwoq9g4l-dbd69bd6`: a saved Flow's last step, a next page, met the traffic screen; the person cleared it and
    // pressed Continue, and the run ended failed "the person pressed Stop", sending a finished Flow back to the model.
    const host = pageHost(new Set(["check"]));
    const flow = pageFlow(["read", "check"]);
    const lastStep = { ...flow, edges: flow.edges.filter((edge) => edge.sourceNodeId !== "check"), nodes: flow.nodes.filter((node) => node.id !== "done") };
    const { asked, port } = inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);

    const trace = await runAutomationStudioGraph(lastStep, { ...host.options, parking: port });

    expect(trace.status, trace.message).toBe("succeeded");
    expect(asked).toHaveLength(1);
    // The press the check answered was made: it is not made again, and nothing else runs.
    expect(host.executed).toEqual(["read", "check"]);
    expect(trace.message ?? "").not.toContain("pressed Stop");
    const check = attemptOf(trace, "check")!;
    expect(check.ask).toMatchObject({ status: "answered", route: "success", personNeeded: true });
    expect(check.recoveryDecision).toBeUndefined();
  });

  it("reaches the Flow's End on Continue when the check met the step before it", async () => {
    const host = pageHost(new Set(["check"]));
    const { port } = inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);

    const trace = await runAutomationStudioGraph(pageFlow(["read", "check"]), { ...host.options, parking: port });

    expect(trace.status, trace.message).toBe("succeeded");
    expect(trace.attempts.map((attempt) => attempt.nodeId)).toEqual(["start", "read", "check", "done"]);
    expect(host.executed).toEqual(["read", "check"]);
  });

  it("takes a failed route the Flow authored, as every ask does", async () => {
    const host = pageHost(new Set(["check"]));
    const flow = pageFlow(["check", "read"], [{ id: "e.check.failed", sourceNodeId: "check", targetNodeId: "done", sourcePortId: "failed", targetPortId: "in" }]);

    const trace = await runAutomationStudioGraph(flow, { ...host.options, parking: inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION).port });

    expect(trace.status).toBe("succeeded");
    expect(trace.attempts.map((attempt) => attempt.nodeId)).toEqual(["start", "check", "done"]);
    expect(attemptOf(trace, "check")?.recoveryDecision).toBeUndefined();
  });

  it("fails as it always did when no parking port is bound: nobody asked, the ladder decides", async () => {
    // A step with no floor, so the ladder, not the effect check a committing press's lost answer gets, decides.
    const host = pageHost(new Set(["check"]), { resolveActionEffect: () => undefined });

    const trace = await runAutomationStudioGraph(pageFlow(["check", "read"]), host.options);

    expect(trace.status).toBe("failed");
    expect(trace.parked).toBeUndefined();
    const check = attemptOf(trace, "check")!;
    expect(check.ask).toBeUndefined();
    expect(check.recoveryDecision).toBeDefined();
    expect(check.failure).toMatchObject({ category: "user_intervention_required", code: CHECK_CODE });
    expect(trace.message ?? "").not.toContain("a person was needed");
  });

  it("does not add a question to a step that raised its own", async () => {
    const asked: AutomationStudioAsk[] = [];
    const flow = pageFlow(["check"]);
    const trace = await runAutomationStudioGraph(flow, {
      now: () => NOW,
      nativeNodeExecutor: () => Promise.resolve({
        result: {
          ...CHECK_RESULT,
          effects: [{ type: "ask.requested", payload: { kind: "confirm", parks: true, text: "Own question?" } }]
        }
      }),
      parking: { open: (ask) => void asked.push(ask) }
    });

    expect(trace.status).toBe("waiting");
    expect(asked.map((ask) => ask.text)).toEqual(["Own question?"]);
    expect(attemptOf(trace, "check")?.ask?.personNeeded).toBeUndefined();
  });
});

describe("a run parked durably on a person-needed ask", () => {
  async function parkedAtCheck(): Promise<{ trace: AutomationStudioGraphExecutionTrace; host: ReturnType<typeof pageHost>; flow: AutomationStudioFlowDocument }> {
    const host = pageHost(new Set(["check"]));
    const flow = pageFlow(["check", "read"]);
    const trace = await runAutomationStudioGraph(flow, { ...host.options, parking: { open: () => undefined } });
    return { trace, host, flow };
  }

  it("parks with the marked ask and its routes", async () => {
    const { trace } = await parkedAtCheck();

    expect(trace.status).toBe("waiting");
    expect(trace.parked?.ask.control?.kind).toBe(AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND);
    expect(trace.parked?.routes).toEqual({ granted: "success", denied: "failed", timedOut: "failed" });
    expect(trace.parked).not.toHaveProperty("expiresAtMs");
    expect(attemptOf(trace, "check")?.ask).toMatchObject({ status: "pending", personNeeded: true });
  });

  it("resumes down success on Continue without running the checked step again", async () => {
    const { trace, host, flow } = await parkedAtCheck();

    const resumed = await resumeAutomationStudioGraph({ flow, trace, resumption: { kind: "answer", answer: choice(trace.parked!.ask.askId, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION) }, options: host.options });

    expect(resumed.outcome).toBe("resumed");
    const run = (resumed as { trace: AutomationStudioGraphExecutionTrace }).trace;
    expect(run.status).toBe("succeeded");
    expect(run.attempts.map((attempt) => attempt.nodeId)).toEqual(["start", "check", "read", "done"]);
    expect(host.executed).toEqual(["check", "read"]);
    expect(attemptOf(run, "check")?.ask).toMatchObject({ askId: trace.parked!.ask.askId, status: "answered", route: "success", personNeeded: true });
  });

  it("resumes to the Flow's end on Continue when the parked step is its last, with no edge on (F18)", async () => {
    const host = pageHost(new Set(["check"]));
    const full = pageFlow(["read", "check"]);
    const flow = { ...full, edges: full.edges.filter((edge) => edge.sourceNodeId !== "check"), nodes: full.nodes.filter((node) => node.id !== "done") };
    const trace = await runAutomationStudioGraph(flow, { ...host.options, parking: { open: () => undefined } });
    expect(trace.status).toBe("waiting");

    const resumed = await resumeAutomationStudioGraph({ flow, trace, resumption: { kind: "answer", answer: choice(trace.parked!.ask.askId, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION) }, options: host.options });

    expect(resumed.outcome).toBe("resumed");
    const run = (resumed as { trace: AutomationStudioGraphExecutionTrace }).trace;
    expect(run.status, run.message).toBe("succeeded");
    expect(host.executed).toEqual(["read", "check"]);
  });

  it("t1131 finding 16: is never settled by nobody having answered, however long it has stood", async () => {
    const { trace, host, flow } = await parkedAtCheck();
    const resumed = await resumeAutomationStudioGraph({ flow, trace, resumption: { kind: "timeout" }, options: { ...host.options, now: () => NOW + 365 * 24 * 3_600_000 } });
    expect(resumed).toMatchObject({ outcome: "refused", reason: "not_expired" });
    expect(host.executed).toEqual(["check"]);
  });

  it("resumes down failed on Stop and ends with the person-needed ending", async () => {
    const { trace, host, flow } = await parkedAtCheck();

    const resumed = await resumeAutomationStudioGraph({ flow, trace, resumption: { kind: "answer", answer: choice(trace.parked!.ask.askId, AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION) }, options: host.options });

    expect(resumed.outcome).toBe("resumed");
    const run = (resumed as { trace: AutomationStudioGraphExecutionTrace }).trace;
    expect(run.status).toBe("failed");
    expect(run.message).toContain("the person pressed Stop");
    expect(run.message).toContain(CHECK_CODE);
    expect(host.executed).toEqual(["check"]);
    const last = run.attempts.at(-1)!;
    expect(last.failure).toMatchObject({ category: "user_intervention_required", code: CHECK_CODE });
    expect(last.recoveryDecision).toBeUndefined();
  });
});

describe("a check that is still there after Continue", () => {
  const steps = ["one", "two", "three", "four"];

  it(`stops asking after ${AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN} asks and ends with the person-needed ending`, async () => {
    const host = pageHost(new Set(steps));
    const { asked, port } = inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);

    const trace = await runAutomationStudioGraph(pageFlow(steps), { ...host.options, parking: port });

    expect(asked).toHaveLength(AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN);
    expect(trace.status).toBe("failed");
    expect(trace.currentNodeId).toBe("four");
    expect(trace.message).toContain(`asked ${AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN} times`);
    expect(trace.message).toContain(CHECK_CODE);
    const last = trace.attempts.at(-1)!;
    expect(last).toMatchObject({ nodeId: "four", failure: { category: "user_intervention_required", code: CHECK_CODE } });
    expect(last.ask).toBeUndefined();
    expect(last.recoveryDecision).toBeUndefined();
    expect(host.executed).toEqual(steps);
  });

  it("asks at every check a person cleared, however many the run meets, and goes on from each in place", async () => {
    // A site that puts a fresh check in front of every other load (run-mwa19obz-abd5d558): each is cleared, and the step after it reads the page.
    const flowSteps = ["c1", "r1", "c2", "r2", "c3", "r3", "c4", "r4", "c5", "r5"];
    const host = pageHost(new Set(["c1", "c2", "c3", "c4", "c5"]));
    const { asked, port } = inPlacePort(AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);

    const trace = await runAutomationStudioGraph(pageFlow(flowSteps), { ...host.options, parking: port });

    expect(asked).toHaveLength(5);
    expect(trace.status).toBe("succeeded");
    // Nothing ran twice, and nothing started over: each check was passed where it stood.
    expect(host.executed).toEqual(flowSteps);
    for (const id of ["c1", "c2", "c3", "c4", "c5"]) expect(attemptOf(trace, id)?.ask).toMatchObject({ status: "answered", route: "success", personNeeded: true });
  });

  it("keeps the count across durable parks", async () => {
    const host = pageHost(new Set(steps));
    const flow = pageFlow(steps);
    const options = { ...host.options, parking: { open: () => undefined } };
    let trace = await runAutomationStudioGraph(flow, options);
    let parks = 0;
    while (trace.status === "waiting" && parks < 10) {
      parks += 1;
      const resumed = await resumeAutomationStudioGraph({ flow, trace, resumption: { kind: "answer", answer: choice(trace.parked!.ask.askId, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION) }, options });
      trace = (resumed as { trace: AutomationStudioGraphExecutionTrace }).trace;
    }

    expect(parks).toBe(AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN);
    expect(trace.status).toBe("failed");
    expect(trace.message).toContain(`asked ${AUTOMATION_STUDIO_PERSON_NEEDED_ASKS_PER_RUN} times`);
  });
});


describe("person asks across repeated saved Flow runs", () => {
  it("persists a fresh question instead of reusing an earlier answered receipt", async () => {
    const stored = new Map<string, AutomationStudioAskAnswer | null>();
    const asked: AutomationStudioAsk[] = [];
    const port: AutomationStudioParkingPort = {
      open: (ask) => {
        if (stored.has(ask.askId)) throw new Error("duplicate project ask identity");
        stored.set(ask.askId, null);
        asked.push(ask);
      },
      awaitAnswer: (ask) => {
        expect(stored.get(ask.askId)).toBeNull();
        const answer = choice(ask.askId, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION);
        stored.set(ask.askId, answer);
        return Promise.resolve(answer);
      }
    };
    const flow = pageFlow(["check", "read"]);
    const first = await runAutomationStudioGraph(flow, { ...pageHost(new Set(["check"])).options, parking: port });
    const second = await runAutomationStudioGraph(flow, { ...pageHost(new Set(["check"])).options, parking: port });
    expect(first.status).toBe("succeeded");
    expect(second.status).toBe("succeeded");
    expect(asked).toHaveLength(2);
    expect(asked[0]!.askId).not.toBe(asked[1]!.askId);
    expect(asked[0]!.raisedBy.attemptId).toBe(asked[1]!.raisedBy.attemptId);
    expect(stored.size).toBe(2);
  });
});
