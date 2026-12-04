// The build's test runs a repeat as a loop (design t252 D6, `../replay-span.ts`).
//
// Before t252 a repeat span was sent once, on the row the build explored, and
// excused as a step the Flow does not always run: live run
// `run-murwcaj0-40e56557` pressed one row's Confirm while exploring, the test
// resent that one press, and nothing ever ran the loop the stored Flow holds.
// Now a span whose list step returned its rows in this test runs once per row,
// in order, each member sent with that row when its node takes one and with its
// bound values resolved for it; a span over a check runs while the check
// replays. Without rows (an older host, a list step that was only checked, a
// node the caller cannot describe) it runs once and is excused, as before. A
// do-while (read-list design S2) runs its span until its last step ends it.
// The llm barrel first, as `../../decision-context/tests/recorded-runs.ts` says why.
import { describe, expect, it } from "vitest";
import { automationStudioFlowDraftReplaySteps, replayAutomationStudioFlowDraft, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../flow-authoring/draft/index.ts";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { AUTOMATION_STUDIO_MAX_UNSEEN_PASSES } from "../../../../engine/automation/progress/index.ts";
import { AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE, AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_UNRESOLVED_BINDING_CODE, type AutomationStudioFlowDraftReplayNode } from "../replay/index.ts";

const REPLAYED = "core.replay.replayed";

/** The nodes this library holds: a list read, a press that takes the row, a type that does not, a check. */
const NODES: Record<string, AutomationStudioFlowDraftReplayNode> = {
  "node.list": { inputs: [], outputs: [{ id: "records", type: "array" }, { id: "count", type: "number" }] },
  "node.press": { inputs: [{ id: "item" }], outputs: [] },
  "node.type": { inputs: [], outputs: [] },
  "node.check": { inputs: [], outputs: [{ id: "found", type: "boolean" }] }
};
const nodeOf = (id: string) => NODES[id];

const ROWS: JsonObject[] = [{ name: "Ada", mutual: 3 }, { name: "Ben", mutual: 5 }];

const state = (path: string, fallback?: JsonValue): JsonObject => ({ $state: { path, ...(fallback === undefined ? {} : { fallback }) } });

const step = (position: number, node: string, over: Partial<AutomationStudioFlowDraftStep> = {}, parameters: JsonObject = { target: `#s${position}` }, consequences: string[] = []): AutomationStudioFlowDraftStep => ({
  position,
  id: `d${position}`,
  iteration: position,
  actionId: node,
  toolId: "core.run_node",
  input: { node, parameters, consequences },
  ranWith: { node, parameters, consequences },
  effect: node === "node.list" || node === "node.check" ? "observe" : "mutate",
  effectApplied: true,
  disposition: "kept",
  proposes: true,
  replay: { from: { location: `https://site.test/${position}` }, produced: { at: position } },
  ...over
});

/** list, press (repeat over the list through the type), type with a bound input, then a press after the loop. */
const loopDraft = (pressParameters: JsonObject = { target: "#confirm" }, pressConsequences: string[] = []) => [
  step(1, "node.list", {}, { where: "mutual > 2" }),
  step(2, "node.press", { routing: { kind: "repeat", over: "d1", through: "d3" } }, pressParameters, pressConsequences),
  step(3, "node.type", {}, { text: state("note", "hello"), to: state("item.name") }),
  step(4, "node.press", {}, { target: "#done" })
];

type Call = { callId: string; value: JsonObject };

/**
 * A host: the list returns `rows` (no `outputs` when undefined); `answers` overrides a call's code by its call id.
 * `moves` is how many calls show the page moving (a state digest that changed); the rest show it as it was. `turns` is
 * how many states the calls go round, one after the other.
 */
function host(options: { rows?: JsonValue; answers?: Record<string, string>; checks?: number; moves?: number; turns?: number } = {}) {
  const calls: Call[] = [];
  let moved = 0;
  let checks = options.checks ?? 0;
  const executeTool = async ({ callId, value }: Call): Promise<AutomationStudioLlmEvidenceToolExecutionResult> => {
    calls.push({ callId, value });
    if (value.replay === "reset") return { kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: true, resultCode: REPLAYED };
    if (value.node === "node.check") {
      const holds = checks > 0;
      checks -= 1;
      return { kind: "llm_evidence_tool_execution", evidence: { holds }, effectApplied: false, resultCode: holds ? REPLAYED : "core.replay.failed" };
    }
    const code = options.answers?.[callId] ?? (value.replay === "verify" ? "core.replay.verified" : REPLAYED);
    const moves = options.moves !== undefined && moved < options.moves;
    if (moves) moved += 1;
    return {
      ...(options.moves === undefined ? {} : { stateDigests: moves ? { before: `page.${moved}`, after: `page.${moved + 1}` } : { before: `page.${moved + 1}`, after: `page.${moved + 1}` } }),
      ...(options.turns === undefined ? {} : { stateDigests: { before: `view.${calls.length % options.turns}`, after: `view.${(calls.length + 1) % options.turns}` } }),
      kind: "llm_evidence_tool_execution",
      evidence: { call: callId },
      effectApplied: code === REPLAYED,
      resultCode: code,
      ...(value.node === "node.list" && options.rows !== undefined ? { outputs: { records: options.rows, count: 2 } } : {})
    };
  };
  return { calls, executeTool };
}

const test = (steps: AutomationStudioFlowDraftStep[], executor: ReturnType<typeof host>, withNodes = true, lastingActs?: ReadonlySet<string>) =>
  replayAutomationStudioFlowDraft({ steps, attempt: 1, executeTool: executor.executeTool, ...(withNodes ? { nodeOf } : {}), ...(lastingActs ? { lastingActs } : {}) });

describe("a repeat over a list, in the build's test", () => {
  it("runs every member once per row the list returned in this test, in order", async () => {
    const executor = host({ rows: ROWS });
    const replayed = await test(loopDraft(), executor);
    expect(executor.calls.map((call) => call.callId)).toEqual([
      "dryrun.1.reset", "dryrun.1.1",
      "dryrun.1.2.pass.1", "dryrun.1.3.pass.1",
      "dryrun.1.2.pass.2", "dryrun.1.3.pass.2",
      "dryrun.1.4"
    ]);
    expect(replayed.verdict.ok).toBe(true);
    const press = replayed.verdict.outcomes.find((outcome) => outcome.step === 2)!;
    expect(press).toMatchObject({ status: "replayed", passes: [{ pass: 1, status: "replayed", resultCode: REPLAYED }, { pass: 2, status: "replayed", resultCode: REPLAYED }] });
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 4)!.passes).toBeUndefined();
    expect(replayed.observations.filter((each) => each.step === 3).map((each) => [each.pass, each.of])).toEqual([[1, 2], [2, 2]]);
    expect(replayed.observations.find((each) => each.step === 1)!.pass).toBeUndefined();
  });

  it("sends the row only to a member whose node takes it, resolves every member's bindings for the row, and sends no produced with a row", async () => {
    const executor = host({ rows: ROWS });
    await test(loopDraft(), executor);
    const press = executor.calls.find((call) => call.callId === "dryrun.1.2.pass.2")!.value;
    expect(press).toMatchObject({ node: "node.press", item: ROWS[1], parameters: { target: "#confirm" }, replay: "step" });
    expect(press.produced).toBeUndefined();
    const type = executor.calls.find((call) => call.callId === "dryrun.1.3.pass.2")!.value;
    expect(type.item).toBeUndefined();
    // An input takes its test value; a row field is the pass's row.
    expect(type.parameters).toEqual({ text: "hello", to: "Ben" });
    expect(type.produced).toEqual({ at: 3 });
  });

  it("refuses on a pass that did not replay, with that pass's code and page", async () => {
    const executor = host({ rows: ROWS, answers: { "dryrun.1.2.pass.2": "core.replay.unreproducible" } });
    const replayed = await test(loopDraft(), executor);
    expect(replayed.verdict.ok).toBe(false);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({
      status: "unreproducible", resultCode: "core.replay.unreproducible",
      passes: [{ pass: 1, status: "replayed" }, { pass: 2, status: "unreproducible" }]
    });
    expect(replayed.evidence).toEqual({ callId: "dryrun.1.2.pass.2", toolId: "core.run_node", value: { call: "dryrun.1.2.pass.2" } });
  });

  it("passes a pass the site remembers: the row the build already did", async () => {
    const executor = host({ rows: ROWS, answers: { "dryrun.1.2.pass.1": "core.replay.remembered" } });
    const replayed = await test(loopDraft(), executor);
    expect(replayed.verdict.ok).toBe(true);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)!.passes!.map((each) => each.status)).toEqual(["replayed", "replayed"]);
  });

  it("checks a lasting act once per row, never presses it", async () => {
    const executor = host({ rows: ROWS });
    const replayed = await test(loopDraft({ target: "#confirm" }, ["modify_existing"]), executor);
    const presses = executor.calls.filter((call) => call.value.node === "node.press" && call.callId.includes(".pass."));
    expect(presses.map((call) => [call.value.replay, call.value.item])).toEqual([["verify", ROWS[0]], ["verify", ROWS[1]]]);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({ mode: "verify", status: "replayed", resultCode: "core.replay.verified" });
  });

  it("runs no member for a list with no rows in the test", async () => {
    const executor = host({ rows: [] });
    const replayed = await test(loopDraft(), executor);
    expect(executor.calls.map((call) => call.callId)).toEqual(["dryrun.1.reset", "dryrun.1.1", "dryrun.1.4"]);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({ status: "replayed", passes: [] });
    expect(replayed.verdict.ok).toBe(true);
  });

  it("replays every finite-list row beyond the retired For Each safety default", async () => {
    const executor = host({ rows: Array.from({ length: 101 }, (_, index) => ({ name: `r${index}` })) });
    const replayed = await test(loopDraft(), executor);
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.2.pass.")).length).toBe(101);
    expect(replayed.verdict.ok).toBe(true);
    expect(replayed.verdict.outcomes.filter((outcome) => outcome.step === 2 || outcome.step === 3).map((outcome) => [outcome.status, outcome.resultCode])).toEqual([
      ["replayed", REPLAYED],
      ["replayed", REPLAYED]
    ]);
  });
});

