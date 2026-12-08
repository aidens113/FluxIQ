// What the hand-off handler hands its transport, and what it reads back.

/** One POST to a developer's endpoint: the signed headers, the exact body that was signed, and the turn's signal. */
export type HandOffSendRequest = { headers: Record<string, string>; body: string; signal: AbortSignal };

/** The endpoint's answer: its status and its body as text, read up to the bound. */
export type HandOffReply = { status: number; body: string };

/**
 * Sends one hand-off request. The default (`createGuardedHandOffSend`) checks the endpoint, pins
 * the checked IP, refuses a redirect and bounds the body; a refusal rejects with
 * `HandOffRefusalError`, and any other rejection is a network failure, retried.
 */
export type HandOffSend = (url: string, request: HandOffSendRequest) => Promise<HandOffReply>;
