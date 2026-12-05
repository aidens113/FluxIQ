// Where a local engine keeps a client's own recording when the client names no project (WE-1, WE-2). A local engine
// (`fluxiq dev`) serves its owner alone: there is no panel open on a project and no person's current project, so a
// recording a client starts itself (`createEnvironmentClient`'s `startRecording`) goes into the FluxNodes project, where a
// FluxNode run that names no home lives and may name the recording as evidence (`context.evidence.recordingIds`). A
// start that names its project keeps it, as it did before. A host that serves people installs its own provider instead
// (the web host: the person's current project), so this one is for the local engine only.

import type { ClientRecordingContextProvider } from "./bridge.ts";

/** The provider that files a client's own recording in `home` (the FluxNodes project, found or made) unless the start names a project. */
export function ownerProjectRecordingContext(home: () => Promise<string>): ClientRecordingContextProvider {
  return async ({ request }) => ({ ok: true, projectId: request.projectId ?? await home() });
}