// F5 (`run-mvecxeci-1c2cc227`): a repeat over a list with most is For Each's stop after, so the test runs only the
// list's first rows, as the Flow will, and a long list cut to a few rows is within the loop's bound.
describe("a repeat over a list with most, in the build's test", () => {
  const firstRows = (most: number) => loopDraft().map((each) => each.position === 2 ? { ...each, routing: { kind: "repeat" as const, over: "d1", through: "d3", most } } : each);

  it("runs every member once for each of the list's first rows only, in order", async () => {
    const executor = host({ rows: [...ROWS, { name: "Cy", mutual: 4 }] });
    const replayed = await test(firstRows(2), executor);
    expect(executor.calls.map((call) => call.callId)).toEqual([
      "dryrun.1.reset", "dryrun.1.1",
      "dryrun.1.2.pass.1", "dryrun.1.3.pass.1",
      "dryrun.1.2.pass.2", "dryrun.1.3.pass.2",
      "dryrun.1.4"
    ]);
    expect(executor.calls.find((call) => call.callId === "dryrun.1.2.pass.2")!.value.item).toEqual(ROWS[1]);
    expect(replayed.verdict.ok).toBe(true);
    expect(replayed.observations.filter((each) => each.step === 3).map((each) => [each.pass, each.of])).toEqual([[1, 2], [2, 2]]);
  });

  it("takes a list longer than the loop's bound when most cuts it within it", async () => {
    const executor = host({ rows: Array.from({ length: 150 }, (_, index) => ({ name: `r${index}` })) });
    const replayed = await test(firstRows(3), executor);
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.2.pass.")).length).toBe(3);
    expect(replayed.verdict.ok).toBe(true);
  });
});

