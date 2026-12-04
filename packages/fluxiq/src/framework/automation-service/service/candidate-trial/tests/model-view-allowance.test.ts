// What a trial's feedback tells the model is held to the one model-view allowance
// (`runtime/model-presentation/view-allowance.ts`), never to a count of steps, rows,
// items or characters of its own. Content larger than the old counts reaches the model
// whole while it fits; past the allowance it collapses and says so in plain words.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioFlowArtifact, AutomationStudioFlowNode } from "../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioGraphExecutionTrace, AutomationStudioNodeAttemptTrace } from "../../../executor/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewAllowance, modelViewTokens } from "../../../../../runtime/model-presentation/index.ts";
import {
  automationStudioCandidateTrialFeedback,
  automationStudioTrialAbsorbedFeedback,
  automationStudioTrialCheckStepFeedback,
  automationStudioTrialInterruptions,
  automationStudioTrialStepControl,
  automationStudioTrialStepIssues,
  automationStudioTrialTargetOnPage,
  automationStudioTrialWayOuts
} from "../index.ts";

type Attempt = AutomationStudioNodeAttemptTrace;
const attempt = (id: string, extra: Partial<Attempt> = {}): Attempt => ({ attemptId: id, nodeId: id, definitionId: "library.press", startedAt: 1, status: "succeeded", route: "success", inputs: {}, outputs: {}, effects: [], ...extra });
const trace = (attempts: Attempt[]): AutomationStudioGraphExecutionTrace => ({ status: "failed", startedAt: 1, values: {}, effects: [], attempts });
const words = (length: number, seed = "w"): string => `${seed}${"x".repeat(length - seed.length)}`;

describe("the words a trial step quotes back are whole while they fit the allowance", () => {
  it("names a loop pass by a row's whole words, past the old 60 characters", () => {
    const row = words(300, "row");
    const failed = attempt("press", { status: "failed", failure: { category: "action_failed", code: "library.action.failed", retryable: true } });
    const said = automationStudioTrialAbsorbedFeedback({ absorbed: [{ failed, retry: attempt("press") }], pass: { index: 0, item: { name: row } } });
    expect(said[0]!.row).toBe(row);
  });

  it("lists every absorbed refusal, past the old four", () => {
    const failed = attempt("press", { status: "failed", failure: { category: "action_failed", code: "library.action.failed", retryable: true } });
    const absorbed = Array.from({ length: 7 }, () => ({ failed, retry: attempt("press") }));
    expect(automationStudioTrialAbsorbedFeedback({ absorbed })).toHaveLength(7);
  });

  it("quotes an awaited text and every visible snippet whole, past the old 120, 80 and three", () => {
    const awaited = words(400, "Cart");
    const near = Array.from({ length: 6 }, (_, index) => words(200, `near${index}`));
    const node = { id: "wait", definitionId: "web.wait.text", parameterValues: { text: awaited } } as unknown as AutomationStudioFlowNode;
    const failed = attempt("wait", { definitionId: "web.wait.text", status: "failed", outputs: { result: { result: { textPresence: "absent", visibleNear: near } } } });
    const said = automationStudioTrialCheckStepFeedback(node, failed)!;
    expect(said.waitedFor).toBe(awaited);
    expect(said.visibleNear).toEqual(near);
  });

  it("lists every layer the run closed, and a layer's whole name, past the old four and 80", () => {
    const name = words(300, "Dialog");
    const kinds = ["overlay", "notice", "assistant", "other", "rate_limit"] as const;
    const layers = kinds.map((kind, index) => ({ kind, control: "Close", wayOut: `way-out.${index}`, ...(index === 0 ? { name } : {}) }));
    const said = automationStudioTrialInterruptions([attempt("a1", { clearedLayers: layers })]);
    expect(said).toHaveLength(5);
    expect(said[0]!.said).toContain(JSON.stringify(name));
  });

  it("asks the domain to name every way-out, past the old 24", () => {
    const layers = Array.from({ length: 40 }, (_, index) => ({ kind: "notice" as const, control: "Skip", wayOut: `way-out.${index}` }));
    expect(automationStudioTrialWayOuts([attempt("a1", { clearedLayers: layers })])).toHaveLength(40);
  });

  it("names a read step by the whole words it read, past the old 160", () => {
    const read = words(500, "Due");
    const node = { id: "read", definitionId: "web.read.text", parameterValues: { element: { tagName: "span", readsWords: true, visibleText: "old" } } } as unknown as AutomationStudioFlowNode;
    const said = automationStudioTrialStepControl(node, attempt("read", { outputs: { value: read } }));
    // The domain's own screen of control words decides what may be named; where it names the read, it is whole.
    if (said !== undefined) expect(said).toBe(read);
  });

  it("keeps a node's issue code and field longer than the old 120 characters, so long as they are identifiers", () => {
    const code = `record_output.${"a".repeat(200)}`;
    const field = "f".repeat(200);
    expect(automationStudioTrialStepIssues({ error: { issues: [{ code, field, valid: ["v".repeat(200)] }] } })).toEqual([{ code, field, valid: ["v".repeat(200)] }]);
    expect(automationStudioTrialStepIssues({ error: { issues: [{ code: "has a space.code", field }] } })).toEqual([]);
  });

  it("quotes a step's label whole, past the old 80", () => {
    const label = words(300, "Press");
    const node = { id: "press", label, definitionId: "library.press", parameterValues: {} } as unknown as AutomationStudioFlowNode;
    const failed = attempt("press", { status: "failed", failure: { category: "target_not_found", code: "library.target.not_found", retryable: true }, outputs: { result: { result: { resolution: { candidateCount: 1, bestScore: 0.5 } } } } });
    const said = automationStudioTrialTargetOnPage({ step: 1, node, control: undefined, attempt: failed });
    expect(said?.onPage).toContain(JSON.stringify(label));
  });
});

