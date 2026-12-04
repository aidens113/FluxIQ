import type { ClientGatewaySession, ClientGatewayService } from "../../../client-gateway/index.ts";
import type { AutomationStudioService } from "../../../framework/automation-service/service.ts";

/** The metadata key of a client-made recording that names the client that made it (its owner key). */
const OWNER_MARK = "clientRecordingOwner";

/**
 * Which client a recording belongs to, so that only the client a recording was made on may stop it, and how that
 * client is told its recording is finished. A client is named by its trusted client id, which it keeps across
 * reconnects, or by its session when it has none.
 */
export class ClientRecordingOwners {
  constructor(private readonly gateway: ClientGatewayService, private readonly automationStudio: AutomationStudioService) {}

  /** The owner key of the client `session` speaks for. */
  keyOf(session: ClientGatewaySession): string {
    return session.trustedClientId ? `trusted:${session.trustedClientId}` : `session:${session.sessionId}`;
  }

  /** The metadata that names `session`'s client as a recording's owner. Spread after the client's own metadata, which so cannot name another owner. */
  mark(session: ClientGatewaySession): { [OWNER_MARK]: string } {
    return { [OWNER_MARK]: this.keyOf(session) };
  }

  /**
   * Whether the client `ownerKey` names made recording `recordingId`, as stored in `projectId`: its mark is on it. A
   * recording that is not there was made by nobody here; a recording that is there but cannot be read is an error.
   */
  async made(ownerKey: string, recordingId: string, projectId: string | null | undefined): Promise<boolean> {
    const known = (await this.automationStudio.listRecordingSessionSummaries(projectId)).some((each) => each.recordingId === recordingId);
    if (!known) return false;
    const stored = await this.automationStudio.getRecordingSession(recordingId, projectId);
    return stored.metadata?.[OWNER_MARK] === ownerKey;
  }

  /** Tells the client of `sender` that recording `recordingId` is finished, on its session that is ready now; a client with none is gone and hears it no more. */
  async tellFinished(sender: ClientGatewaySession, recordingId: string): Promise<void> {
    const ownerKey = this.keyOf(sender);
    const sessions = this.gateway.snapshot().sessions.filter((each) => each.status === "ready" && this.keyOf(each) === ownerKey);
    const session = sessions.find((each) => each.sessionId === sender.sessionId) ?? sessions[0];
    if (!session) return;
    try {
      await this.gateway.stopRecording(session.sessionId, recordingId);
    } catch (error) {
      this.gateway.recordTransportEvent("recording.finished_not_told", "A client could not be told its recording is finished.", { owner: ownerKey, error: error instanceof Error ? error.name : typeof error });
    }
  }
}