describe("a repeat the test knows no rows for runs once, excused, as before t252", () => {
  const cases: [string, { rows?: JsonValue }, boolean][] = [
    ["the host sends no outputs", {}, true],
    ["the caller cannot describe the nodes", { rows: ROWS }, false],
    ["the rows are not records", { rows: ["Ada", "Ben"] }, true]
  ];
  for (const [name, options, withNodes] of cases) {
    it(`when ${name}`, async () => {
      const executor = host({ ...options, answers: { "dryrun.1.2": "core.replay.unreproducible" } });
      const replayed = await test(loopDraft(), executor, withNodes);
      expect(executor.calls.map((call) => call.callId)).toEqual(["dryrun.1.reset", "dryrun.1.1", "dryrun.1.2", "dryrun.1.4"]);
      expect(executor.calls[2]!.value.item).toBeUndefined();
      expect(executor.calls[2]!.value.produced).toEqual({ at: 2 });
      expect(replayed.verdict.outcomes.every((outcome) => outcome.passes === undefined)).toBe(true);
      // Step 3's row binding has no row to take, so nothing is sent for it, and the span is excused.
      expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_UNRESOLVED_BINDING_CODE });
      expect(replayed.verdict.ok).toBe(true);
    });
  }

  it("when the list step was only checked", async () => {
    const steps = loopDraft();
    steps[0] = step(1, "node.list", { effect: "mutate" }, { where: "mutual > 2" }, ["modify_existing"]);
    const executor = host({ rows: ROWS });
    const replayed = await test(steps, executor);
    expect(executor.calls.map((call) => call.callId)).toEqual(["dryrun.1.reset", "dryrun.1.1", "dryrun.1.2", "dryrun.1.4"]);
    expect(replayed.verdict.outcomes.every((outcome) => outcome.passes === undefined)).toBe(true);
  });
});

