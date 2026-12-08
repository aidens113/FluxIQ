// Purely cosmetic `recordOutput.datasetId` renames do not bypass the repeat guard
// or loop detector when the rest of a `core.run_node` read on an unchanged view is identical.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioLlmEvidenceDatasetIdFree } from "../dataset-id-free.ts";
import { automationStudioLlmLoopAttemptRecord, automationStudioLlmLoopDetector, type AutomationStudioLlmLoopCall } from "../loop-detection/index.ts";
import { automationStudioLlmEvidenceRepeatGuard, type AutomationStudioLlmEvidenceCallOutcome } from "../outcomes.ts";

const readInput = (datasetId: string, writeMode: "replace" | "append" = "replace", list = "nwz3q"): JsonObject => ({
  node: "example.read_list",
  parameters: {
    list,
    recordOutput: { datasetId, writeMode, schema: { schemaVersion: "0.1", fields: [{ id: "name", label: "Name", valueType: "string" }] } }
  }
});

const readOutcome = (callId: string, datasetId: string, over: Partial<AutomationStudioLlmEvidenceCallOutcome> = {}): AutomationStudioLlmEvidenceCallOutcome => ({
  callId,
  toolId: "core.run_node",
  input: readInput(datasetId),
  stateBefore: "view.clean",
  stateAfter: "view.clean",
  effect: "observe",
  proposes: true,
  effectApplied: false,
  refused: false,
  resultCode: "example.read_list.done",
  ...over
});

describe("cosmetic recordOutput.datasetId normalization", () => {
  it("strips only parameters.recordOutput.datasetId on core.run_node calls", () => {
    expect(automationStudioLlmEvidenceDatasetIdFree("core.run_node", readInput("towels_v1"))).toEqual(
      automationStudioLlmEvidenceDatasetIdFree("core.run_node", readInput("towels_v2"))
    );
    expect(automationStudioLlmEvidenceDatasetIdFree("core.run_node", readInput("towels_v1", "replace"))).not.toEqual(
      automationStudioLlmEvidenceDatasetIdFree("core.run_node", readInput("towels_v1", "append"))
    );
    expect(automationStudioLlmEvidenceDatasetIdFree("core.run_node", readInput("towels_v1", "replace", "nwz3q"))).not.toEqual(
      automationStudioLlmEvidenceDatasetIdFree("core.run_node", readInput("towels_v1", "replace", "nabcd"))
    );
  });

  it("blocks renamed recordOutput.datasetId retries in the repeat guard on unchanged view and handle", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(readOutcome("step22", "paper_towels_pickup"));
    expect(guard.blocks("core.run_node", readInput("paper_towels_pickup_v2"))?.outcome).toBe("changed_nothing");
    expect(guard.blocks("core.run_node", readInput("paper_towels_pickup_final"))?.outcome).toBe("changed_nothing");
    // A genuinely different writeMode, list handle, or view digest is still permitted:
    expect(guard.blocks("core.run_node", readInput("paper_towels_pickup_v2", "append"))).toBeUndefined();
    expect(guard.blocks("core.run_node", readInput("paper_towels_pickup_v2", "replace", "nother"))).toBeUndefined();
    guard.seen("view.next");
    expect(guard.blocks("core.run_node", readInput("paper_towels_pickup_v2"))).toBeUndefined();
  });

  it("detects near repeats across renamed recordOutput.datasetId calls in the loop detector", () => {
    const watching = automationStudioLlmLoopDetector({ record: automationStudioLlmLoopAttemptRecord() });
    const call = (index: number, datasetId: string): AutomationStudioLlmLoopCall => ({
      callId: `read.${index}`,
      toolId: "core.run_node",
      input: readInput(datasetId),
      ranAs: readInput(datasetId),
      effect: "observe",
      effectApplied: false,
      refused: false,
      stateBefore: "view.clean",
      stateAfter: "view.clean"
    });
    expect(watching.ran(call(1, "pickup_v1"), true).finding).toBeUndefined();
    expect(watching.ran(call(2, "pickup_v2"), true).finding?.pattern).toBe("near_repeat");
    expect(watching.repeating("core.run_node", readInput("pickup_v3"), undefined, "view.clean")?.pattern).toBe("near_repeat");
  });
});
