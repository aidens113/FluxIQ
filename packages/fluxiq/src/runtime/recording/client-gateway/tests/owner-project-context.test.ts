// A local engine files a client's own recording in the FluxNodes project and refuses any project outside that home (fail closed).
import { describe, expect, it, vi } from "vitest";
import type { ClientGatewaySession } from "../../../../client-gateway/index.ts";
import { ownerProjectRecordingContext } from "../owner-project-context.ts";

const session = { sessionId: "session.1", clientId: "phone.1" } as ClientGatewaySession;

describe("ownerProjectRecordingContext", () => {
  it("files a start that names no project in the FluxNodes project, found or made when asked", async () => {
    const home = vi.fn(async () => "project.fluxnodes");
    const provider = ownerProjectRecordingContext(home);
    expect(await provider({ session, request: { recordingId: "recording.1", description: "d" } })).toEqual({ ok: true, projectId: "project.fluxnodes" });
    expect(await provider({ session, request: { recordingId: "recording.2", description: "d", projectId: null } })).toEqual({ ok: true, projectId: "project.fluxnodes" });
    expect(home).toHaveBeenCalledTimes(2);
  });

  it("allows a start that names the owner's recording home project", async () => {
    const home = vi.fn(async () => "project.fluxnodes");
    const result = await ownerProjectRecordingContext(home)({ session, request: { recordingId: "recording.3", description: "d", projectId: "project.fluxnodes" } });
    expect(result).toEqual({ ok: true, projectId: "project.fluxnodes" });
    expect(home).toHaveBeenCalledTimes(1);
  });

  it("refuses a start that names another project and does not disclose the home project", async () => {
    const home = vi.fn(async () => "project.fluxnodes");
    const result = await ownerProjectRecordingContext(home)({ session, request: { recordingId: "recording.4", description: "d", projectId: "project.victim" } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("recording.project_context_mismatch");
      expect(result.message).not.toContain("project.fluxnodes");
      expect(JSON.stringify(result.metadata ?? {})).not.toContain("project.fluxnodes");
    }
    expect(home).toHaveBeenCalledTimes(1);
  });

  it("refuses blank, whitespace, or non-string projectIds without trusting them", async () => {
    const home = vi.fn(async () => "project.fluxnodes");
    const provider = ownerProjectRecordingContext(home);
    const blank = await provider({ session, request: { recordingId: "recording.5", description: "d", projectId: "   " } });
    const numeric = await provider({ session, request: { recordingId: "recording.6", description: "d", projectId: 42 as unknown as string } });
    expect(blank).toMatchObject({ ok: false, code: "recording.project_context_mismatch" });
    expect(numeric).toMatchObject({ ok: false, code: "recording.project_context_mismatch" });
    expect(home).not.toHaveBeenCalled();
  });

  it("fails closed when the recording home project is missing or throws", async () => {
    const emptyHome = await ownerProjectRecordingContext(async () => "   ")({ session, request: { recordingId: "recording.7", description: "d" } });
    const failingHome = await ownerProjectRecordingContext(async () => {
      throw new Error("store offline");
    })({ session, request: { recordingId: "recording.8", description: "d" } });
    expect(emptyHome).toMatchObject({ ok: false, code: "recording.project_required" });
    expect(failingHome).toMatchObject({ ok: false, code: "recording.project_required" });
  });
});
