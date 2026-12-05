import type { ClientGatewaySession, ClientGatewayStartRecordingRequest } from "../../../client-gateway/index.ts";
import type { JsonObject } from "../../../core/index.ts";
import { parseRequestedProjectId } from "./requested-project-id.ts";

export type ClientRecordingContext =
  | { ok: true; projectId: string; taskId?: string }
  | { ok: false; message: string; code?: string; metadata?: JsonObject };

export type ClientRecordingContextProvider = (input: {
  session: ClientGatewaySession;
  request: ClientGatewayStartRecordingRequest;
}) => ClientRecordingContext | Promise<ClientRecordingContext>;

/**
 * Resolves and authorizes the target `projectId` for `client.start_recording` (fail closed).
 * Never accepts a client-named `projectId` without a context provider, never skips calling the provider
 * when `request.projectId` is present, and refuses any `request.projectId` that differs from the provider's result.
 */
export async function resolveClientRecordingContext(options: {
  provider: ClientRecordingContextProvider | undefined;
  session: ClientGatewaySession;
  request: ClientGatewayStartRecordingRequest;
}): Promise<ClientRecordingContext> {
  const requested = parseRequestedProjectId(options.request.projectId);
  if (!options.provider) {
    return {
      ok: false,
      message: "Recording cannot start because Automation Studio does not have an open project.",
      code: "recording.project_required",
      ...(requested.ok && requested.projectId !== undefined ? { metadata: { requestedProjectId: requested.projectId } } : {})
    };
  }
  if (!requested.ok) {
    return { ok: false, message: requested.message, code: requested.code };
  }
  let resolved: ClientRecordingContext;
  try {
    resolved = await options.provider({ session: options.session, request: options.request });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown error";
    return {
      ok: false,
      message: `Recording cannot start because project access verification failed (${reason}).`,
      code: "recording.project_required"
    };
  }
  if (!resolved || typeof resolved !== "object") {
    return {
      ok: false,
      message: "Recording cannot start because project access verification returned no context.",
      code: "recording.project_required"
    };
  }
  if (!resolved.ok) return resolved;
  if (typeof resolved.projectId !== "string" || resolved.projectId.trim() === "") {
    return {
      ok: false,
      message: "Recording cannot start because Automation Studio does not have an open project.",
      code: "recording.project_required"
    };
  }
  if (requested.projectId !== undefined && requested.projectId !== resolved.projectId) {
    return {
      ok: false,
      message: "Recording cannot start because the requested project is not authorized for this client.",
      code: "recording.project_context_mismatch",
      metadata: { requestedProjectId: requested.projectId }
    };
  }
  return resolved;
}
