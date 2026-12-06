// Cross-page multi-column 1-row fan-out through resultFeed, processing, completion, draft composition, and batch replay.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioRecordBatch } from "../../../../../../engine/automation/contracts.ts";
import { automationStudioFlowDraftCompose, type AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID } from "../../../../../../runtime/llm/index.ts";
import { automationStudioAnswerFirstCompletionCheck } from "../../completion/index.ts";
import { automationStudioAnswerFirstResultProcessingCall, automationStudioAnswerFirstStepsWithResultProcessing } from "../../result-processing/index.ts";
import { automationStudioAnswerFirstResultFeed } from "../index.ts";
import { automationStudioAnswerFirstRowSink } from "../../rows/index.ts";

const REQUEST = "Find the top three packages and return a table with columns name, version, license and repository URL.";
const RECORD_LIST = "record:license,name,repositoryUrl,version";

function mutateCall(feed: ReturnType<typeof automationStudioAnswerFirstResultFeed>, callId: string) {
  feed.called(
    { callId, toolId: "core.run_node", value: { node: "example.open", parameters: { target: { handle: callId } } } },
    { kind: "llm_evidence_tool_execution", effectApplied: true, draft: { actionId: "example.open", effect: "mutate", proposes: true, ranWith: { node: "example.open" } }, evidence: { ok: true } },
    undefined
  );
}

