// Covers the assistant declaration in handlers/llm-generation.ts: the build screen's instruction save stays
// hidden. The build itself is a FluxNode run, with no program endpoint (t1114).

import { describe, expect, it } from "vitest";

import { GlobalProgramApiRegistry } from "../../../../../../_shared/api.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../../../api-contracts/automation.ts";
import { registerAutomationStudioApi } from "../../../index.ts";

describe("Build endpoints for the panel assistant", () => {
  it("hides the build screen's instruction save", () => {
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, {} as any);
    const endpoint = AUTOMATION_STUDIO_ENDPOINTS.saveFlowGenerationInstruction;
    expect(registry.endpoints().find((entry) => entry.endpoint === endpoint)?.assistant, endpoint).toEqual({ hidden: expect.stringMatching(/\S/) });
  });
});
