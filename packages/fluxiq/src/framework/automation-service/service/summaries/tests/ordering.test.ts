import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowRunSummary } from "../../../../../flows/authoring/model/index.ts";
import { compareFlowRunSummaries, firstRunOfEachFlow } from "../ordering.ts";

function run(flowId: string, runId: string, updatedAt: number): AutomationStudioFlowRunSummary {
  return { schemaVersion: "0.1", runId, flowId, projectId: "project.one", status: "succeeded", updatedAt } as AutomationStudioFlowRunSummary;
}

describe("firstRunOfEachFlow", () => {
  it("B-12: keeps the first run of each Flow in the order given, so newest first gives each Flow's newest", () => {
    const runs = [run("flow.a", "run.1", 10), run("flow.b", "run.2", 40), run("flow.a", "run.3", 30), run("flow.b", "run.4", 20), run("flow.c", "run.5", 5)];
    const newestFirst = [...runs].sort((left, right) => compareFlowRunSummaries(left, right, "updated", "desc"));
    expect(firstRunOfEachFlow(newestFirst).map((item) => item.runId)).toEqual(["run.2", "run.3", "run.5"]);
    const oldestFirst = [...runs].sort((left, right) => compareFlowRunSummaries(left, right, "updated", "asc"));
    expect(firstRunOfEachFlow(oldestFirst).map((item) => item.runId)).toEqual(["run.5", "run.1", "run.4"]);
  });

  it("answers nothing for no runs", () => {
    expect(firstRunOfEachFlow([])).toEqual([]);
  });
});
