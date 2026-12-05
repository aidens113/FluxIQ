// Where a local engine keeps a client's own recording when the client names no project (WE-1, WE-2). A local engine
// (`fluxiq dev`) serves its owner alone: there is no panel open on a project and no person's current project, so a
// recording a client starts itself (`createEnvironmentClient`'s `startRecording`) goes into the FluxNodes project, where a
// FluxNode run that names no home lives and may name the recording as evidence (`context.evidence.recordingIds`). A
// start that names another project or lacks a home refuses (fail closed), so arbitrary projectIds are never accepted
// unchecked. A host that serves people installs its own provider instead (the web host: the person's current project),
// so this one is for the local engine only.

import { parseRequestedProjectId } from "./requested-project-id.ts";
import type { ClientRecordingContextProvider } from "./resolve-recording-context.ts";

/**
 * The provider that files a client's own recording in `home` (the FluxNodes project, found or made) when no project is
 * named, and refuses any explicit `projectId` that does not match `home` (fail closed).
 */
export function ownerProjectRecordingContext(home: () => Promise<string>): ClientRecordingContextProvider {
  return async ({ request }) => {
    const requested = parseRequestedProjectId(request.projectId);
    if (!requested.ok) {
      return { ok: false, code: requested.code, message: requested.message };
    }
    let homeProjectId: string;
    try {
      homeProjectId = await home();
    } catch (error) {
      const reason = error instanceof Error ? error.name : "unknown error";
      return {
        ok: false,
        code: "recording.project_required",
        message: `Recording cannot start because the owner's recording home project could not be resolved (${reason}).`
      };
    }
    if (typeof homeProjectId !== "string" || homeProjectId.trim() === "") {
      return {
        ok: false,
        code: "recording.project_required",
        message: "Recording cannot start because Automation Studio does not have a recording home project."
      };
    }
    if (requested.projectId !== undefined && requested.projectId !== homeProjectId) {
      return {
        ok: false,
        code: "recording.project_context_mismatch",
        message: "Recording cannot start because the requested project does not match the engine's recording home project.",
        metadata: { requestedProjectId: requested.projectId }
      };
    }
    return { ok: true, projectId: homeProjectId };
  };
}
