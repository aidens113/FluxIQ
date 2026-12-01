import { randomUUID } from "node:crypto";
import type {
  ClientGatewayClientHello,
  ClientGatewaySession,
  ClientGatewaySocket,
  ClientGatewayTrustedClient
} from "@fluxiq/contracts/client-gateway";
import { normalizeClientGatewayPeer, type ClientGatewayPeer } from "./security/index.ts";
import type { InternalSession } from "./types.ts";

/**
 * How many ended (disconnected) sessions the registry keeps, and for how long.
 * Past either bound the oldest-disconnected is dropped. `maxAgeMs: null` keeps
 * them for as long as the count allows.
 */
export type ClientGatewaySessionRetention = {
  limit: number;
  maxAgeMs: number | null;
};

/** The defaults: at most 1,000 ended sessions, kept however old. */
export const CLIENT_GATEWAY_DEFAULT_SESSION_RETENTION: Readonly<ClientGatewaySessionRetention> = Object.freeze({ limit: 1000, maxAgeMs: null });

// How many dropped session ids are remembered, so a command or a message to
// one still fails as "disconnected" rather than "unknown". Oldest forgotten first.
const PRUNED_ID_MEMORY = 10_000;

const DISCONNECTED = "Client session is disconnected.";

/**
 * Owns the live session map. Holds no transport and raises no events, so every
 * other collaborator may depend on it without a cycle.
 *
 * Ended sessions are kept, bounded by `ClientGatewaySessionRetention`: each
 * one carries its outbound queue, so an unbounded map grew with every
 * reconnect. A dropped session's id is remembered (bounded too), and `require`
 * and `requireReady` refuse it as disconnected, as `requireReady` refused it
 * before it was dropped; `get` answers nothing for it, as for any id it never
 * knew.
 *
 * A session that becomes ready (`attachTrustedClient`) passes a ready gate
 * once, before anything is sent to it as a ready session: on the first
 * `requireReady` of it, or `passReadyGate`, whichever comes first. The gate is
 * whatever the gateway installed (`setReadyGate`); Core uses it to tell the
 * client what it may still ask about before any command reaches the new
 * session (`./command-reconcile/declaration.ts`). Every command path resolves
 * its session through `requireReady` before it builds or sends anything, so no
 * command can overtake the gate, however soon after the session is marked
 * ready it is dispatched.
 */
export class ClientGatewaySessionRegistry {
  private readonly sessions = new Map<string, InternalSession>();
  // Ended sessions in the order they ended, each with when; oldest first.
  private readonly ended = new Map<string, number>();
  private readonly pruned = new Set<string>();
  // Sessions that became ready and have not passed the ready gate yet.
  private readonly gated = new Set<string>();
  private readyGate: ((session: InternalSession) => void) | undefined;
  // Told each session id the registry drops for good (`onGone`).
  private readonly goneListeners = new Set<(sessionId: string, clientId: string) => void>();
  // How many sessions the registry holds per client id, and the client id each
  // held session was counted under, so a drop always undoes its own count.
  private readonly perClient = new Map<string, number>();
  private readonly countedAs = new Map<string, string>();
  private readonly now: () => number;
  private readonly retention: ClientGatewaySessionRetention;

  constructor(now: () => number, retention: Partial<ClientGatewaySessionRetention> = {}) {
    this.now = now;
    this.retention = resolveRetention(retention);
  }

  create(input: { socket?: ClientGatewaySocket; hello?: ClientGatewayClientHello; peer?: ClientGatewayPeer }): InternalSession {
    this.pruneEnded();
    const now = this.now();
    const clientId = input.hello?.clientId ?? `client.${randomUUID()}`;
    const session: InternalSession = {
      sessionId: randomUUID(),
      clientId,
      clientType: input.hello?.clientType ?? "custom",
      name: input.hello?.name ?? clientId,
      ...(input.hello?.version ? { version: input.hello.version } : {}),
      status: "connected",
      connectedAt: now,
      lastSeenAt: now,
      capabilities: input.hello?.capabilities ?? [],
      ...(input.hello?.metadata ? { metadata: input.hello.metadata } : {}),
      ...(input.socket ? { socket: input.socket } : {}),
      ...(input.peer ? { peer: normalizeClientGatewayPeer(input.peer) } : {}),
      outbound: []
    };
    this.sessions.set(session.sessionId, session);
    this.count(session.sessionId, session.clientId);
    return session;
  }

