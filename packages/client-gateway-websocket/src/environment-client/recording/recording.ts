/**
 * A recording of a person's own acts on this client, as Core keeps it. `recordingId` is what a FluxNode run names
 * as evidence (`context.evidence.recordingIds`). `description` says what the recording shows; it is known when this
 * client started the recording, and absent for one Core started (from the panel).
 */
export type EnvironmentRecording = { recordingId: string; description?: string };
