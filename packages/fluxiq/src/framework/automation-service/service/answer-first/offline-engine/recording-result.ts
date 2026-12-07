// One recording's answer from its state trial (t1114, I-7): the recording's status and each step's.
//
// **By draft step.** The run's steps are read the way a saved Flow's run reads them
// (`../flow-run/steps-ran.ts`), so a step here has the number the model and the person know it
// by. Each gap of the run sits on the step that sent its command (`../../offline-trial/state/step-gaps.ts`),
// found by the node that step's attempt ran; a gap on a node no step wrote (a join or a loop the
// routing added) is said on the recording.
//
// **The recording's status** (`./contracts.ts`): a pass is the state trial's own pass. A gap is a
// failure: the Flow sent something the recording holds no answer for, or went off it after an act
// it never did. So is a violated assertion on a recording whose own result was confirmed. Anything
// else the trial calls inconclusive (a recording nobody confirmed, one that holds no result, a run
// whose commands never reached it) is not covered: there is nothing in it to repair against. So is
// one whose client left and came back where the recording holds nothing of what it showed, when the
// run had no gap before: the step that met that, and what came after, are not covered either.
//
// **Only Core's words.** A gap's reason is a code and its fields are paths; a step's words are the
// run's own sentence for a category (`steps-ran.ts`). Nothing recorded is quoted.

import { automationStudioTrialExecutedSteps } from "../../candidate-trial/index.ts";
import { automationStudioStateTrialCoveredGaps, type AutomationStudioOfflineStateTrialRan, type AutomationStudioOfflineStateTrialStepGap } from "../../offline-trial/index.ts";
import type { AutomationStudioFlowArtifact } from "../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioFlowBuildPlan, AutomationStudioFlowBootstrapIssueLocator } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstFlowRunStepsRan } from "../flow-run/index.ts";
import type { AutomationStudioAnswerFirstOfflineRange, AutomationStudioAnswerFirstOfflineRecordingResult, AutomationStudioAnswerFirstOfflineStep } from "./contracts.ts";
import type { AutomationStudioAnswerFirstOfflineRunSeen } from "./world.ts";

const SYMBOLIC_KEY = "bootstrapSymbolicKey";

/** What a violated assertion of the state rule says, in Core's words. */
const ASSERTION_WORDS: Readonly<Record<string, string>> = Object.freeze({
  "recording.same_rows": "the Flow ended on other rows than the ones the recording's result was read from",
  "recording.acts_covered": "the Flow left out an act the recording did",
  "recording.reached_end": "the Flow did not get to where the recording's result was read",
  "recording.run_finished": "the run stopped before the Flow's end"
});

/** Why a coverage-stopping gap puts the run beyond what the recording holds. */
const UNCOVERED_WORDS: Readonly<Record<string, string>> = Object.freeze({
  client_view_not_recorded: "the client left and came back there, and the recording does not hold what it showed then",
  act_answer_lost: "the client lost its answer to this step when it ran in this recording, so the recording does not hold whether it took effect"
});

function uncoveredWords(reason: string): string {
  return UNCOVERED_WORDS[reason] ?? `this recording stopped covering the run there (${reason})`;
}

const NOT_REACHED = "The run did not reach this step on this recording.";

type Input = {
  base: Omit<AutomationStudioAnswerFirstOfflineRecordingResult, "status" | "why">;
  outcome: AutomationStudioOfflineStateTrialRan;
  seen: AutomationStudioAnswerFirstOfflineRunSeen;
  assembly: { buildPlan: AutomationStudioFlowBuildPlan; locator: AutomationStudioFlowBootstrapIssueLocator | undefined };
  steps: readonly AutomationStudioFlowDraftStep[];
  range?: AutomationStudioAnswerFirstOfflineRange | undefined;
};

