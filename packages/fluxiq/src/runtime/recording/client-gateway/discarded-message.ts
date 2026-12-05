// A message a client sent for a recording that was not open to take it: what it was, and the words that say it was lost.

/** What a discarded message was, as far as the bridge can tell without it. */
export type DiscardedClientMessage = {
  kind: "recording event" | "recording entry" | "snapshot" | "state update" | "error";
  label: string;
  domainId?: string | null;
  inputId?: string | undefined;
  recordingId?: string | undefined;
  /** Set when the payload itself says this was an action, not evidence. */
  executable?: boolean;
};

/** The words that tell a person a client's message was not recorded, and why. */
export function discardedClientMessageSummary(
  discarded: DiscardedClientMessage,
  recordingId: string | undefined,
  executable: boolean,
  sinceFinalizedMs: number | undefined
): string {
  const what = executable ? `an executable action (${discarded.label})` : `a client ${discarded.kind} (${discarded.label})`;
  if (!recordingId) return `Discarded ${what} that arrived while this client had no recording open.`;
  const lost = sinceFinalizedMs === undefined
    ? `Discarded ${what} for recording ${recordingId}, which this client did not have open.`
    : `Discarded ${what} that arrived ${sinceFinalizedMs} ms after recording ${recordingId} was finalized.`;
  return executable ? `${lost} The client believes it was recorded; the recording does not contain it.` : lost;
}