describe("bindings on a step outside a repeat", () => {
  it("sends an input's test value, and an unchanged call when the step holds no binding", async () => {
    const steps = [step(1, "node.type", {}, { text: state("note", "hello") }), step(2, "node.press")];
    const executor = host();
    const replayed = await test(steps, executor);
    expect(executor.calls[1]!.value).toMatchObject({ parameters: { text: "hello" }, produced: { at: 1 } });
    expect(executor.calls[2]!.value).toEqual({ node: "node.press", parameters: { target: "#s2" }, consequences: [], replay: "step", from: { location: "https://site.test/2" }, produced: { at: 2 } });
    expect(replayed.verdict.ok).toBe(true);
  });

  it("fails a step whose binding has nothing to take it from, sending nothing for it", async () => {
    const steps = [step(1, "node.type", {}, { to: state("item.name") }), step(2, "node.press")];
    const executor = host();
    const replayed = await test(steps, executor);
    expect(executor.calls.map((call) => call.callId)).toEqual(["dryrun.1.reset", "dryrun.1.2"]);
    expect(replayed.verdict.outcomes[0]).toMatchObject({ step: 1, status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_UNRESOLVED_BINDING_CODE });
    expect(replayed.verdict.ok).toBe(false);
  });
});

describe("a repeat over a check", () => {
  const whileDraft = () => [
    step(1, "node.press", {}, { target: "#open" }),
    step(2, "node.check", {}, { target: "#next" }),
    step(3, "node.press", { routing: { kind: "repeat", over: "d2", through: "d3" } }, { target: "#next" }),
    step(4, "node.press", {}, { target: "#done" })
  ];

  it("runs the body while the check replays, asking the check again after each pass", async () => {
    const executor = host({ checks: 3 });
    const replayed = await test(whileDraft(), executor);
    expect(executor.calls.map((call) => call.callId)).toEqual([
      "dryrun.1.reset", "dryrun.1.1", "dryrun.1.2",
      "dryrun.1.3.pass.1", "dryrun.1.2.pass.2",
      "dryrun.1.3.pass.2", "dryrun.1.2.pass.3",
      "dryrun.1.3.pass.3", "dryrun.1.2.pass.4",
      "dryrun.1.4"
    ]);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)!.passes).toHaveLength(3);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({ status: "replayed" });
    expect(replayed.verdict.ok).toBe(true);
  });

  it("runs past the 100 passes it once failed at while each pass moves the page, until the check ends it", async () => {
    const executor = host({ checks: 151, moves: 1000 });
    const replayed = await test(whileDraft(), executor);
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(151);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "replayed" });
  });

  it("fails the body once three passes in a row got nowhere while the check still held", async () => {
    const executor = host({ checks: 1000 });
    const replayed = await test(whileDraft(), executor);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE });
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(3);
    expect(replayed.verdict.ok).toBe(false);
  });

  // Design 4.2(e): the while plan was made whenever the check was asked to run,
  // held or not, so a check that failed its first ask still ran the body once
  // as a loop pass; and that check, failing, refused a Flow that would simply
  // run the span zero times.
  it("makes no while plan when the check's first ask did not hold, and excuses that check as a check", async () => {
    const executor = host({ checks: 0 });
    const excusable = new Map<string, unknown>();
    const replayed = await replayAutomationStudioFlowDraft({
      steps: whileDraft(),
      attempt: 1,
      nodeOf,
      executeTool: async (input: Call & { excusable?: string }) => {
        excusable.set(input.callId, input.excusable);
        return executor.executeTool(input);
      }
    });
    expect(executor.calls.map((call) => call.callId)).toEqual(["dryrun.1.reset", "dryrun.1.1", "dryrun.1.2", "dryrun.1.3", "dryrun.1.4"]);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({ status: "failed", excused: "check" });
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)!.passes).toBeUndefined();
    expect(excusable.get("dryrun.1.2")).toBe("check");
    expect(excusable.get("dryrun.1.1")).toBeUndefined();
    expect(replayed.verdict.ok).toBe(true);
  });

  it("never excuses a list a span walks as a check: a list read that fails refuses", async () => {
    const executor = host({ rows: ROWS, answers: { "dryrun.1.1": "core.replay.failed" } });
    const replayed = await test(loopDraft(), executor);
    const list = replayed.verdict.outcomes.find((outcome) => outcome.step === 1)!;
    expect(list).toMatchObject({ status: "failed" });
    expect(list).not.toHaveProperty("excused");
    expect(replayed.verdict.ok).toBe(false);
  });
});

