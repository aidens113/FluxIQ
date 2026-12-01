/**
 * `server.retire_commands`: Core telling a client that these commands are
 * settled for good. Core will never ask about them again
 * (`server.reconcile_command`) and never send them again, so the client forgets
 * exactly these ids: the id it remembers receiving, the answer it kept to send
 * again, and a `not_seen` refusal. Nothing is forgotten for a count of ids or
 * an age; the only other way an id goes is a declaration on a new session that
 * does not name it (`server.outstanding_commands`).
 *
 * Sent only to a session that declared it answers reconcile questions
 * (`CLIENT_GATEWAY_RECONCILE_ANSWER_METADATA_KEY`), at once, to a live ready
 * session of the client. When the client has none at that moment, Core keeps
 * nothing: the declaration on its next ready session leaves the command out.
 * An id the client does not know is ignored; the same id sent twice is
 * forgotten once.
 */
export type ClientGatewayRetireCommands = { commandIds: string[] };
