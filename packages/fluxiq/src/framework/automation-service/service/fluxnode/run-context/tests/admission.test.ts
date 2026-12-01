// What only Core can check of a run's `context` before admitting it (t1114 I-2).
import { describe, expect, it } from "vitest";
import type { AutomationStudioService } from "../../../../service.ts";
import { fluxNodeContextProblem } from "../index.ts";

const projects = new Set(["project.home"]);
const recordings: Record<string, unknown> = {
  "rec.ok": { metadata: { projectId: "project.home" }, endedAt: 1, description: "Renewing a card.", timeline: [], environment: { domainId: "library" } },
  "rec.open": { metadata: { projectId: "project.home" }, description: "Still recording.", timeline: [], environment: { domainId: "library" } }
};
const service = {
  projects: { requireProject: async (projectId: string) => { if (!projects.has(projectId)) throw new Error("missing"); } },
  getRecordingSession: async (recordingId: string) => {
    const found = recordings[recordingId];
    if (!found) throw new Error("missing");
    return found;
  }
} as unknown as AutomationStudioService;

describe("fluxNodeContextProblem", () => {
  it("no context, or a context naming an existing home and good recordings, has no problem", async () => {
    expect(await fluxNodeContextProblem(service, undefined)).toBeUndefined();
    expect(await fluxNodeContextProblem(service, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.ok"] }, humanness: 30 })).toBeUndefined();
  });

  it("a home that does not exist is refused", async () => {
    expect(await fluxNodeContextProblem(service, { home: { projectId: "project.gone" } })).toBe("No project has the id given as context.home.");
  });

  it("recordings need a home, and must be ones the build would take", async () => {
    expect(await fluxNodeContextProblem(service, { evidence: { recordingIds: ["rec.ok"] } })).toMatch(/name it as context.home/u);
    expect(await fluxNodeContextProblem(service, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.open"] } })).toMatch(/finished, and described/u);
    expect(await fluxNodeContextProblem(service, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.none"] } })).toMatch(/finished, and described/u);
  });

  it("a humanness that is not a whole number, and processing Core cannot read, are refused", async () => {
    expect(await fluxNodeContextProblem(service, { humanness: 12.5 })).toMatch(/whole number/u);
    expect(await fluxNodeContextProblem(service, { processing: "keep the good ones" })).toMatch(/processing/u);
  });
});
