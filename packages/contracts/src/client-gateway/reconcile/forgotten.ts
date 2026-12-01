/**
 * `client.commands_forgotten`: a client acknowledging that it applied Core's
 * `server.retire_commands` or `server.outstanding_commands`, and naming which
 * of the commands it was just told about it will still send a result for.
 *
 * - `retired`: the ids of the `server.retire_commands` acknowledged.
 * - `declarationSessionId`: the session whose `server.outstanding_commands` is
 *   acknowledged; it is the session this acknowledgement comes on.
 * - `reporting`: the ids, among those Core may now forget, that this client
 *   will still send a `client.action_result` for: a command still running
 *   here, or one whose result is still queued here, not sent yet. A record
 *   the client had left in flight is reported before the acknowledgement is
 *   sent, so it is not named.
 *
 * Exactly one of `retired` and `declarationSessionId` is present. Core keeps
 * what it needs to file a late result for a command it gave up on until its
 * client acknowledges it without naming it in `reporting`, or, when named,
 * until that result arrives. A client built before it never sends it, and Core
 * then keeps such a command while the client is still known to the gateway.
 */
export type ClientGatewayCommandsForgotten = {
  retired?: string[];
  declarationSessionId?: string;
  reporting: string[];
};
