/**
 * `server.retire_commands`: Core telling a client that these commands are
 * settled for good. Core will never ask about them again
 * (`server.reconcile_command`) and never send them again, so the client forgets
 * exactly these ids: the id it remembers receiving, the answer it kept to send
 * again, and a `not_seen` refusal. Nothing else is forgotten, and nothing is
 * forgotten for any other reason: no count of ids and no age lets one go.
 *
 * Sent only to a session that declared it answers reconcile questions
 * (`CLIENT_GATEWAY_RECONCILE_ANSWER_METADATA_KEY`), and, when the client has no
 * ready session at that moment, on the next one it opens. An id the client
 * does not know is ignored; the same id sent twice is forgotten once.
 */
export type ClientGatewayRetireCommands = { commandIds: string[] };
