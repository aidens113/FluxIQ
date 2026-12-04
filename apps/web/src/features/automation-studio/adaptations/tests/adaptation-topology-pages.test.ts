import { describe, expect, it, vi } from "vitest";
import type { ProgramCommandTransport } from "../../data/program-transport";
import { loadFlowChangeTopology } from "../adaptation-queries";

describe("loadFlowChangeTopology", () => {
  it("t1131 finding 16: reads every Subflow of a Flow with more than one page of them", async () => {
    const post = vi.fn(async (command: string, payload: Record<string, unknown>) => {
      if (command === "get-flow-router-summary") return { ok: true, payload: { router: { routerId: "r", ruleCount: 2 } } };
      const offset = Number(payload.offset);
      const limit = Number(payload.limit);
      const subflows = Array.from({ length: Math.max(0, Math.min(limit, 230 - offset)) }, (_, index) => ({ subflowId: `s${offset + index}`, name: `S${offset + index}` }));
      return { ok: true, payload: { subflows, page: { total: 230 } } };
    });
    const answer = await loadFlowChangeTopology({ post, get: vi.fn() } as unknown as ProgramCommandTransport, { projectId: "p", flowId: "f" });
    expect(answer.ok).toBe(true);
    const subflows = answer.ok ? answer.payload?.topology.subflows ?? [] : [];
    expect(subflows).toHaveLength(230);
    expect(subflows.at(-1)?.subflowId).toBe("s229");
  });
});
