/**
 * Core asking a client what became of a command it sent: answered, never
 * executed.
 *
 * - `sessionId`: the session the command was sent on. A client whose storage
 *   does not outlive it can say `not_seen` only for a command sent on a session
 *   it held itself; for any other it cannot know, and answers `unknown`.
 */
export type ClientGatewayReconcileRequest = {
  commandId: string;
  sessionId?: string;
};
