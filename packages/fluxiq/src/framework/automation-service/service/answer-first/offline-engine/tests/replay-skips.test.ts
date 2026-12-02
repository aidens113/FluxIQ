// @fluxiq-test-group real-sql
// Through the real service: an attempt that explored is checked after its draft, and a saved Flow
// that ran to its end with nothing to repair skips the engine and is exactly what it was. The
// lending library's domain gives the engine no half of its own, so the explored attempt's note
// says so plainly and its row says `not_run`; nothing fails for it. A lending library is none of
// the Lab's realistic scenarios.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID } from "../../../../../../runtime/llm/index.ts";
import { honestFirstAttempt, LISTED, LOAN_TASK, PERMITTED } from "../../tests/honest-attempts.ts";
import { siteLane } from "../../tests/library-site.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const offlineRows = (said: readonly string[]) => said.filter((line) => line.includes("\"kind\":\"offline\""));

describe("the offline engine in an attempt", () => {
  it("notes plainly why an explored attempt was not checked, and skips a replay that ran to its end", async () => {
    const { lane } = await siteLane(cleanups);
    const first = await lane.attempt(honestFirstAttempt());
    expect(first.answer.attempt).toMatchObject({ status: "achieved", path: "explore", simulation: { verdict: "not_run", flags: 0 } });
    expect(offlineRows(lane.said)).toEqual([expect.stringContaining("This Flow's domain gives the offline engine no way to read its recordings")]);
    // The domain was never sent the tool's calls: nothing offered it.
    expect(lane.seen.map((call) => call.toolId)).not.toContain(AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID);

    const before = lane.said.length;
    const second = await lane.attempt({ instruction: LOAN_TASK, taskProcessing: LISTED, ...PERMITTED, runAgain: true });
    expect(second.answer.attempt).toMatchObject({ status: "achieved", path: "run_flow", ordinal: 2 });
    expect(second.decisions).toEqual([]);
    expect(second.answer.attempt).not.toHaveProperty("simulation");
    expect(offlineRows(lane.said.slice(before))).toEqual([]);
  });
});
