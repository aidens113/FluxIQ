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
 * last good view stands. A session that disconnects is forgotten. Nothing here
 * waits: settling is what the client reports on its view.
 */
export class EnvironmentViewStore {
  private readonly views = new Map<string, EnvironmentView>();
  private readonly rejections = new Map<string, readonly EnvironmentViewIssue[]>();
  private readonly viewHandlers = new Set<(arrival: EnvironmentViewArrival) => void>();
  private readonly recordedHandlers = new Set<(arrival: EnvironmentRecordedArrival) => void>();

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

  /** Keeps a view an action's reply carried, checked as an arriving one is: its shape, then the definition. */
  accept(sessionId: string, value: unknown, arrival?: Omit<EnvironmentViewArrival, "sessionId" | "view">): boolean {
    const shaped = environmentViewSchema.safeParse(value);
    if (!shaped.success) {
      this.rejections.set(sessionId, shaped.error.issues.map((issue) => ({ path: issue.path.join("."), code: "environment.view_malformed", message: issue.message })));
      return false;
    }
    const view = environmentViewWithoutSecrets(value as EnvironmentView);
    const checked = checkEnvironmentView(this.environment, view);
    if (!checked.ok) {
      this.rejections.set(sessionId, checked.issues);
      return false;
    }
    this.rejections.delete(sessionId);
    this.views.set(sessionId, view);
    if (arrival) for (const handler of this.viewHandlers) handler({ ...arrival, sessionId, view });
    return true;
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
      return;
    }
    const meta = { sessionId: event.session.sessionId, clientId: event.session.clientId };
    if (event.type === "client.state_update") {
      const update = event.message.payload;
      if (update.metadata?.domainId !== this.names.domainId || update.metadata?.inputId !== this.names.viewInput) return;
      this.accept(meta.sessionId, update.state?.view, { clientId: meta.clientId, messageId: event.message.id, timestampMs: event.message.timestamp ?? Date.now() });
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
