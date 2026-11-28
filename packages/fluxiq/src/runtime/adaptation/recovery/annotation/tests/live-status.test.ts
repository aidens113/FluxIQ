import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityHub, runWithAutomationStudioActivity } from "../../../../automation-activity/index.ts";
import { annotateRepair } from "./annotate-harness.ts";

// A repair's two model calls are announced as they start and ended as they end (t1099).
let seen: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  seen = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(() => unsubscribe());

describe("a repair's live status", () => {
  it("says it is working out what went wrong, then how to fix it, each ended, with no chat row of its own", async () => {
    await runWithAutomationStudioActivity({ kind: "run", id: "r1", projectId: "p1" }, () => annotateRepair({ handles: { id: "candidate.7" } }));
    const waits = seen.filter((event) => event.detail === undefined);
    expect(waits.map((event) => event.status?.role ?? null)).toEqual(["diagnosis", null, "repair", null]);
    // The rows after each call stay.
    expect(seen.some((event) => event.detail?.title === "Working out what went wrong")).toBe(true);
    expect(seen.some((event) => event.detail?.title === "Deciding how to repair the step")).toBe(true);
  });
});