// Read-list design S2 (4.2(e), contract C6): a span run, then run again while
// its last step succeeds -- read the list, press Next, again while Next found a
// page. The last member's `core.replay.ended` is that pass passing and the loop
// ending; reaching `most` ends the loop too, and neither is a failure.
describe("a do-while repeat, in the build's test", () => {
  const ENDED = "core.replay.ended";
  const doWhileDraft = (most?: number) => [
    step(1, "node.press", {}, { target: "#open" }),
    step(2, "node.list", { routing: { kind: "repeat", through: "d3", while: "d3", ...(most === undefined ? {} : { most }) } }, { where: "all" }),
    step(3, "node.press", {}, { target: "#next" }),
    step(4, "node.press", {}, { target: "#done" })
  ];

  it("runs the span pass by pass until its last step answers ended, and passes", async () => {
    const executor = host({ rows: ROWS, answers: { "dryrun.1.3.pass.3": ENDED } });
    const replayed = await test(doWhileDraft(), executor);
    expect(executor.calls.map((call) => call.callId)).toEqual([
      "dryrun.1.reset", "dryrun.1.1",
      "dryrun.1.2.pass.1", "dryrun.1.3.pass.1",
      "dryrun.1.2.pass.2", "dryrun.1.3.pass.2",
      "dryrun.1.2.pass.3", "dryrun.1.3.pass.3",
      "dryrun.1.4"
    ]);
    expect(replayed.verdict.ok).toBe(true);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({ status: "replayed", passes: [{ pass: 1 }, { pass: 2 }, { pass: 3 }] });
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({
      status: "replayed",
      passes: [{ pass: 1, status: "replayed" }, { pass: 2, status: "replayed" }, { pass: 3, status: "replayed", resultCode: ENDED }]
    });
    expect(replayed.verdict.outcomes.every((outcome) => outcome.excused === undefined)).toBe(true);
    expect(replayed.observations.filter((each) => each.step === 2).map((each) => [each.pass, each.of])).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(replayed.evidence).toBeUndefined();
  });

  it("is planned without a node lookup: it needs no list and no check", async () => {
    const executor = host({ answers: { "dryrun.1.3.pass.2": ENDED } });
    const replayed = await test(doWhileDraft(), executor, false);
    expect(executor.calls.filter((call) => call.callId.includes(".pass.")).map((call) => call.callId)).toEqual(["dryrun.1.2.pass.1", "dryrun.1.3.pass.1", "dryrun.1.2.pass.2", "dryrun.1.3.pass.2"]);
    expect(replayed.verdict.ok).toBe(true);
  });

  it("stops at most passes, and reaching them is the loop ending, not a failure", async () => {
    const executor = host({ rows: ROWS });
    const replayed = await test(doWhileDraft(2), executor);
    expect(executor.calls.map((call) => call.callId)).toEqual([
      "dryrun.1.reset", "dryrun.1.1",
      "dryrun.1.2.pass.1", "dryrun.1.3.pass.1",
      "dryrun.1.2.pass.2", "dryrun.1.3.pass.2",
      "dryrun.1.4"
    ]);
    for (const at of [2, 3]) {
      const outcome = replayed.verdict.outcomes.find((each) => each.step === at)!;
      expect(outcome).toMatchObject({ status: "replayed" });
      expect(outcome.resultCode).not.toBe(AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE);
      expect(outcome.passes).toHaveLength(2);
    }
    expect(replayed.verdict.ok).toBe(true);
  });

  it("runs past the old default of 50 passes while each pass moves the page, and fails once three passes in a row moved nothing (t1131)", async () => {
    // Two calls a pass after the opening press: 120 passes move the page, the next three do not.
    const executor = host({ rows: ROWS, moves: 1 + 2 * 120 });
    const replayed = await test(doWhileDraft(), executor);
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(123);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE });
    expect(replayed.verdict.ok).toBe(false);
  });

  it("lets a pass or two stand still, as a slow page does, and goes on to its end", async () => {
    // Pass 1 stores the rows, passes 2 and 3 store the same and show no move, and the step of pass 4 ends the loop.
    const executor = host({ rows: ROWS, answers: { "dryrun.1.3.pass.4": ENDED } });
    const replayed = await test(doWhileDraft(), executor);
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(4);
    expect(replayed.verdict.ok).toBe(true);
  });

  it("fails a loop whose passes keep storing nothing new and showing no move, rather than going round on a page it cannot see change", async () => {
    const executor = host({ rows: ROWS });
    const replayed = await test(doWhileDraft(), executor);
    // Pass 1 stored the rows; passes 2 to 4 stored the same and nothing moved.
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(4);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE });
  });

  it("runs every pass an author's most asks for where the host shows no digests, and stops one it sees standing still", async () => {
    const unseen = host({ rows: ROWS });
    expect((await test(doWhileDraft(8), unseen)).verdict.ok).toBe(true);
    expect(unseen.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(8);
    const seen = host({ rows: ROWS, moves: 0 });
    expect((await test(doWhileDraft(8), seen)).verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE });
    expect(seen.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(4);
  });

  it("t1131 finding 2: fails a loop whose passes only come back to states it was in, and a check that goes on holding over them", async () => {
    const executor = host({ rows: ROWS, turns: 3 });
    const replayed = await test(doWhileDraft(), executor);
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBeLessThan(8);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE });
    const bounded = host({ rows: ROWS, turns: 3 });
    expect((await test(doWhileDraft(500), bounded)).verdict.ok).toBe(false);
    expect(bounded.calls.length).toBeLessThan(20);
  });

  it("t1131 finding 2: ends a loop its author gave more passes than it can be seen to need, where nothing can be seen of it", async () => {
    const executor = host();
    const replayed = await test(doWhileDraft(Number.MAX_SAFE_INTEGER), executor);
    expect(executor.calls.filter((call) => call.callId.startsWith("dryrun.1.3.pass.")).length).toBe(AUTOMATION_STUDIO_MAX_UNSEEN_PASSES + 3);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 3)).toMatchObject({ status: "failed", resultCode: AUTOMATION_STUDIO_FLOW_DRAFT_REPLAY_NO_PROGRESS_CODE });
  });

  it("refuses when the read fails on pass 1: a real failure, and the loop goes no further", async () => {
    const executor = host({ rows: ROWS, answers: { "dryrun.1.2.pass.1": "core.replay.failed" } });
    const replayed = await test(doWhileDraft(), executor);
    expect(executor.calls.map((call) => call.callId)).toEqual(["dryrun.1.reset", "dryrun.1.1", "dryrun.1.2.pass.1", "dryrun.1.3.pass.1", "dryrun.1.4"]);
    const read = replayed.verdict.outcomes.find((outcome) => outcome.step === 2)!;
    expect(read).toMatchObject({ status: "failed", resultCode: "core.replay.failed", passes: [{ pass: 1, status: "failed" }] });
    expect(read).not.toHaveProperty("excused");
    expect(replayed.evidence).toEqual({ callId: "dryrun.1.2.pass.1", toolId: "core.run_node", value: { call: "dryrun.1.2.pass.1" } });
    expect(replayed.verdict.ok).toBe(false);
  });

  it("reads ended from any member but the last as that member failing", async () => {
    const executor = host({ rows: ROWS, answers: { "dryrun.1.2.pass.1": ENDED } });
    const replayed = await test(doWhileDraft(), executor);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({ status: "failed", resultCode: ENDED });
    expect(replayed.verdict.ok).toBe(false);
  });

  // Read-list design 5.1: the build-test judge is shown the answer the run's end
  // makes of every pass's rows (`../../../result-verification/build-test/stores.ts`),
  // so each pass's observation carries the rows that pass's read stored -- beside
  // its evidence, never in it: the evidence is what a judge or a step log is sent.
  it("carries each pass's stored rows on that pass's observation, and a straight read's on its own", async () => {
    const pages: Record<string, JsonObject[]> = { "dryrun.1.1": [{ name: "Featured" }], "dryrun.1.2.pass.1": [ROWS[0]!], "dryrun.1.2.pass.2": [ROWS[1]!] };
    const inner = host({ answers: { "dryrun.1.3.pass.2": ENDED } });
    const executeTool = async (call: Call): Promise<AutomationStudioLlmEvidenceToolExecutionResult> => {
      const answer = await inner.executeTool(call);
      const page = pages[call.callId];
      return page ? { ...answer, outputs: { records: page, count: page.length } } : answer;
    };
    const steps = [step(1, "node.list"), ...doWhileDraft().slice(1, 3)];
    const replayed = await replayAutomationStudioFlowDraft({ steps, attempt: 1, executeTool, nodeOf });
    expect(replayed.verdict.ok).toBe(true);
    expect(replayed.observations.map((each) => [each.step, each.pass, each.records])).toEqual([
      [1, undefined, [{ name: "Featured" }]],
      [2, 1, [ROWS[0]]], [3, 1, undefined],
      [2, 2, [ROWS[1]]], [3, 2, undefined]
    ]);
    for (const each of replayed.observations) expect(JSON.stringify(each.evidence)).not.toContain("Ada");
  });
});

