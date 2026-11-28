import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_LLM_PROMPT_VERSIONS, type AutomationStudioLlmTaskRequest } from "../../harness/index.ts";
import { automationStudioLlmTaskSystemPrompt } from "../system-prompt.ts";

describe("one existing human summary on every model task", () => {
  for (const taskKind of Object.keys(AUTOMATION_STUDIO_LLM_PROMPT_VERSIONS)) {
    it(`guides ${taskKind} with the same human message contract`, () => {
      const request = { taskKind, context: {} } as AutomationStudioLlmTaskRequest;
      const prompt = automationStudioLlmTaskSystemPrompt(request);
      expect(prompt.match(/Write summary as one short, plain sentence/gu)).toHaveLength(1);
      expect(prompt).toContain("Describe planned work as a plan");
      expect(prompt).toContain("Do not use em dashes");
      expect(prompt).not.toContain("Write say");
    });
  }
});
