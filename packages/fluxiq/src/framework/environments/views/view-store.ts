import { checkEnvironmentView, environmentViewSchema, environmentViewWithoutSecrets, withoutEnvironmentSecretValues, type Environment, type EnvironmentRecordingEvent, type EnvironmentView, type EnvironmentViewIssue } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayEvent } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentClientPort } from "../client/index.ts";
import type { EnvironmentNames } from "../names/index.ts";

/** A view a session reported, after it passed the definition's check. */
export type EnvironmentViewArrival = { sessionId: string; clientId: string; messageId: string; timestampMs: number; view: EnvironmentView };
/** A recorded act a session reported for this environment. */
export type EnvironmentRecordedArrival = { sessionId: string; clientId: string; messageId: string; timestampMs: number; event: EnvironmentRecordingEvent };

/**
 * Every view and recorded act the environment's clients send, read off Core's
 * gateway. Secret-named values are dropped first, whatever the sender did, so
 * nothing kept here holds one. A view is then checked against the definition
 * (`checkEnvironmentView`); one that fails is not kept, and the session's
 * last good view stands. A session that disconnects is forgotten, and whatever
 * was kept for it elsewhere is told to go (`onLeft`); an answer of its that
 * comes after is kept nowhere. Nothing here waits: settling is what the client
 * reports on its view.
 */
export class EnvironmentViewStore {
  private readonly views = new Map<string, EnvironmentView>();
  private readonly rejections = new Map<string, readonly EnvironmentViewIssue[]>();
  private readonly viewHandlers = new Set<(arrival: EnvironmentViewArrival) => void>();
  private readonly recordedHandlers = new Set<(arrival: EnvironmentRecordedArrival) => void>();
  private readonly keptHandlers = new Set<(sessionId: string, view: EnvironmentView) => void>();
  private readonly leftHandlers = new Set<(sessionId: string) => void>();

  constructor(private readonly environment: Environment, private readonly names: EnvironmentNames, private readonly port: EnvironmentClientPort) {}

  /** Starts reading the gateway; the returned function stops. */
  listen(): () => void {
    return this.port.onEvent((event) => this.read(event));
  }

  /** The session's newest accepted view. */
  latest(sessionId: string): EnvironmentView | undefined {
    return this.views.get(sessionId);
  }

  /** Why the session's newest view was refused, when it was. */
  rejected(sessionId: string): readonly EnvironmentViewIssue[] | undefined {
    return this.rejections.get(sessionId);
  }

  /** The ready sessions that have sent this environment a view. */
  sessions(): string[] {
    return this.port.sessions().filter((session) => session.status === "ready" && this.views.has(session.sessionId)).map((session) => session.sessionId);
  }

  /**
   * Keeps a view an action's reply carried, checked as an arriving one is. Only
   * for a session whose view is held, as every session a command was sent to has:
   * one with none has left since.
   */
  accept(sessionId: string, value: unknown): boolean {
    return this.views.has(sessionId) && this.keep(sessionId, value);
  }

  /** Keeps a view of a session that is connected, its first among them, once it passed the check: its shape, then the definition. */
  keep(sessionId: string, value: unknown, arrival?: Omit<EnvironmentViewArrival, "sessionId" | "view">): boolean {
    const shaped = environmentViewSchema.safeParse(value);
    if (!shaped.success) {
      this.rejections.set(sessionId, shaped.error.issues.map((issue) => ({ path: issue.path.join("."), code: "environment.view_malformed", message: issue.message })));
      return false;
    }
    const view = environmentViewWithoutSecrets(shaped.data as EnvironmentView);
    const checked = checkEnvironmentView(this.environment, view);
    if (!checked.ok) {
      this.rejections.set(sessionId, checked.issues);
      return false;
    }
    this.rejections.delete(sessionId);
    this.views.set(sessionId, view);
    for (const handler of this.keptHandlers) handler(sessionId, view);
    if (arrival) for (const handler of this.viewHandlers) handler({ ...arrival, sessionId, view });
    return true;
  }

  /** Every view kept, whether it arrived on its own or with an action's reply, as it was kept (secret values already dropped). */
  onKept(handler: (sessionId: string, view: EnvironmentView) => void): () => void {
    this.keptHandlers.add(handler);
    return () => this.keptHandlers.delete(handler);
  }

  /** A session that disconnected, after the store forgot it. */
  onLeft(handler: (sessionId: string) => void): () => void {
    this.leftHandlers.add(handler);
    return () => this.leftHandlers.delete(handler);
  }

  onView(handler: (arrival: EnvironmentViewArrival) => void): () => void {
    this.viewHandlers.add(handler);
    return () => this.viewHandlers.delete(handler);
  }

  onRecorded(handler: (arrival: EnvironmentRecordedArrival) => void): () => void {
    this.recordedHandlers.add(handler);
    return () => this.recordedHandlers.delete(handler);
  }

  private read(event: ClientGatewayEvent): void {
    if (event.type === "session.disconnected") {
      this.views.delete(event.session.sessionId);
      this.rejections.delete(event.session.sessionId);
      for (const handler of this.leftHandlers) handler(event.session.sessionId);
      return;
    }
    const meta = { sessionId: event.session.sessionId, clientId: event.session.clientId };
    if (event.type === "client.state_update") {
      const update = event.message.payload;
      if (update.metadata?.domainId !== this.names.domainId || update.metadata?.inputId !== this.names.viewInput) return;
      this.keep(meta.sessionId, update.state?.view, { clientId: meta.clientId, messageId: event.message.id, timestampMs: event.message.timestamp ?? Date.now() });
      return;
    }
    if (event.type === "client.recording_event") {
      const recorded = event.message.payload;
      if ((recorded.domainId ?? recorded.metadata?.domainId) !== this.names.domainId) return;
      const environmentEvent: EnvironmentRecordingEvent = {
        eventType: recorded.eventType,
        ...(recorded.timestamp === undefined ? {} : { timestamp: recorded.timestamp }),
        ...(recorded.sourceId === undefined ? {} : { sourceId: recorded.sourceId }),
        ...(recorded.target === undefined ? {} : { target: withoutEnvironmentSecretValues(recorded.target) }),
        ...(recorded.payload === undefined ? {} : { payload: withoutEnvironmentSecretValues(recorded.payload) }),
        ...(recorded.metadata === undefined ? {} : { metadata: recorded.metadata })
      };
      for (const handler of this.recordedHandlers) handler({ ...meta, messageId: event.message.id, timestampMs: event.message.timestamp ?? Date.now(), event: environmentEvent });
    }
  }
}
