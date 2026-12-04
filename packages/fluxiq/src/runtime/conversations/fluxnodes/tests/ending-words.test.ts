// The one line the thread is told when a chat's run has ended: a failure says it failed and why, and a
// setup step is said in Core's own words.

import type { FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { automationStudioConversationRunEndingWords } from "../ending-words.ts";

const base = { runId: "fnr-1", name: "chat.x", flowId: "flow.1", flowPath: "nodes/chat/x", cost: { calls: 0, tokens: 0, usd: 0 }, timings: { startedAt: 1, endedAt: 2, durationMs: 1 }, path: "explored" } as const;
const result = (fields: Partial<FluxNodeRunResult>): FluxNodeRunResult => ({ ...base, status: "achieved", verdict: { label: "unverified" }, ...fields }) as FluxNodeRunResult;

describe("how a chat's run ended, in one line", () => {
  it("says a judged result was checked, and a replay accepted on its record needed no check", () => {
    expect(automationStudioConversationRunEndingWords(result({ verdict: { label: "confirmed", by: "judge" } }))).toBe("I got what you asked for, and it was checked once against what you asked.");
    expect(automationStudioConversationRunEndingWords(result({ path: "replayed" }))).toBe("I ran the saved Flow, and it went exactly as the run you accepted, so no check was needed.");
  });

  it("says a budget-out, a person's Stop and a program's stop plainly", () => {
    expect(automationStudioConversationRunEndingWords(result({ status: "budget_out" }))).toMatch(/budget for this ran out/u);
    expect(automationStudioConversationRunEndingWords(result({ status: "stopped", resumeHandle: "handle-0123456789abcdef" }))).toBe("Stopped, as you asked. What I found so far is kept.");
    expect(automationStudioConversationRunEndingWords(result({ status: "stopped" }))).toMatch(/stopped before it finished/u);
  });

  it("says a failed run failed and why, in plain words with no dash", () => {
    const said = automationStudioConversationRunEndingWords(result({ status: "failed", endingCode: "offline_engine_failed", endingCause: "The Flow's recordings could not be read, so the offline engine cannot run the Flow on them (Error)." }));
    expect(said).toBe("This failed, so I could not finish it. The Flow's recordings could not be read, so the offline engine cannot run the Flow on them (Error). What I found so far is kept.");
    expect(said).not.toMatch(/[–—]/u);
    expect(said).not.toMatch(/stopped/u);
  });

  it("says which client to connect, in the environment's own words, and that what was found is kept", () => {
    const said = automationStudioConversationRunEndingWords(result({ status: "waiting_for_person", waitingReason: "client", waitingFor: "Connect a Kiosk client, then carry this on." }));
    expect(said).toBe("Connect a Kiosk client, then carry this on. What I found so far is kept.");
  });

  it("says a setup step in Core's words, and what a person must do otherwise", () => {
    expect(automationStudioConversationRunEndingWords(result({ status: "waiting_for_person", waitingReason: "setup", waitingFor: "Add a model key in settings." }))).toBe("Add a model key in settings.");
    expect(automationStudioConversationRunEndingWords(result({ status: "waiting_for_person", waitingReason: "person", waitingFor: "Sign in to the site." }))).toBe("This needs you before it can go on: Sign in to the site. What I found so far is kept.");
  });
});
