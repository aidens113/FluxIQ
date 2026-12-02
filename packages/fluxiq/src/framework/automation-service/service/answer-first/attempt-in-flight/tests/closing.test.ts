// A closing service's attempts (t1125, `../close.ts`): close stops what is running and waits for it, refuses what
// comes after, and lets go of a call to the target that never answers, so it cannot hang on a client that went away.

import { describe, expect, it } from "vitest";
import { AutomationStudioBuildCancellation } from "../../../flow-bootstrap-commands/index.ts";
import { AutomationStudioTaskAttemptClosed, automationStudioTaskAttemptClosingCancellation, automationStudioTaskAttemptsHeldOf, automationStudioTaskAttemptsInFlight, automationStudioTaskAttemptUntilClosing, closeAutomationStudioTaskAttempts, trackAutomationStudioTaskAttempt } from "../index.ts";

describe("closing a service's attempts", () => {
  it("finishes at once with nothing running, and is closed after", async () => {
    const owner = {};
    await closeAutomationStudioTaskAttempts(owner);
    expect(automationStudioTaskAttemptsHeldOf(owner).closed).toBe(true);
  });

  it("tells what is running, waits for it to stop, and only then is closed", async () => {
    const owner = {};
    let stopped!: () => void;
    const work = trackAutomationStudioTaskAttempt(owner, (closing) => new Promise<string>((resolve) => {
      stopped = () => resolve("stopped");
      closing.addEventListener("abort", () => setTimeout(stopped, 20), { once: true });
    }));
    expect(automationStudioTaskAttemptsInFlight(owner)).toBe(1);
    const closing = closeAutomationStudioTaskAttempts(owner);
    expect(automationStudioTaskAttemptsHeldOf(owner).closed).toBe(false);
    await closing;
    await expect(work).resolves.toBe("stopped");
    expect(automationStudioTaskAttemptsHeldOf(owner).closed).toBe(true);
    expect(automationStudioTaskAttemptsInFlight(owner)).toBe(0);
  });

  it("starts nothing once closing has begun", async () => {
    const owner = {};
    await closeAutomationStudioTaskAttempts(owner);
    let ran = false;
    await expect(trackAutomationStudioTaskAttempt(owner, async () => { ran = true; })).rejects.toBeInstanceOf(AutomationStudioTaskAttemptClosed);
    expect(ran).toBe(false);
  });

  it("lets go of a call the target never answers, and sends nothing after", async () => {
    const owner = {};
    const { closing } = automationStudioTaskAttemptsHeldOf(owner);
    const sent: string[] = [];
    const call = automationStudioTaskAttemptUntilClosing(closing.signal, async (name: string) => {
      sent.push(name);
      return await new Promise<string>(() => undefined);
    });
    const waiting = call("press");
    await Promise.resolve();
    await closeAutomationStudioTaskAttempts(owner);
    await expect(waiting).rejects.toBeInstanceOf(AutomationStudioTaskAttemptClosed);
    await expect(call("again")).rejects.toBeInstanceOf(AutomationStudioTaskAttemptClosed);
    expect(sent).toEqual(["press"]);
  });

  it("answers as the call does while the service stays open", async () => {
    const call = automationStudioTaskAttemptUntilClosing(new AbortController().signal, async (name: string) => `${name} done`);
    await expect(call("press")).resolves.toBe("press done");
  });

  it("is heard through the attempt's cancellation: its signal, its checkpoint, and its calls, refused unsent", async () => {
    const owner = {};
    const { closing } = automationStudioTaskAttemptsHeldOf(owner);
    const build = new AutomationStudioBuildCancellation();
    await build.run("project", "flow", async () => {
      const cancellation = automationStudioTaskAttemptClosingCancellation(build, closing.signal);
      const sent: string[] = [];
      const tool = cancellation.tool(async (call) => {
        sent.push(call.callId);
        expect(call.signal?.aborted).toBe(false);
        return { kind: "llm_evidence_tool_execution", evidence: {}, effectApplied: false };
      });
      expect(cancellation.signal()).toBe(cancellation.signal());
      await tool({ callId: "before", toolId: "look", value: {} });
      expect(cancellation.signal()?.aborted).toBe(false);
      closing.abort(new AutomationStudioTaskAttemptClosed());
      expect(cancellation.signal()?.aborted).toBe(true);
      expect(() => cancellation.checkpoint()).toThrow(AutomationStudioTaskAttemptClosed);
      await expect(tool({ callId: "after", toolId: "look", value: {} })).rejects.toBeInstanceOf(AutomationStudioTaskAttemptClosed);
      expect(sent).toEqual(["before"]);
    });
  });
});
