/**
 * `server.outstanding_commands`: Core telling a client, when one of its
 * sessions becomes ready and before any command on it, every earlier command
 * it may still ask about (`server.reconcile_command`), with the session each
 * was sent on. It is read from Core's ledger as it stands then, durable or in
 * memory, so a Core that restarted names only what it still knows.
 *
 * - `sessionId`: the session now ready, the one this declaration came on.
 * - `commands`: every earlier command Core may still ask this client about.
 *
 * The client forgets every id, kept answer, `not_seen` refusal and session
 * record it holds from before this session that the declaration does not name.
 * It never touches anything received on this session, or on any session it
 * still held open when this one became ready. Where a declaration and a
 * retirement (`server.retire_commands`) race, the id is kept: nothing Core may
 * still ask about is ever forgotten.
 *
 * Sent only to a session that declared it answers reconcile questions
 * (`CLIENT_GATEWAY_RECONCILE_ANSWER_METADATA_KEY`); a client built before it
 * ignores it and keeps every id until Core retires it.
 */
export type ClientGatewayOutstandingCommand = { commandId: string; sessionId: string };
export type ClientGatewayOutstandingCommands = { sessionId: string; commands: ClientGatewayOutstandingCommand[] };
