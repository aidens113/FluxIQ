/**
 * Where a client sent a command, in its own terms (for a browser, a tab and a
 * document). Opaque to Core; never a value the command carries.
 */
export type ClientGatewayCommandPlace = Record<string, string | number>;

/**
 * What a client keeps while a command is in flight: the result's fields, and
 * where it was sent. Never a value the command carries.
 */
export type ClientGatewayInFlightRecord = {
  commandId: string;
  actionType: string;
  /** Whether the act commits, as decided when it was received: a lost answer leaves its effect unknown. */
  committing: boolean;
  startedAt: number;
  place?: ClientGatewayCommandPlace;
  /** The session the command came on, when known; a record without one (an older build's) is from before any session. */
  sessionId?: string;
};