// t688, live run `run-mvblov2i-abb7d82e`. Each of its three tests ran the next page
// over the read's 8 rows: pass 2 answered "no next page" and passes 3-8 sent it
// again to hear the same. And a rerun of that next page did again the read before
// it on its own page -- a do-while cut short of its last step -- and sent the read
// 50 times, the Repeat's whole bound, with nothing in the run able to end it.
describe("a page loop whose next page says there is no next page", () => {
  const ENDED = "core.replay.ended";
  const EIGHT: JsonObject[] = Array.from({ length: 8 }, (_, at) => ({ name: `Row ${at + 1}` }));

  it("sends a member that answered ended no more: the loop over the list ends there", async () => {
    const executor = host({ rows: EIGHT, answers: { "dryrun.1.2.pass.2": ENDED } });
    const steps = [
      step(1, "node.list", {}, { where: "all" }),
      step(2, "node.press", { routing: { kind: "repeat", over: "d1", through: "d2" } }, { target: "#next" })
    ];
    const replayed = await test(steps, executor);
    expect(executor.calls.map((call) => call.callId)).toEqual(["dryrun.1.reset", "dryrun.1.1", "dryrun.1.2.pass.1", "dryrun.1.2.pass.2"]);
    // A next page done once per row is not the page loop the Flow needs: it still does not pass.
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 2)).toMatchObject({ status: "failed", resultCode: ENDED });
    expect(replayed.verdict.ok).toBe(false);
  });

  it("does not run as a loop a do-while the run stops short of: its read is done again once, never to the bound", async () => {
    const executor = host({ rows: ROWS });
    const steps = [
      step(1, "node.press", {}, { target: "#open" }),
      step(2, "node.list", { routing: { kind: "repeat", through: "d3", while: "d3" } }, { where: "all" }),
      step(3, "node.press", {}, { target: "#next" })
    ];
    // What a rerun of step 3 does again before it on its own page: step 2 alone.
    const done = await automationStudioFlowDraftReplaySteps({ executeTool: executor.executeTool, steps, run: [steps[1]!], callIdOf: (each) => `rerun.3.place.${each.position}`, reanchor: false, nodeOf });
    expect(executor.calls.map((call) => call.callId)).toEqual(["rerun.3.place.2"]);
    expect(done.outcomes).toMatchObject([{ step: 2, status: "replayed" }]);
  });
});

