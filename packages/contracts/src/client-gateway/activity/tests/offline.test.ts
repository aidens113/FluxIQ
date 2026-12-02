// The `offline` activity detail kind: it composes with the existing detail shape and leaves the other kinds alone.
import { describe, expect, it } from "vitest";
import type { ClientGatewayActivity, ClientGatewayActivityOffline } from "../index.ts";

type Detail = NonNullable<ClientGatewayActivity["detail"]>;

describe("offline activity detail", () => {
  it("allows the offline kind with started and ended payloads, and keeps every existing kind", () => {
    const started: ClientGatewayActivityOffline = { phase: "started", scope: "after_draft" };
    const ended: ClientGatewayActivityOffline = { phase: "ended", scope: "tool", outcome: { passed: 2, failed: 1, notCovered: 0, verdict: "One recording failed" }, note: "Checked offline." };
    const rows: Detail[] = [
      { kind: "offline", title: "Checking offline", offline: started },
      { kind: "offline", title: "Offline check done", status: "failed", offline: ended },
      { kind: "offline", title: "Bare row" },
      { kind: "thought", title: "t" },
      { kind: "tool", title: "t" },
      { kind: "step", title: "t" },
      { kind: "check", title: "t" },
      { kind: "ask", title: "t" },
      { kind: "note", title: "t" }
    ];
    expect(rows.map((row) => row.kind)).toEqual(["offline", "offline", "offline", "thought", "tool", "step", "check", "ask", "note"]);
    // @ts-expect-error an unknown kind is still refused by the type
    const bad: Detail = { kind: "gossip", title: "t" };
    expect(bad.kind).toBe("gossip");
  });
});
