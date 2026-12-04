import type { JsonObject } from "../../core.js";

/**
 * Core asking a client what became of a command it sent: answered, never
 * executed.
 *
 * - `sessionId`: the session the command was sent on. A client whose storage
 *   does not outlive it can say `not_seen` only for a command sent on a session
 *   it held itself; for any other it cannot know, and answers `unknown`.
 * - `actionType`, `parameters` and `lasting`: the command as it was sent, so a
 *   client that kept no record of it can still say whether that act can make a
 *   lasting change (`ClientGatewayReconcileAnswer.lasting`). Nothing the client
 *   was not already sent; `lasting` is absent when the command said nothing.
 *
 * All are absent from a Core built before they existed; the client then
 * answers `unknown` whenever it cannot be sure.
 */
export type ClientGatewayReconcileRequest = {
  commandId: string;
  sessionId?: string;
  actionType?: string;
  parameters?: JsonObject;
  lasting?: boolean;
};
