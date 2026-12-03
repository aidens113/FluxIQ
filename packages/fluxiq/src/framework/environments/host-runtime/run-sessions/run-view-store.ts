import type { ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentClientPort } from "../../client/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";
import { AutomationStudioHostLeaseScope } from "../../../../runtime/project-agents/host-resources/index.ts";
import { AutomationStudioChannelScope } from "../../../automation-service/environment/index.ts";
import { EnvironmentViewStore } from "../../views/index.ts";

/** Which connected clients the work in progress may act in: the one it names, and only a person's own; absent, any. */
export type EnvironmentActingClient = { sessionId?: string | undefined; operatorUserId?: string | undefined };

/** What the gateway says of its clients, and of the work in progress. */
export type EnvironmentRunClients = {
  sessions(): readonly Pick<ClientGatewaySession, "sessionId" | "disconnectedAt" | "activeRecordingId" | "managedHostId" | "operatorUserId">[];
  acting?(): EnvironmentActingClient | undefined;
};

/**
 * A FluxIQ instance's view store: its sessions are the ones the run in progress
 * may act in, so every path that chooses one (`environmentClientSession`)
 * chooses among those alone. By the rule every host follows: connected, and not
 * one a person is recording in; the one a lease lends the run, or, with none
 * held, never one the engine manages for other runs; and only those the work
 * may act in, the one it names and the person's own. Inside an offline engine's
 * channel only its own sessions are there, and neither a live lease nor a
 * person's clients say anything of them.
 */
export class EnvironmentRunViewStore extends EnvironmentViewStore {
  constructor(environment: Environment, names: EnvironmentNames, port: EnvironmentClientPort, private readonly clients: EnvironmentRunClients) {
    super(environment, names, port);
  }

  override sessions(): string[] {
    const withViews = super.sessions();
    if (AutomationStudioChannelScope.current() !== undefined) return withViews;
    const leased = AutomationStudioHostLeaseScope.current()?.sessionId;
    const acting = this.clients.acting?.();
    const known = new Map(this.clients.sessions().map((session) => [session.sessionId, session]));
    return withViews.filter((sessionId) => {
      const session = known.get(sessionId);
      if (session === undefined || session.disconnectedAt !== undefined || session.activeRecordingId) return false;
      if (leased === undefined ? session.managedHostId !== undefined : sessionId !== leased) return false;
      return acting === undefined || ((acting.sessionId === undefined || acting.sessionId === sessionId) && (acting.operatorUserId === undefined || acting.operatorUserId === session.operatorUserId));
    });
  }
}
