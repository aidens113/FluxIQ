// t1130: the judge of a lasting act is shown the page as it stood just before the act, beside the page after it (user,
// 2026-10-27: a judged run is judged against the state recorded just before it and the change the task asks for).
//
// The before side is read just before the first lasting act (`../witnesses.ts`), and every call the attempt makes is
// written to its semantic journal (`../../trail/held.ts`, `runtime/result-verification/run-trail/checkpoint/make.ts`),
// which holds the domain's projected state and never a page. The completion check is handed the witnesses through that
// journal, so the before side it got was the journal's semantic copy, and the page read just before the act never
// reached a judge asked on its own request (`runtime/result-verification/judge-evidence/page-views.ts`). The web
// FluxNode lane showed it (t1125): the judge's `pageViews` held `endView` and trail pages, and no `witnesses.before`.
//
// This drives the same parts in the order an attempt does (`../../attempt/run-attempt.ts`, `call-chain.ts`): read the
// before side, run the act and journal it, read the end, hand the witnesses through the journal, ask the judge. No
// model is called: the provider is scripted and records what it was sent.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import { runAutomationStudioLlmHarness, type AutomationStudioJudgeEvidenceProjector, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../../../../runtime/llm/index.ts";
import type { AutomationStudioResultTrailStep } from "../../../../../../runtime/result-verification/contracts/index.ts";
import { automationStudioFlowLessJudge, type AutomationStudioFlowLessSummary } from "../../../../../../runtime/result-verification/flow-less/index.ts";
import { automationStudioAnswerFirstTrailsOf } from "../../trail/index.ts";
import { AutomationStudioAnswerFirstHeldEvidence } from "../../held-evidence/index.ts";
import { automationStudioAnswerFirstLiveAttemptsOf } from "../../interrupted/index.ts";
import { automationStudioAnswerFirstBeforeReadingsOf, automationStudioAnswerFirstWitnesses } from "../index.ts";

const ADDRESS = "https://recipes.example/list";
const page = (lines: string[]): JsonObject => ({ key: ADDRESS, lines: [{ key: "PAGE", text: 'PAGE "Recipes"' }, ...lines.map((text, at) => ({ key: `r${at + 1}`, text }))] });
/** The page before the act: nothing kept yet. */
const BEFORE: JsonObject = { pageView: page(['r1 button "Keep recipe"', 'r2 button "Keep recipe"']), judgeState: { title: "Recipes", kept: 0 } };
/** The page after it: one recipe kept. */
const KEPT_LINE = 'r3 link "Kept recipes (1)"';
const AFTER: JsonObject = { pageView: page(['r1 button "Keep recipe"', KEPT_LINE, 'r2 button "Keep recipe"']), judgeState: { title: "Recipes", kept: 1 } };

/** A domain's projection as the web domain's is: semantic state only, the page left out. */
const projector: AutomationStudioJudgeEvidenceProjector = (input) => {
  const held = (input.evidence as JsonObject).evidence as JsonObject | undefined;
  return { role: "observation", evidence: { ...(held?.judgeState === undefined ? {} : { state: held.judgeState }), captureOmitted: true } };
};
const SEMANTIC = { judgeEvidenceVersion: 1 as const, projectJudgeEvidence: projector, deniedEvidenceKeys: [] as string[] };

/** The lasting act's trail entry: the press stayed on its page and answered with it as the press left it. */
const ACT: AutomationStudioResultTrailStep = { callId: "act.1", did: "core.run_node", outcome: "succeeded", found: structuredClone(AFTER), framework: { consequences: ["create_new"], effectApplied: true } };

function summaryOf(witnesses: AutomationStudioFlowLessSummary["witnesses"], trail: AutomationStudioResultTrailStep[]): AutomationStudioFlowLessSummary {
  return {
    instructions: "Keep the first recipe listed.",
    acts: [{ id: "act.keep", what: "Keep recipe", where: "On the site", classes: ["create_new"], state: "landed" }],
    endView: { view: structuredClone(AFTER) },
    ...(witnesses === undefined ? {} : { witnesses }),
    trail: [...trail]
  } as AutomationStudioFlowLessSummary;
}

async function judgePages(summary: AutomationStudioFlowLessSummary): Promise<Record<string, string>> {
  const seen: AutomationStudioLlmTaskRequest[] = [];
  const provider = {
    metadata: { provider: "mock", model: "claude-sonnet-5-5" },
    estimateCostUsd: () => 0.001,
    runTask: async (request: AutomationStudioLlmTaskRequest) => {
      seen.push(request);
      return { response: { kind: "diagnosis", summary: "Judged.", diagnosis: { answersRequest: "unknown", observed: "Scripted." } }, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 } };
    }
  } as unknown as AutomationStudioLlmProvider;
  await automationStudioFlowLessJudge({ summary, provider, run: runAutomationStudioLlmHarness, projectId: "project-1", flowId: "flow-1", ...SEMANTIC });
  expect(seen).toHaveLength(1);
  const views = ((seen[0]!.context.resultSummary as unknown as JsonObject).pageViews ?? {}) as Record<string, { text?: string }>;
  return Object.fromEntries(Object.entries(views).filter(([name]) => name !== "note").map(([name, view]) => [name, view.text ?? ""]));
}

