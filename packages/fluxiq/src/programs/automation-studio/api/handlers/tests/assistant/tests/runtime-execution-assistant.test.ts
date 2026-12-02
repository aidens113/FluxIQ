// @fluxiq-test-group real-sql
// Covers the assistant declarations in handlers/runtime-execution.ts: the recorder and editor endpoints say
// why they hide. Starting, running and stopping a run are FluxNode runs, with no program endpoint (t1114).

import { describe, expect, it } from "vitest";

import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../../../api-contracts/automation.ts";
import { createRunExample } from "../run-example.ts";

describe("Runtime execution endpoints for the panel assistant", () => {
  it("hides the recorder and editor endpoints with a reason", async () => {
    const { registry, cleanup } = await createRunExample();
    try {
      const E = AUTOMATION_STUDIO_ENDPOINTS;
      for (const endpoint of [E.inspectStateDiff, E.listSignalRegistries, E.listRecordingDomains, E.validateRecordingDomainEvent, E.appendRecordingDomainEvent]) {
        const declared = registry.endpoints().find((entry) => entry.endpoint === endpoint)?.assistant;
        expect(declared, endpoint).toEqual({ hidden: expect.stringMatching(/\S/) });
      }
    } finally {
      await cleanup();
    }
  });
});