  get(sessionId: string): InternalSession | undefined {
    return this.sessions.get(sessionId);
  }

  require(sessionId: string): InternalSession {
    const session = this.sessions.get(sessionId);
    if (session) return session;
    if (this.pruned.has(sessionId)) throw new Error(DISCONNECTED);
    throw new Error(`Unknown client gateway session: ${sessionId}`);
  }

  requireReady(sessionId: string): InternalSession {
    const session = this.require(sessionId);
    // A session whose socket has gone can never answer, so a command to it
    // fails here rather than waiting out its timeout.
    if (session.disconnectedAt !== undefined) throw new Error(DISCONNECTED);
    if (session.status !== "ready") throw new Error("Client session is not paired.");
    this.passReadyGate(session);
    return session;
  }

  /**
   * Hears each ended session the registry drops past its retention: gone for
   * good, never sent to or heard from again, with the client it belonged to.
   * It is called after the session left the map and its count. A listener
   * must not throw.
   */
  onGone(listener: (sessionId: string, clientId: string) => void): void {
    this.goneListeners.add(listener);
  }

  /**
   * Installs what runs once for each session that becomes ready from now on,
   * before anything is sent to it as a ready session. It must not throw.
   */
  setReadyGate(gate: (session: InternalSession) => void): void {
    this.readyGate = gate;
  }

  /**
   * Runs the ready gate for `session` when it became ready and has not passed
   * it yet; otherwise does nothing. For a path that picks a ready session from
   * `list()` and sends to it without `requireReady`.
   */
  passReadyGate(session: InternalSession): void {
    // Removed before the gate runs, so whatever the gate sends cannot run it again.
    if (!this.gated.delete(session.sessionId)) return;
    this.readyGate?.(session);
  }

  replace(sessionId: string, session: InternalSession): void {
    this.sessions.set(sessionId, session);
    this.count(sessionId, session.clientId);
    if (session.disconnectedAt === undefined) return;
    // An ended session is never sent to as ready again, so it has no gate left to pass.
    this.gated.delete(sessionId);
    // Ending a session again moves it to the newest end of the queue.
    this.ended.delete(sessionId);
    this.ended.set(sessionId, session.disconnectedAt);
    this.pruneEnded();
  }

  list(): InternalSession[] {
    this.pruneEnded();
    return [...this.sessions.values()];
  }

  size(): number {
    return this.sessions.size;
  }

  /**
   * Whether the registry holds any session of `clientId`, live or ended and
   * still kept. It drops nothing, so an `onGone` listener may call it.
   */
  hasClient(clientId: string): boolean {
    return (this.perClient.get(clientId) ?? 0) > 0;
  }

  /**
   * Changes the client id a held session names (a hello may restate it), so
   * the per-client count follows. A session the registry does not hold only
   * has its id set.
   */
  setClientId(session: InternalSession, clientId: string): void {
    session.clientId = clientId;
    if (this.sessions.get(session.sessionId) === session) this.count(session.sessionId, clientId);
  }

  /** Counts `sessionId` under `clientId`, moving it from the id it was counted under. */
  private count(sessionId: string, clientId: string): void {
    const before = this.countedAs.get(sessionId);
    if (before === clientId) return;
    if (before !== undefined) this.uncount(sessionId);
    this.countedAs.set(sessionId, clientId);
    this.perClient.set(clientId, (this.perClient.get(clientId) ?? 0) + 1);
  }

  /** Removes `sessionId`'s count and returns the client id it was under. */
  private uncount(sessionId: string): string | undefined {
    const clientId = this.countedAs.get(sessionId);
    if (clientId === undefined) return undefined;
    this.countedAs.delete(sessionId);
    const left = (this.perClient.get(clientId) ?? 1) - 1;
    if (left <= 0) this.perClient.delete(clientId);
    else this.perClient.set(clientId, left);
    return clientId;
  }

