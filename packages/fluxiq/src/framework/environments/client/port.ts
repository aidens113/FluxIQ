import type { ClientGatewayActionCommand, ClientGatewayActionResult, ClientGatewayEvent, ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentPrepareHint } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayCommandContext } from "../../../client-gateway/index.ts";

/**
 * What became of one command: the client's answer; Core's refusal to send it, so
 * nothing of it ever left (`unclaimed`, one the gateway never took, so its ledger
 * holds nothing of it); or no answer to one that was sent.
 */
export type EnvironmentClientOutcome =
  | { status: "answered"; result: ClientGatewayActionResult }
  | { status: "refused_unsent"; code: string; unclaimed?: true }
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
  /** Optional non-blocking advisory prepare hint sender. Omitted on offline/isolated ports so no hint is emitted. */
  sendPrepareHint?(sessionId: string, hint: EnvironmentPrepareHint): boolean;
};
