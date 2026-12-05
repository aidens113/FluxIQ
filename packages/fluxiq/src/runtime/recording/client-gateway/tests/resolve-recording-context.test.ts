import { describe, expect, it, vi } from "vitest";
import type { ClientGatewaySession } from "../../../../client-gateway/index.ts";
import { parseRequestedProjectId } from "../requested-project-id.ts";
import { resolveClientRecordingContext } from "../resolve-recording-context.ts";

const session = { sessionId: "session.1", clientId: "phone.1" } as ClientGatewaySession;

describe("parseRequestedProjectId", () => {
  it("treats undefined and null as omitted and rejects blank or non-string values", () => {
    expect(parseRequestedProjectId(undefined)).toEqual({ ok: true });
    expect(parseRequestedProjectId(null)).toEqual({ ok: true });
    expect(parseRequestedProjectId("proj.1")).toEqual({ ok: true, projectId: "proj.1" });
    expect(parseRequestedProjectId("")).toMatchObject({ ok: false, code: "recording.project_context_mismatch" });
    expect(parseRequestedProjectId("  ")).toMatchObject({ ok: false, code: "recording.project_context_mismatch" });
    expect(parseRequestedProjectId(123)).toMatchObject({ ok: false, code: "recording.project_context_mismatch" });
  });
});

describe("resolveClientRecordingContext", () => {
  it("refuses both omitted and named projectId when no context provider is wired (fail closed)", async () => {
    const omitted = await resolveClientRecordingContext({
      provider: undefined,
      session,
      request: { recordingId: "rec.1", description: "d" }
    });
    const named = await resolveClientRecordingContext({
      provider: undefined,
      session,
      request: { recordingId: "rec.2", description: "d", projectId: "project.arbitrary" }
    });
    expect(omitted).toMatchObject({ ok: false, code: "recording.project_required" });
    expect(named).toMatchObject({ ok: false, code: "recording.project_required" });
  });

  it("calls the provider even when projectId is supplied and honors denials", async () => {
    const provider = vi.fn(async ({ request }: { request: { projectId?: string | null } }) => ({
      ok: false as const,
      code: "recording.project_context_mismatch",
      message: `Access denied for ${request.projectId}`
    }));
    const resolved = await resolveClientRecordingContext({
      provider,
      session,
      request: { recordingId: "rec.3", description: "d", projectId: "project.other-user" }
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(resolved).toMatchObject({ ok: false, code: "recording.project_context_mismatch" });
  });

  it("refuses when a provider authorizes a different project than the client explicitly requested", async () => {
    const provider = vi.fn(async () => ({ ok: true as const, projectId: "project.home" }));
    const resolved = await resolveClientRecordingContext({
      provider,
      session,
      request: { recordingId: "rec.4", description: "d", projectId: "project.other" }
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) {
      expect(resolved.code).toBe("recording.project_context_mismatch");
      expect(resolved.message).not.toContain("project.home");
      expect(JSON.stringify(resolved.metadata ?? {})).not.toContain("project.home");
    }
  });

  it("fails closed when the provider throws or returns an empty projectId", async () => {
    const thrown = await resolveClientRecordingContext({
      provider: async () => {
        throw new Error("iam offline");
      },
      session,
      request: { recordingId: "rec.5", description: "d", projectId: "project.any" }
    });
    const empty = await resolveClientRecordingContext({
      provider: async () => ({ ok: true, projectId: "   " }),
      session,
      request: { recordingId: "rec.6", description: "d" }
    });
    expect(thrown).toMatchObject({ ok: false, code: "recording.project_required" });
    expect(empty).toMatchObject({ ok: false, code: "recording.project_required" });
  });

  it("returns the authorized project when projectId matches or is omitted", async () => {
    const provider = vi.fn(async () => ({ ok: true as const, projectId: "project.home", taskId: "task.1" }));
    const named = await resolveClientRecordingContext({
      provider,
      session,
      request: { recordingId: "rec.7", description: "d", projectId: "project.home" }
    });
    const omitted = await resolveClientRecordingContext({
      provider,
      session,
      request: { recordingId: "rec.8", description: "d" }
    });
    expect(named).toEqual({ ok: true, projectId: "project.home", taskId: "task.1" });
    expect(omitted).toEqual({ ok: true, projectId: "project.home", taskId: "task.1" });
    expect(provider).toHaveBeenCalledTimes(2);
  });
});