  touch(session: InternalSession): void {
    session.lastSeenAt = this.now();
  }

  /** The session view callers outside the gateway are allowed to see. */
  toPublic(session: InternalSession): ClientGatewaySession {
    const { socket: _socket, outbound: _outbound, pendingPairingCode: _pendingPairingCode, channelScope: _channelScope, sentCredentialHash: _sentCredentialHash, peer: _peer, pairedProjectId: _pairedProjectId, focusRequests: _focusRequests, ...publicSession } = session;
    return { ...publicSession };
  }

  /** A paired session of the trusted client that still has its socket, the one a token may act as. */
  findReadyByTrustedClient(trustedClientId: string): InternalSession | undefined {
    return this.list().find((candidate) => candidate.status === "ready" && candidate.disconnectedAt === undefined && candidate.trustedClientId === trustedClientId);
  }

  /** Every session still marked paired, live or not, so revoking or replacing one ends them all. */
  listReadyByTrustedClient(trustedClientId: string): InternalSession[] {
    return this.list().filter((candidate) => candidate.status === "ready" && candidate.trustedClientId === trustedClientId);
  }

  attachTrustedClient(session: InternalSession, trustedClient: ClientGatewayTrustedClient): void {
    // Only a session becoming ready now owes the gate; one already ready passed it, or still owes it.
    if (session.status !== "ready" && this.readyGate !== undefined) this.gated.add(session.sessionId);
    session.status = "ready";
    session.trustedClientId = trustedClient.trustedClientId;
    session.operatorUserId = trustedClient.approvedByUserId;
    session.pairedAt ??= trustedClient.approvedAt;
    // A managed host's role comes from its trust, which Core enrolled; never from anything the client said.
    if (trustedClient.managedHost !== undefined) session.managedHostId = trustedClient.managedHost.hostId;
    else delete session.managedHostId;
  }

  /** Drops the oldest-ended sessions past the retention bounds; stops at the first one within them. */
  private pruneEnded(): void {
    const cutoff = this.retention.maxAgeMs === null ? undefined : this.now() - this.retention.maxAgeMs;
    for (const [sessionId, endedAt] of this.ended) {
      const overCount = this.ended.size > this.retention.limit;
      const overAge = cutoff !== undefined && endedAt <= cutoff;
      if (!overCount && !overAge) return;
      this.ended.delete(sessionId);
      // Only a session that is still ended is dropped; one replaced by a live record since is kept.
      if (this.sessions.get(sessionId)?.disconnectedAt === undefined) continue;
      const clientId = this.sessions.get(sessionId)!.clientId;
      this.sessions.delete(sessionId);
      const counted = this.uncount(sessionId) ?? clientId;
      this.rememberPruned(sessionId);
      for (const listener of this.goneListeners) listener(sessionId, counted);
    }
  }

  private rememberPruned(sessionId: string): void {
    this.pruned.add(sessionId);
    if (this.pruned.size <= PRUNED_ID_MEMORY) return;
    const oldest = this.pruned.values().next().value;
    if (oldest !== undefined) this.pruned.delete(oldest);
  }
}

function resolveRetention(input: Partial<ClientGatewaySessionRetention>): ClientGatewaySessionRetention {
  const limit = input.limit ?? CLIENT_GATEWAY_DEFAULT_SESSION_RETENTION.limit;
  const maxAgeMs = input.maxAgeMs === undefined ? CLIENT_GATEWAY_DEFAULT_SESSION_RETENTION.maxAgeMs : input.maxAgeMs;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("client_gateway.session_retention_invalid: endedSessionLimit must be a positive whole number.");
  if (maxAgeMs !== null && (!Number.isFinite(maxAgeMs) || maxAgeMs < 0)) {
    throw new Error("client_gateway.session_retention_invalid: endedSessionMaxAgeMs must be a non-negative number or null.");
  }
  return { limit, maxAgeMs };
}
