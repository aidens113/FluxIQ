import type { ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayService } from "../../../../../client-gateway/index.ts";
import type { FluxNodeCaller, FluxNodeServiceRefusal } from "../fluxnode-service.ts";

export type TargetClientGateway = Pick<ClientGatewayService, "ready" | "snapshot" | "isScopedSession" | "vouchesForClient">;

export type SessionTargetFilter = {
  sessionId?: string | undefined;
  clientId?: string | undefined;
  recordingId?: string | undefined;
  requireActiveRecording?: boolean | undefined;
};

export type SessionTargetResult = { ok: true; session: ClientGatewaySession } | { ok: false; refusal: FluxNodeServiceRefusal };

const PAIRED_SESSION_PREFIX = "client-gateway:";

function pairedSessionId(actorSessionId: string): string | undefined {
  return actorSessionId.startsWith(PAIRED_SESSION_PREFIX) ? actorSessionId.slice(PAIRED_SESSION_PREFIX.length) : undefined;
}

function invalid(message: string): SessionTargetResult {
  return { ok: false, refusal: { code: "invalid_request", message } };
}

async function callerOwnsSession(gateway: TargetClientGateway, caller: FluxNodeCaller, session: ClientGatewaySession): Promise<boolean> {
  if (session.status !== "ready" || session.disconnectedAt !== undefined) return false;
  if (gateway.isScopedSession(session.sessionId)) return false;
  if (caller.principal !== "person") return true;
  if (session.managedHostId !== undefined) return false;
  if (session.operatorUserId !== caller.actorUserId) return false;
  if (session.trustedClientId === undefined) return false;
  return await gateway.vouchesForClient(session.trustedClientId, caller.actorUserId);
}

/**
 * Resolves a ready, non-scoped gateway session belonging to `caller` and this workspace.
 * Refuses missing, foreign, revoked, or ambiguous targets with uniform non-leaking messages.
 */
export async function resolveRecordingTargetSession(
  gateway: TargetClientGateway,
  caller: FluxNodeCaller,
  filter: SessionTargetFilter
): Promise<SessionTargetResult> {
  await gateway.ready();
  const candidates = gateway.snapshot().sessions;
  const owned: ClientGatewaySession[] = [];
  for (const session of candidates) {
    if (await callerOwnsSession(gateway, caller, session)) owned.push(session);
  }
  const ordered = [...owned].reverse().sort((left, right) => right.connectedAt - left.connectedAt);

  if (filter.sessionId !== undefined) {
    const session = ordered.find((candidate) => candidate.sessionId === filter.sessionId);
    if (!session) {
      return invalid(caller.principal === "person" ? "No ready client session you may use matches that sessionId." : "No ready client session matches that sessionId.");
    }
    if (filter.clientId !== undefined && session.clientId !== filter.clientId) {
      return invalid("That sessionId does not match the named clientId.");
    }
    return checkActiveRecording(session, filter);
  }

  if (filter.clientId !== undefined) {
    const matches = ordered.filter((candidate) => candidate.clientId === filter.clientId);
    if (matches.length === 0) {
      return invalid(caller.principal === "person" ? "No ready client session you may use matches that clientId." : "No ready client session matches that clientId.");
    }
    if (filter.requireActiveRecording) {
      const active = matches.filter((candidate) => typeof candidate.activeRecordingId === "string" && candidate.activeRecordingId.length > 0);
      if (filter.recordingId !== undefined) {
        const matched = active.find((candidate) => candidate.activeRecordingId === filter.recordingId);
        return matched ? { ok: true, session: matched } : invalid("No active recording on that client matches that recordingId.");
      }
      return active.length > 0 ? { ok: true, session: active[0]! } : invalid("That client has no active recording.");
    }
    return { ok: true, session: matches[0]! };
  }

  if (filter.requireActiveRecording) {
    if (filter.recordingId !== undefined) {
      const matching = ordered.filter((candidate) => candidate.activeRecordingId === filter.recordingId);
      if (matching.length === 0) return invalid("No active recording matches that request.");
      if (matching.length > 1) return invalid("Multiple client sessions hold that recordingId; pass sessionId or clientId.");
      return { ok: true, session: matching[0]! };
    }
    if (caller.principal === "person" && caller.via === "paired_client") {
      const ownId = pairedSessionId(caller.actorSessionId);
      const own = ownId === undefined ? undefined : ordered.find((candidate) => candidate.sessionId === ownId);
      if (!own || !own.activeRecordingId) return invalid("No active recording is running on your client session.");
      return { ok: true, session: own };
    }
    const active = ordered.filter((candidate) => typeof candidate.activeRecordingId === "string" && candidate.activeRecordingId.length > 0);
    if (active.length === 0) return invalid("No active recording is running on your connected clients.");
    if (active.length > 1) return invalid("Multiple recordings are active; pass sessionId, clientId, or recordingId.");
    return { ok: true, session: active[0]! };
  }

  if (caller.principal === "person" && caller.via === "paired_client") {
    const ownId = pairedSessionId(caller.actorSessionId);
    const own = ownId === undefined ? undefined : ordered.find((candidate) => candidate.sessionId === ownId);
    return own ? { ok: true, session: own } : invalid("Your client session is not connected and ready to record.");
  }
  if (ordered.length === 0) {
    return invalid(caller.principal === "person" ? "No ready client session you may use is connected." : "No ready client session is connected.");
  }
  if (ordered.length > 1) {
    return invalid("Multiple client sessions are ready; pass sessionId or clientId.");
  }
  return { ok: true, session: ordered[0]! };
}

function checkActiveRecording(session: ClientGatewaySession, filter: SessionTargetFilter): SessionTargetResult {
  if (!filter.requireActiveRecording) return { ok: true, session };
  if (!session.activeRecordingId) return invalid("That client session has no active recording.");
  if (filter.recordingId !== undefined && session.activeRecordingId !== filter.recordingId) {
    return invalid("That client session is not recording that recordingId.");
  }
  return { ok: true, session };
}