export function automationStudioAnswerFirstOfflineRecordingResult(input: Input): AutomationStudioAnswerFirstOfflineRecordingResult {
  const { outcome, seen, assembly } = input;
  const record = outcome.trial.record;
  const executed = seen.executed;
  const positionOf = nodePositions(executed?.graph, assembly, input.steps);
  const ran = automationStudioAnswerFirstFlowRunStepsRan({ buildPlan: assembly.buildPlan, locator: assembly.locator, saved: input.steps, ended: { reachedEnd: record.execution === "succeeded", code: record.code, trace: executed?.trace, graph: executed?.graph } });
  const executedSteps = automationStudioTrialExecutedSteps(executed?.trace?.attempts ?? []);
  const gapsAt = new Map<number, string[]>();
  const failureCodeAt = new Map<number, string>();
  for (const attempt of executed?.trace?.attempts ?? []) {
    if (!attempt.failure?.code) continue;
    const position = positionOf.get(attempt.nodeId);
    if (position !== undefined) failureCodeAt.set(position, attempt.failure.code);
  }
  const ranFailing = ran.kind === "ran" && !ran.reachedEnd ? ran.failing : undefined;
  const loose: string[] = [];
  const { covered, uncovered } = automationStudioStateTrialCoveredGaps(outcome.stepGaps);
  for (const gap of covered) {
    const nodeId = gap.step === null ? undefined : executedSteps[gap.step - 1]?.attempt.nodeId;
    const position = nodeId === undefined ? undefined : positionOf.get(nodeId);
    if (position === undefined) loose.push(gapWords(gap));
    else {
      gapsAt.set(position, [...(gapsAt.get(position) ?? []), gapWords(gap)]);
      if (!failureCodeAt.has(position)) failureCodeAt.set(position, gap.reason);
    }
  }
  const rowsAt = new Map<number, number>();
  for (const [nodeId, rows] of seen.rowsByNode) {
    const position = positionOf.get(nodeId);
    if (position !== undefined) rowsAt.set(position, (rowsAt.get(position) ?? 0) + rows);
  }
  const byPosition = new Map(input.steps.map((step) => [step.position, step]));
  const steps = ran.steps.filter((step) => inRange(step.position, input.range)).map((step): AutomationStudioAnswerFirstOfflineStep => {
    const gaps = gapsAt.get(step.position);
    const stepCode = failureCodeAt.get(step.position) ?? (ranFailing?.position === step.position ? ranFailing.code : undefined);
    const rowsOut = rowsAt.get(step.position);
    const saved = byPosition.get(step.position);
    const target = step.target ?? stepTarget(saved);
    const actionId = step.actionId ?? saved?.actionId;
    const label = step.label ?? (actionId ? (target ? `${actionId} (${target})` : actionId) : undefined);
    const common = { step: step.position, ...(label ? { label } : {}), ...(actionId ? { actionId } : {}), ...(target ? { target } : {}), ...(rowsOut === undefined ? {} : { rowsOut }) };
    if (gaps?.length) return { ...common, status: "failed", ...(stepCode ? { code: stepCode } : {}), why: sentence(gaps) };
    if (step.ran === "failed" && uncovered !== undefined) return { ...common, status: "not_covered", why: sentence([uncoveredWords(uncovered.reason)]) };
    if (step.ran === "failed") return { ...common, status: "failed", ...(stepCode ? { code: stepCode } : {}), why: step.happened ?? "The step failed on this recording." };
    if (step.ran === "passed" || (step.ran === "skipped" && step.skipped !== "absent_not_done")) return { ...common, status: "passed" };
    return { ...common, status: "not_covered", why: step.happened ?? NOT_REACHED };
  });
  const { evidence } = outcome;
  if (evidence.verdict === "pass") return { ...input.base, status: "passed", steps };
  const violated = evidence.assertionsChecked.filter((assertion) => assertion.outcome === "violated").map((assertion) => ASSERTION_WORDS[assertion.id] ?? assertion.id);
  if (covered.length > 0) return { ...input.base, status: "failed", why: sentence(["the Flow sent what this recording holds no answer for", ...loose]), steps };
  if (evidence.verdict === "fail") return { ...input.base, status: "failed", why: sentence(violated.length ? violated : ["the Flow did not fit this recording"]), steps };
  if (uncovered !== undefined) return { ...input.base, status: "not_covered", why: sentence([uncoveredWords(uncovered.reason)]), steps };
  return { ...input.base, status: "not_covered", why: sentence([`this recording cannot vouch for the Flow (${evidence.reasonCodes.join(", ") || "no reason given"})`]), steps };
}

/** Each graph node's draft step number, by the plan key the node carries and the step the assembly wrote it from. */
function nodePositions(graph: AutomationStudioFlowArtifact | undefined, assembly: Input["assembly"], steps: readonly AutomationStudioFlowDraftStep[]): Map<string, number> {
  const nodeOfKey = new Map((graph?.nodes ?? []).flatMap((node) => {
    const key = node.metadata?.[SYMBOLIC_KEY];
    return typeof key === "string" ? [[key, node.id] as const] : [];
  }));
  const positions = new Map<string, number>();
  for (const [subflowIndex, subflow] of assembly.buildPlan.plan.subflows.entries()) {
    for (const [nodeIndex, node] of subflow.nodes.entries()) {
      const place = assembly.locator?.nodes[`${subflowIndex}.${nodeIndex}`];
      const nodeId = nodeOfKey.get(node.key);
      if (place?.draftStep === undefined || nodeId === undefined) continue;
      const step = place.draftStepId === undefined ? undefined : steps.find((each) => each.id === place.draftStepId);
      positions.set(nodeId, step?.position ?? place.draftStep);
    }
  }
  return positions;
}

/** A gap in Core's words: its code, and which fields differed, by path. */
function gapWords(gap: AutomationStudioOfflineStateTrialStepGap): string {
  const fields = gap.fields.length ? ` at ${gap.fields.slice(0, 8).join(", ")}` : "";
  return `the recording holds no answer for what it sent (${gap.reason}${fields})${gap.wentOn ? "" : ", and the run stopped there"}`;
}

function inRange(position: number, range: AutomationStudioAnswerFirstOfflineRange | undefined): boolean {
  return (range?.from === undefined || position >= range.from) && (range?.to === undefined || position <= range.to);
}

function sentence(parts: readonly string[]): string {
  const [first, ...rest] = parts;
  const head = first === undefined ? "" : `${first.charAt(0).toUpperCase()}${first.slice(1)}`;
  return [head, ...rest].join("; ").replace(/\.?$/u, ".");
}

function stepTarget(step: AutomationStudioFlowDraftStep | undefined): string | undefined {
  if (!step) return undefined;
  const words = step.words?.target ?? step.control ?? step.words?.text;
  const params = step.input?.parameters;
  const rawParam = params && typeof params === "object" && !Array.isArray(params)
    ? (params as Record<string, unknown>).target ?? (params as Record<string, unknown>).control ?? (params as Record<string, unknown>).list
    : undefined;
  const param = typeof rawParam === "string" && rawParam.trim()
    ? rawParam.trim()
    : rawParam && typeof rawParam === "object" && !Array.isArray(rawParam) && typeof (rawParam as Record<string, unknown>).handle === "string"
      ? String((rawParam as Record<string, unknown>).handle).trim()
      : undefined;
  if (words && param && words !== param) return `${param}: ${words}`;
  return words ?? param;
}
