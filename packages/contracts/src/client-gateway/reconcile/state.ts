/**
 * What became of one command, as the client that was sent it answers
 * `server.reconcile_command` (state-aware recovery plan, C8 and B3). The client
 * answers from what it kept and never by acting:
 *
 * - `landed`: the command finished there; `result` is the result it kept, the
 *   one whose delivery was lost;
 * - `not_seen`: the client has no record of that id, and what it keeps reaches
 *   back far enough to be sure: the act never reached it, so making it again is
 *   not a second act. A client that answers this refuses the id from then on,
 *   so a copy still on its way cannot act later;
 * - `running`: the command is still being carried out;
 * - `unknown`: the client cannot say -- it had the command and kept no result,
 *   or the command was sent before what it keeps began (its storage does not
 *   outlive it, and the command went to a session it never held). For an act
 *   Core sent as one that cannot make a lasting change (or, where the command
 *   said nothing, an answer of `lasting: false`) Core may make it again;
 *   otherwise Core never makes it again on this answer.
 *
 * A client keeps what it needs to answer for a command until Core retires that
 * command (`server.retire_commands`), however many there are and however long
 * that takes.
 */
export const CLIENT_GATEWAY_RECONCILE_STATES = Object.freeze(["landed", "not_seen", "running", "unknown"] as const);
export type ClientGatewayReconcileState = (typeof CLIENT_GATEWAY_RECONCILE_STATES)[number];
