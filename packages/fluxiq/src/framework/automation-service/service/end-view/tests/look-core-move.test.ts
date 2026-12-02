// The end-of-run look is Core's own move, said once at its home (t1125): a domain that refuses a look the model asks
// for (the web's, since there is no look command) must still answer Core's, or a run's judge never reads its states.
import { expect, it } from "vitest";
import { automationStudioCoreMoveRunning } from "../../../../../runtime/llm/harness-options/index.ts";
import { automationStudioEndViewLook } from "../index.ts";

it("takes the look as Core's move, and the caller's own work stays the model's", async () => {
  const look = automationStudioEndViewLook({
    tools: [{ toolId: "site.look", initialObservation: { input: {} } }],
    viewKeys: ["page"]
  });
  const moved: boolean[] = [];
  const view = await look!({
    callId: "look.one",
    executeTool: async () => {
      await Promise.resolve();
      moved.push(automationStudioCoreMoveRunning());
      return { page: "Cart (3)" };
    }
  });
  expect(view).toEqual({ view: { page: "Cart (3)" } });
  expect(moved).toEqual([true]);
  expect(automationStudioCoreMoveRunning()).toBe(false);
});