/** One attempt up to its completion check, as `../../attempt/` runs it: before side, the act journalled, the end read. */
async function attempt(owner: object, attemptId: string) {
  const journal = automationStudioAnswerFirstTrailsOf(owner);
  const trail = journal.of(attemptId, { carriedOn: false, askedAgain: false });
  const witnesses = automationStudioAnswerFirstWitnesses({ read: async (side) => structuredClone(side === "before" ? BEFORE : AFTER) });
  await witnesses.beforeFirstLastingAct();
  trail.push(structuredClone(ACT));
  const checkpoint = journal.checkpoint(trail, witnesses.readings(), SEMANTIC);
  await witnesses.atEnd(true);
  journal.checkpoint(trail, witnesses.readings(), SEMANTIC);
  return { journal, trail, witnesses, checkpoint };
}

describe("the judge of a lasting act, asked on its own request", () => {
  it("is shown the page as it stood just before the act, beside the page after it", async () => {
    const { journal, trail, witnesses } = await attempt({}, "attempt-1");
    const pages = await judgePages(summaryOf(journal.witnesses(trail, witnesses.readings()), trail));
    expect(Object.keys(pages)).toContain("endView");
    expect(pages.endView!.split("\n")).toContain(KEPT_LINE);
    expect(Object.keys(pages)).toContain("witnesses.before");
    expect(pages["witnesses.before"]!.split("\n")).toEqual(['PAGE "Recipes"', 'r1 button "Keep recipe"', 'r2 button "Keep recipe"']);
  });

  it("still is after the attempt carries on in this process, whose before side comes back from the journal", async () => {
    const owner = {};
    const { journal } = await attempt(owner, "attempt-2");
    // A person's Continue: the same attempt opens again and its before side is the journal's (`../../attempt/run-attempt.ts`).
    const trail = journal.of("attempt-2", { carriedOn: true, askedAgain: false });
    const restored = journal.witnesses(trail, {});
    expect(restored.before).toBeDefined();
    const witnesses = automationStudioAnswerFirstWitnesses({ read: async () => structuredClone(AFTER), earlier: { before: restored.before } });
    await witnesses.atEnd(true);
    const pages = await judgePages(summaryOf(journal.witnesses(trail, witnesses.readings()), trail));
    expect(pages["witnesses.before"]?.split("\n")).toEqual(['PAGE "Recipes"', 'r1 button "Keep recipe"', 'r2 button "Keep recipe"']);
  });

  it("t1131 finding 10: still is after the attempt waited, holding no memory, and then carried on, and so is a later attempt's judge", async () => {
    const owner = {};
    const live = automationStudioAnswerFirstLiveAttemptsOf(owner);
    live.claim("attempt-4");
    const first = await attempt(owner, "attempt-4");
    automationStudioAnswerFirstBeforeReadingsOf(owner).keep("attempt-4", first.witnesses.readings().before!);
    live.release("attempt-4");
    await AutomationStudioAnswerFirstHeldEvidence.of(owner).settled();
    expect(AutomationStudioAnswerFirstHeldEvidence.of(owner).inMemory()).toEqual({ trail: 0, before: 0 });
    live.claim("attempt-4");
    const trail = first.journal.of("attempt-4", { carriedOn: true, askedAgain: false, judgeEvidence: structuredClone(first.checkpoint!) });
    expect(trail).toEqual(first.trail);
    const restored = first.journal.witnesses(trail, {});
    const witnesses = automationStudioAnswerFirstWitnesses({ read: async () => structuredClone(AFTER), earlier: { before: restored.before }, keep: (before) => automationStudioAnswerFirstBeforeReadingsOf(owner).keep("attempt-4", before) });
    await witnesses.atEnd(true);
    const pages = await judgePages(summaryOf(first.journal.witnesses(trail, witnesses.readings()), trail));
    expect(pages["witnesses.before"]?.split("\n")).toEqual(['PAGE "Recipes"', 'r1 button "Keep recipe"', 'r2 button "Keep recipe"']);
    live.release("attempt-4");
    await AutomationStudioAnswerFirstHeldEvidence.of(owner).settled();
    const before = automationStudioAnswerFirstBeforeReadingsOf(owner).get("attempt-4");
    const later = await judgePages(summaryOf({ before, after: structuredClone(AFTER) } as AutomationStudioFlowLessSummary["witnesses"], trail));
    expect(later["witnesses.before"]?.split("\n")).toEqual(['PAGE "Recipes"', 'r1 button "Keep recipe"', 'r2 button "Keep recipe"']);
  });

  it("is shown no before page that only a saved journal could hold: a saved journal holds none", async () => {
    const { checkpoint } = await attempt({}, "attempt-3");
    expect(JSON.stringify(checkpoint)).not.toContain("Keep recipe");
    // A Core that restarted reads the journal back from storage: the semantic before state, no page.
    const journal = automationStudioAnswerFirstTrailsOf({});
    const trail = journal.of("attempt-3", { carriedOn: true, askedAgain: false, judgeEvidence: structuredClone(checkpoint!) });
    const witnesses = journal.witnesses(trail, {});
    expect(witnesses.before).toBeDefined();
    const pages = await judgePages(summaryOf({ ...witnesses, after: structuredClone(AFTER) }, trail));
    expect(Object.keys(pages)).not.toContain("witnesses.before");
  });
});