describe("cross-page 1-row multi-column fan-out in result-feed and Flow replay", () => {
  it("switches from incomplete listing to distinct record reads, declares columns, passes completion, saves Flow, and replays deterministically", async () => {
    const batches: AutomationStudioRecordBatch[] = [];
    const sink = automationStudioAnswerFirstRowSink({
      runId: "run.fanout",
      readRowsKey: "read.extracted",
      onRecordBatch: async (batch) => {
        batches.push(batch);
        return {
          runId: "run.fanout",
          datasetId: batch.datasetId,
          nodeIds: [batch.nodeId],
          schemaDigest: "sha256:fanout",
          recordCount: batch.rows.length,
          invalidCount: batch.invalidCount,
          truncated: batch.truncated,
          updatedAt: batches.length
        };
      }
    });
    const feed = automationStudioAnswerFirstResultFeed({ instructionText: REQUEST, readRowsKey: "read.extracted" });

    const runRead = async (options: {
      callId: string;
      position: number;
      listKey: string;
      place: string;
      location: string;
      rows: JsonObject[];
      fields?: JsonObject;
    }) => {
      const value: JsonObject = {
        node: "example.read",
        parameters: { read: { fields: options.fields ?? {}, where: [] } }
      };
      const call = { callId: options.callId, toolId: "core.run_node", value };
      const answer = {
        kind: "llm_evidence_tool_execution" as const,
        effectApplied: false,
        evidence: {
          view: { location: options.location },
          read: {
            extracted: options.rows,
            listKey: options.listKey,
            place: options.place,
            location: options.location
          }
        }
      };
      const stored = await sink.fromCall(call, answer);
      feed.expect({ kind: "add", position: options.position, intermediate: false });
      feed.called(call, answer, stored);
    };

    // Step 1: incomplete summary listing on results view (missing license and repositoryUrl).
    await runRead({
      callId: "r1",
      position: 1,
      listKey: "list:summary",
      place: "page=1",
      location: "app://catalogue/search?q=top",
      fields: { title: ".title", downloads: ".downloads" },
      rows: [
        { title: "alpha", downloads: 1000 },
        { title: "beta", downloads: 900 },
        { title: "gamma", downloads: 800 }
      ]
    });

    // Drill-down steps visiting 3 distinct item locations and extracting 1-row 4-column record datasets.
    mutateCall(feed, "m2");
    await runRead({
      callId: "r3",
      position: 3,
      listKey: RECORD_LIST,
      place: "/items/alpha",
      location: "app://catalogue/items/alpha",
      rows: [{ license: "MIT", name: "alpha", repositoryUrl: "repo://alpha", version: "1.0.0" }]
    });

    mutateCall(feed, "m4");
    await runRead({
      callId: "r5",
      position: 5,
      listKey: RECORD_LIST,
      place: "/items/beta",
      location: "app://catalogue/items/beta",
      rows: [{ license: "Apache-2.0", name: "beta", repositoryUrl: "repo://beta", version: "2.0.0" }]
    });

    mutateCall(feed, "m6");
    await runRead({
      callId: "r7",
      position: 7,
      listKey: RECORD_LIST,
      place: "/items/gamma",
      location: "app://catalogue/items/gamma",
      rows: [{ license: "ISC", name: "gamma", repositoryUrl: "repo://gamma", version: "0.9.0" }]
    });

    // Re-visit /items/beta: replaces only beta's stale row without duplicating or wiping alpha/gamma.
    mutateCall(feed, "m8");
    await runRead({
      callId: "r9",
      position: 9,
      listKey: RECORD_LIST,
      place: "/items/beta",
      location: "app://catalogue/items/beta",
      rows: [{ license: "Apache-2.0", name: "beta", repositoryUrl: "repo://beta", version: "2.0.1" }]
    });

    const summary = feed.rows();
    expect(summary.totalRows).toBe(3);
    expect(summary.columns.map((col) => col.id)).toEqual(["name", "version", "license", "repository URL"]);
    expect(summary.rows).toEqual([
      { name: "alpha", version: "1.0.0", license: "MIT", "repository URL": "repo://alpha" },
      { name: "beta", version: "2.0.1", license: "Apache-2.0", "repository URL": "repo://beta" },
      { name: "gamma", version: "0.9.0", license: "ISC", "repository URL": "repo://gamma" }
    ]);

    // Model declares requested table columns through set_result_processing and passes answer_first completion cleanly.
    const runState = { result: feed, trail: [], resultProcessing: undefined as Record<string, never> | undefined };
    const processingAnswer = automationStudioAnswerFirstResultProcessingCall(runState, {
      callId: "proc-1",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: { columns: ["name", "version", "license", "repositoryUrl"] } }
    });
    expect(processingAnswer.failure).toBeUndefined();
    expect(runState.resultProcessing).toBeDefined();
    expect(feed.rows().columns.map((col) => col.id)).toEqual(["name", "version", "license", "repositoryUrl"]);
    expect(feed.collected()?.rows).toHaveLength(3);

    const judged: number[] = [];
    const check = automationStudioAnswerFirstCompletionCheck({
      instructions: REQUEST,
      rows: async () => feed.rows(),
      acts: () => [],
      endView: async () => undefined,
      witnesses: () => ({}),
      judge: async () => {
        judged.push(1);
        return { verdict: "yes", reason: "All three rows and requested columns match.", checkedWhat: "table" };
      },
      purse: { keepBackForJudging: () => undefined },
      say: () => undefined
    });
    const completed = await check.check({ summary: "Collected all 3 packages." });
    expect(completed.ok).toBe(true);
    expect(judged).toHaveLength(1);

    // Saved Flow preserves all fan-out reads (distinct stateBefore views never drop sibling reads as secondCopy).
    const draftSteps: AutomationStudioFlowDraftStep[] = [
      { id: "r1", callId: "r1", position: 1, iteration: 1, disposition: "kept", proposes: true, effect: "observe", effectApplied: true, actionId: "example.read", toolId: "core.run_node", reads: "list:summary", stateBefore: "v0", input: { node: "example.read", parameters: { read: { fields: { title: ".title", downloads: ".downloads" }, where: [] } } } },
      { id: "m2", callId: "m2", position: 2, iteration: 2, disposition: "kept", proposes: true, effect: "mutate", effectApplied: true, actionId: "example.open", toolId: "core.run_node", stateBefore: "v0", stateAfter: "v1", input: { node: "example.open", parameters: { target: { handle: "a" } } } },
      { id: "r3", callId: "r3", position: 3, iteration: 3, disposition: "kept", proposes: true, effect: "observe", effectApplied: true, actionId: "example.read", toolId: "core.run_node", reads: RECORD_LIST, result: true, stateBefore: "v1", input: { node: "example.read", parameters: { read: { fields: {}, where: [] } } } },
      { id: "m4", callId: "m4", position: 4, iteration: 4, disposition: "kept", proposes: true, effect: "mutate", effectApplied: true, actionId: "example.open", toolId: "core.run_node", stateBefore: "v1", stateAfter: "v2", input: { node: "example.open", parameters: { target: { handle: "b" } } } },
      { id: "r5", callId: "r5", position: 5, iteration: 5, disposition: "kept", proposes: true, effect: "observe", effectApplied: true, actionId: "example.read", toolId: "core.run_node", reads: RECORD_LIST, result: true, stateBefore: "v2", input: { node: "example.read", parameters: { read: { fields: {}, where: [] } } } },
      { id: "m6", callId: "m6", position: 6, iteration: 6, disposition: "kept", proposes: true, effect: "mutate", effectApplied: true, actionId: "example.open", toolId: "core.run_node", stateBefore: "v2", stateAfter: "v3", input: { node: "example.open", parameters: { target: { handle: "c" } } } },
      { id: "r7", callId: "r7", position: 7, iteration: 7, disposition: "kept", proposes: true, effect: "observe", effectApplied: true, actionId: "example.read", toolId: "core.run_node", reads: RECORD_LIST, result: true, stateBefore: "v3", input: { node: "example.read", parameters: { read: { fields: {}, where: [] } } } }
    ];
    const composed = automationStudioFlowDraftCompose({ steps: draftSteps });
    for (const id of ["r3", "r5", "r7"]) {
      expect(composed.filter((step) => step.disposition === "kept").some((step) => step.id === id)).toBe(true);
    }

    const withProcessing = automationStudioAnswerFirstStepsWithResultProcessing({
      result: feed,
      resultProcessing: runState.resultProcessing,
      steps: draftSteps.filter((step) => ["r3", "r5", "r7"].includes(step.id!))
    });
    for (const step of withProcessing) {
      const ro = (step.input.parameters as JsonObject).recordOutput as JsonObject;
      expect((ro.process as JsonObject).columns).toEqual(["name", "version", "license", "repositoryUrl"]);
    }

    // Replaying saved Flow batches (carrying capture.ts listKey/place/location) reproduces all 3 rows deterministically even with separate datasetIds per sibling step.
    const replayFeed = automationStudioAnswerFirstResultFeed({ instructionText: REQUEST, readRowsKey: "read.extracted" });
    replayFeed.setProcessing({ columns: ["name", "version", "license", "repositoryUrl"] });
    const replaySteps = [
      withProcessing[0]!,
      withProcessing[1]!,
      withProcessing[2]!
    ].map((step, index) => ({
      ...step,
      input: {
        ...step.input,
        parameters: {
          ...(step.input.parameters as JsonObject),
          recordOutput: { datasetId: `saved.ds.${index + 1}`, writeMode: "replace" }
        }
      }
    }));
    replayFeed.draft(replaySteps);
    // Exploration captured batches: [0]=r1, [1]=r3 (/items/alpha), [3]=r7 (/items/gamma), [4]=r9 (/items/beta)
    const distinctFinalBatches: AutomationStudioRecordBatch[] = [
      { ...batches[1]!, listKey: RECORD_LIST, place: "/items/alpha", location: "app://catalogue/items/alpha" },
      { ...batches[3]!, listKey: RECORD_LIST, place: "/items/gamma", location: "app://catalogue/items/gamma" },
      { ...batches[4]!, listKey: RECORD_LIST, place: "/items/beta", location: "app://catalogue/items/beta" }
    ];
    replayFeed.batches(distinctFinalBatches.map((batch, index) => ({ batch, step: replaySteps[index] })));

    expect(replayFeed.rows().rows).toEqual([
      { name: "alpha", version: "1.0.0", license: "MIT", repositoryUrl: "repo://alpha" },
      { name: "gamma", version: "0.9.0", license: "ISC", repositoryUrl: "repo://gamma" },
      { name: "beta", version: "2.0.1", license: "Apache-2.0", repositoryUrl: "repo://beta" }
    ]);
  });
});