// t252 merged with lane B (t193 1002-M, C6 and C10): which reason excuses a
// step, on its outcome and on its call. A pass of a repeat the test ran per row
// is excused only by a withheld effect, never as "repeat"; a straight optional
// step that failed is still excused "optional", as lane B made it.
describe("why the test passes over a step, merged with the per-row repeat", () => {
  /** The host above, also keeping the `excusable` each call reached executeTool with. */
  const recording = (options: Parameters<typeof host>[0]) => {
    const inner = host(options);
    const excusable = new Map<string, unknown>();
    return {
      calls: inner.calls,
      excusable,
      executeTool: async (input: Call & { excusable?: string }) => {
        excusable.set(input.callId, input.excusable);
        return inner.executeTool(input);
      }
    };
  };

  it("excuses a span member that fails after a checked lasting act as withheld, on its outcome and on each pass's call", async () => {
    const steps = [
      step(1, "node.press", {}, { target: "#save" }, ["modify_existing"]),
      step(2, "node.list", {}, { where: "mutual > 2" }),
      step(3, "node.press", { routing: { kind: "repeat", over: "d2", through: "d3" } }, { target: "#confirm" })
    ];
    const executor = recording({ rows: ROWS, answers: { "dryrun.1.3.pass.1": "core.replay.failed" } });
    const replayed = await test(steps, executor);
    expect(replayed.verdict.outcomes.find((outcome) => outcome.step === 1)).toMatchObject({ mode: "verify", status: "replayed", resultCode: "core.replay.verified" });
    const member = replayed.verdict.outcomes.find((outcome) => outcome.step === 3)!;
    expect(member).toMatchObject({ status: "failed", withheldBy: 1, excused: "withheld", passes: [{ pass: 1, status: "failed" }, { pass: 2, status: "replayed" }] });
    expect(executor.excusable.get("dryrun.1.3.pass.1")).toBe("withheld");
    expect(executor.excusable.get("dryrun.1.3.pass.2")).toBe("withheld");
  });

  it("gives a span member that fails with no withheld act no excuse, and its calls no excusable: never \"repeat\"", async () => {
    const executor = recording({ rows: ROWS, answers: { "dryrun.1.2.pass.2": "core.replay.failed" } });
    const replayed = await test(loopDraft(), executor);
    const member = replayed.verdict.outcomes.find((outcome) => outcome.step === 2)!;
    expect(member).toMatchObject({ status: "failed", passes: [{ pass: 1, status: "replayed" }, { pass: 2, status: "failed" }] });
    expect(member).not.toHaveProperty("excused");
    expect(member).not.toHaveProperty("withheldBy");
    const passCalls = [...executor.excusable.keys()].filter((callId) => callId.includes(".pass."));
    expect(passCalls).toEqual(["dryrun.1.2.pass.1", "dryrun.1.3.pass.1", "dryrun.1.2.pass.2", "dryrun.1.3.pass.2"]);
    for (const callId of passCalls) expect(executor.excusable.get(callId)).toBeUndefined();
    expect([...executor.excusable.values()]).not.toContain("repeat");
    expect(replayed.verdict.ok).toBe(false);
  });

  it("still excuses a straight optional step that fails as optional, on its outcome and its call (lane B)", async () => {
    const steps = [step(1, "node.press", { routing: { kind: "optional" } }, { target: "#banner" }), step(2, "node.press")];
    const executor = recording({ answers: { "dryrun.1.1": "core.replay.failed" } });
    const replayed = await test(steps, executor);
    expect(replayed.verdict.outcomes[0]).toMatchObject({ step: 1, status: "failed", excused: "optional" });
    expect(replayed.verdict.outcomes[0]!.passes).toBeUndefined();
    expect(executor.excusable.get("dryrun.1.1")).toBe("optional");
    expect(executor.excusable.get("dryrun.1.2")).toBeUndefined();
    expect(replayed.verdict.ok).toBe(true);
  });
});
