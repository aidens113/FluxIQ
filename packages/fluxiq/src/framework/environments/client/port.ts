import type { ClientGatewayActionCommand, ClientGatewayActionResult, ClientGatewayEvent, ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayCommandContext } from "../../../client-gateway/index.ts";

/** What became of one command: the client's answer, or why there is none. */
export type EnvironmentClientOutcome =
  | { status: "answered"; result: ClientGatewayActionResult }
  | { status: "unanswered"; code: string };

/**
 * The part of Core's client gateway an environment uses: the connected
 * sessions, the messages they send, and a command sent to one of them. A
 * required command carries Core's command context, so its outcome is held by
 * the gateway's ledger.
 */
export type EnvironmentClientPort = {
  sessions(): readonly Pick<ClientGatewaySession, "sessionId" | "status">[];
  onEvent(handler: (event: ClientGatewayEvent) => void): () => void;
  execute(sessionId: string, command: ClientGatewayActionCommand, options?: { context: ClientGatewayCommandContext; signal?: AbortSignal }): Promise<EnvironmentClientOutcome>;
};
