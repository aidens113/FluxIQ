// A local engine files a client's own recording in the FluxNodes project unless the start names a project.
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

  it("keeps the project a start names", async () => {
    const home = vi.fn(async () => "project.fluxnodes");
    expect(await ownerProjectRecordingContext(home)({ session, request: { recordingId: "recording.3", description: "d", projectId: "project.named" } })).toEqual({ ok: true, projectId: "project.named" });
    expect(home).not.toHaveBeenCalled();
  });
});
