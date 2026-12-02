// @fluxiq-test-group real-sql
// A run that fails reaches the program as `failed`, through the real `@fluxiq/sdk` client over loopback HTTP to the real
// runner (`./sdk-lane.ts`): its recordings cannot be read, so the offline engine cannot run the Flow on them, and the
// result says so with its ending code and cause, never as a stop. No live model, no browser, no money.
import { defineFluxNode, z } from "@fluxiq/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { automationStudioFlowRecordingsOf } from "../../../framework/automation-service/service/flow-recordings/index.ts";
import { findLoans } from "../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { sdkLane } from "./sdk-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
const unverifiedNode = () => defineFluxNode({ name: "library.find-loans", runtime: "library", goal: "List my loans whose title has {title} in it.", start: "library://account", inputs: z.object({ title: z.string() }), scope: { acts: [] }, options: { judge: "off" } });

describe("a failed run, through the SDK", () => {
  it("comes back failed with the engine's code and cause, and nothing to resume", async () => {
    const lane = await sdkLane(cleanups);
    vi.spyOn(automationStudioFlowRecordingsOf(lane.service), "list").mockRejectedValue(new Error("recording store unreadable"));
    lane.arm({ taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")] });
    const run = await lane.fluxiq.run(unverifiedNode(), { title: "Atlas" });
    expect(run.status).toBe("failed");
    expect(run).toMatchObject({ endingCode: "offline_engine_failed", endingCause: "The Flow's recordings could not be read, so the offline engine cannot run the Flow on them (Error).", offline: { ran: false } });
    expect(run.resumeHandle).toBeUndefined();
  });
});
