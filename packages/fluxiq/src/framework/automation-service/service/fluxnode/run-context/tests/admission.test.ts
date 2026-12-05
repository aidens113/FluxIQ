// What only Core can check of a run's `context` before admitting it (t1114 I-2, phase B2).
import { describe, expect, it } from "vitest";
import type { AutomationStudioService } from "../../../../service.ts";
import type { FluxNodeCaller } from "../../fluxnode-service.ts";
import type { FluxNodeProjectAccess } from "../../homes/index.ts";
import { fluxNodeContextRefusal } from "../index.ts";

const projects = new Set(["project.home", "project.other"]);
const recordings: Record<string, unknown> = {
  "rec.ok": { metadata: { projectId: "project.home" }, endedAt: 1, description: "Renewing a card.", timeline: [], environment: { domainId: "library" } },
  "rec.open": { metadata: { projectId: "project.home" }, description: "Still recording.", timeline: [], environment: { domainId: "library" } },
  "rec.owned": { metadata: { projectId: "project.fluxnodes" }, endedAt: 2, description: "Sending a message.", timeline: [], environment: { domainId: "library" } }
};
const service = {
  projects: { requireProject: async (projectId: string) => { if (!projects.has(projectId)) throw new Error("missing"); } },
  getRecordingSession: async (recordingId: string) => {
    const found = recordings[recordingId];
    if (!found) throw new Error("missing");
    return found;
  }
} as unknown as AutomationStudioService;

const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
const ANA: FluxNodeCaller = { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session.ana" };
/** Ana may use her own project only, as the panel's project access decision would answer. */
const access: FluxNodeProjectAccess = async (person, projectId) => person.actorUserId === "user.ana" && projectId === "project.home";
const given = { service, projectAccess: access, ownerProject: async (): Promise<string | undefined> => "project.fluxnodes" };
const problem = (message: unknown) => ({ code: "invalid_request", message });

describe("fluxNodeContextRefusal", () => {
  it("no context, or a context naming a home the caller may use and good recordings, has no problem", async () => {
    expect(await fluxNodeContextRefusal(given, OWNER, undefined)).toBeUndefined();
    expect(await fluxNodeContextRefusal(given, OWNER, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.ok"] }, humanness: 30 })).toBeUndefined();
    expect(await fluxNodeContextRefusal(given, ANA, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.ok"] } })).toBeUndefined();
  });

  it("a home that does not exist is refused; to a person, in the same words as a project that is not theirs", async () => {
    expect(await fluxNodeContextRefusal(given, OWNER, { home: { projectId: "project.gone" } })).toEqual(problem("No project has the id given as context.home."));
    const gone = await fluxNodeContextRefusal(given, ANA, { home: { projectId: "project.gone" } });
    const other = await fluxNodeContextRefusal(given, ANA, { home: { projectId: "project.other" } });
    expect(gone).toEqual(problem("No project you may use has the id given as context.home."));
    expect(other).toEqual(gone);
    // The owner keeps the existence check alone.
    expect(await fluxNodeContextRefusal(given, OWNER, { home: { projectId: "project.other" } })).toBeUndefined();
  });

  it("refuses a person's home, as Core failing, when their access could not be decided", async () => {
    const failing = { ...given, projectAccess: async () => { throw new Error("policy store unavailable"); } };
    const refused = await fluxNodeContextRefusal(failing, ANA, { home: { projectId: "project.home" } });
    expect(refused).toMatchObject({ code: "internal" });
    expect(refused?.message).not.toMatch(/policy store/u);
  });

  it("recordings must be ones the build would take: in the home, or with none in the FluxNodes project, finished and described", async () => {
    // WE-2: with no home the run lives in the FluxNodes project, where a local engine keeps a client's own recording.
    expect(await fluxNodeContextRefusal(given, OWNER, { evidence: { recordingIds: ["rec.owned"] } })).toBeUndefined();
    expect(await fluxNodeContextRefusal(given, OWNER, { evidence: { recordingIds: ["rec.ok"] } })).toEqual(problem(expect.stringMatching(/in the FluxNodes project, where a client's own recording is kept, finished, and described/u)));
    expect(await fluxNodeContextRefusal({ ...given, ownerProject: async () => undefined }, OWNER, { evidence: { recordingIds: ["rec.owned"] } })).toEqual(problem(expect.stringMatching(/FluxNodes project/u)));
    expect(await fluxNodeContextRefusal(given, OWNER, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.owned"] } })).toEqual(problem(expect.stringMatching(/in the home project, finished, and described/u)));
    // A person's recordings belong to a project they may use: with no home they are not taken.
    expect(await fluxNodeContextRefusal(given, ANA, { evidence: { recordingIds: ["rec.owned"] } })).toEqual(problem(expect.stringMatching(/name it as context.home/u)));
    expect(await fluxNodeContextRefusal(given, OWNER, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.open"] } })).toEqual(problem(expect.stringMatching(/finished, and described/u)));
    expect(await fluxNodeContextRefusal(given, OWNER, { home: { projectId: "project.home" }, evidence: { recordingIds: ["rec.none"] } })).toEqual(problem(expect.stringMatching(/finished, and described/u)));
  });

  it("a humanness that is not a whole number, and processing Core cannot read, are refused", async () => {
    expect(await fluxNodeContextRefusal(given, OWNER, { humanness: 12.5 })).toEqual(problem(expect.stringMatching(/whole number/u)));
    expect(await fluxNodeContextRefusal(given, OWNER, { processing: "keep the good ones" })).toEqual(problem(expect.stringMatching(/processing/u)));
  });
});