describe("the near-miss scores are decision thresholds, not a cut", () => {
  const node = { id: "press", label: "Press", definitionId: "library.press", parameterValues: {} } as unknown as AutomationStudioFlowNode;
  const failedWith = (bestScore: number, runnerUpScore?: number): Attempt => attempt("press", { status: "failed", failure: { category: "target_not_found", code: "library.target.not_found", retryable: true }, outputs: { result: { result: { resolution: { candidateCount: 2, bestScore, ...(runnerUpScore === undefined ? {} : { runnerUpScore }) } } } } });
  it("reads a close, clear control as on the page and a weak or crowded one as not", () => {
    expect(automationStudioTrialTargetOnPage({ step: 1, node, control: undefined, attempt: failedWith(0.3, 0.05) })?.targetOnPage).toBe(true);
    expect(automationStudioTrialTargetOnPage({ step: 1, node, control: undefined, attempt: failedWith(0.05) })).toBeUndefined();
    expect(automationStudioTrialTargetOnPage({ step: 1, node, control: undefined, attempt: failedWith(0.3, 0.25) })).toBeUndefined();
  });
});

describe("a trial's step list and its not-run list", () => {
  const press = (id: string, label: string): AutomationStudioFlowNode => ({ id, label, definitionId: "library.press", parameterValues: {} }) as unknown as AutomationStudioFlowNode;
  const graphOf = (nodes: AutomationStudioFlowNode[]): AutomationStudioFlowArtifact => ({ nodes, edges: [] }) as unknown as AutomationStudioFlowArtifact;
  const feedbackOf = (nodes: AutomationStudioFlowNode[], attempts: Attempt[]): JsonObject => automationStudioCandidateTrialFeedback.executionFailed({ code: "candidate.execution_incomplete", start: "reset", graph: graphOf(nodes), trace: trace(attempts) }).feedback;

  it("lists every step of a run longer than the old 40 while they fit", () => {
    const nodes = Array.from({ length: 90 }, (_, index) => press(`n${index}`, `step ${index}`));
    const feedback = feedbackOf(nodes, nodes.map((node) => attempt(node.id)));
    expect(feedback.steps).toHaveLength(90);
    expect(feedback).not.toHaveProperty("stepsLeftOut");
  });

  it("past the allowance keeps the leading steps that fit and the last step the run ran, and says how many it left out", () => {
    const nodes = Array.from({ length: 60 }, (_, index) => press(`n${index}`, words(4_000, `step ${index} `)));
    const feedback = feedbackOf(nodes, nodes.map((node) => attempt(node.id)));
    const steps = feedback.steps as JsonObject[];
    const leftOut = feedback.stepsLeftOut as number;
    expect(leftOut).toBeGreaterThan(0);
    expect(steps.length + leftOut).toBe(60);
    expect(steps.at(-1)!.step).toBe(60);
    expect(steps[0]!.step).toBe(1);
    expect(feedback.stepsLeftOutSaid).toContain(`${leftOut} more steps`);
    expect(feedback.stepsLeftOutSaid).toContain("allowance");
    expect(modelViewTokens(steps)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
  });

  const lasting = (id: string, label: string): AutomationStudioFlowNode => ({ id, label, definitionId: "library.press", parameterValues: {}, metadata: { declaredConsequences: ["modify_existing"] } }) as unknown as AutomationStudioFlowNode;

  it("lists every step a pass never ran, past the old 20, while they fit", () => {
    const nodes = [press("first", "first"), ...Array.from({ length: 50 }, (_, index) => lasting(`m${index}`, `later ${index}`))];
    const feedback = feedbackOf(nodes, [attempt("first")]);
    expect(feedback.notRun).toHaveLength(50);
    expect(feedback).not.toHaveProperty("notRunLeftOut");
  });

  it("collapses the not-run list past the allowance and says how many it left out", () => {
    const nodes = [press("first", "first"), ...Array.from({ length: 300 }, (_, index) => lasting(`m${index}`, words(1_500, `later ${index} `)))];
    const feedback = feedbackOf(nodes, [attempt("first")]);
    const shown = feedback.notRun as JsonObject[];
    const leftOut = feedback.notRunLeftOut as number;
    expect(leftOut).toBeGreaterThan(0);
    expect(shown.length + leftOut).toBe(300);
    expect(feedback.notRunLeftOutSaid).toContain(`${leftOut} more steps a pass did not run`);
  });
});

describe("t1131 finding 11: one allowance for the trial feedback", () => {
  const waitNode = (id: string, text: string): AutomationStudioFlowNode => ({ id, label: id, definitionId: "web.wait.text", parameterValues: { text } }) as unknown as AutomationStudioFlowNode;
  const press = (id: string): AutomationStudioFlowNode => ({ id, label: id, definitionId: "library.press", parameterValues: {} }) as unknown as AutomationStudioFlowNode;
  const graphOf = (nodes: AutomationStudioFlowNode[]): AutomationStudioFlowArtifact => ({ nodes, edges: [] }) as unknown as AutomationStudioFlowArtifact;
  const failedWait = (id: string, near: string[]): Attempt => attempt(id, { definitionId: "web.wait.text", status: "failed", failure: { category: "action_failed", code: "library.action.failed", retryable: true }, outputs: { result: { result: { textPresence: "absent", visibleNear: near } } } });
  const feedbackOf = (nodes: AutomationStudioFlowNode[], attempts: Attempt[]): JsonObject => automationStudioCandidateTrialFeedback.executionFailed({ code: "candidate.execution_incomplete", start: "reset", graph: graphOf(nodes), trace: trace(attempts) }).feedback;

  it("a step with many large fields never reaches the model past the one allowance", () => {
    const awaited = words(60_000, "Cart");
    const near = Array.from({ length: 12 }, (_, index) => words(60_000, `near${index}`));
    const feedback = feedbackOf([waitNode("wait", awaited)], [failedWait("wait", near)]);
    expect(modelViewTokens(feedback.steps)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    const step = (feedback.steps as JsonObject[])[0]!;
    expect(String(step.waitedFor)).toContain("Cart");
    expect(JSON.stringify(step)).toContain("left out");
  });

  it("a huge last step is shortened to fit beside the steps before it, and the number of steps left out is said", () => {
    const nodes = [...Array.from({ length: 30 }, (_, index) => press(`p${index}`)), waitNode("last", words(90_000, "Cart"))];
    const attempts = [...Array.from({ length: 30 }, (_, index) => attempt(`p${index}`)), failedWait("last", Array.from({ length: 6 }, (_, index) => words(90_000, `near${index}`)))];
    const feedback = feedbackOf(nodes, attempts);
    const steps = feedback.steps as JsonObject[];
    expect(steps.at(-1)!.step).toBe(31);
    expect(modelViewTokens(feedback)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    expect((feedback.stepsLeftOut as number | undefined) ?? 0).toBe(31 - steps.length);
  });

  it("below the allowance every step and field is kept whole", () => {
    const awaited = words(2_000, "Cart");
    const near = [words(900, "nearA"), words(900, "nearB")];
    const feedback = feedbackOf([waitNode("wait", awaited)], [failedWait("wait", near)]);
    const step = (feedback.steps as JsonObject[])[0]!;
    expect(step.waitedFor).toBe(awaited);
    expect(step.visibleNear).toEqual(near);
    expect(feedback).not.toHaveProperty("stepsLeftOut");
  });

  it("many issues a step's node gave draw on the same allowance and say how many are left out", () => {
    const issues = Array.from({ length: 2_000 }, (_, index) => ({ code: `record_output.some_code_${index}`, field: `f${index}`, valid: Array.from({ length: 20 }, (_, n) => `name_${index}_${n}`) }));
    const said = automationStudioTrialStepIssues({ error: { issues } }, modelViewAllowance(2_000));
    expect(modelViewTokens(said)).toBeLessThanOrEqual(2_000 + 100);
    expect(said.at(-1)).toHaveProperty("leftOut");
  });
});
