/** How a call proves who it is: the three kinds a client's `FluxIQServerConnection` carries (I-8). */
export type FluxNodeCredentialKind = "api-key" | "paired-client" | "panel-session";

/** The credential one call presented, or none. */
export type FluxNodeCredential =
  | { kind: "api-key"; token: string }
  | { kind: "paired-client"; token: string }
  | { kind: "panel-session"; sessionId: string }
  | { kind: "none" };

/** A key session's bearer, as `KeySessionService.exchange` issues it (`fxs1.<32 bytes>`); any other bearer is a paired client's token. */
const KEY_SESSION_TOKEN = /^fxs1\.[A-Za-z0-9_-]{16,128}$/u;
const BEARER = /^Bearer\s+(\S+)\s*$/iu;

/**
 * Which credential a FluxNode call presented. A bearer wins over a cookie: a page on
 * another site cannot attach an `Authorization` header without a CORS preflight the
 * server never approves, so a bearer call is not forgeable by a browser, and the cookie
 * is then not consulted at all, so no ambient authority rides along. Without a bearer,
 * the panel's session cookie is the credential, and the caller must then pass the
 * same-origin check (`fluxNodeSessionOriginRefusal`).
 */
export function fluxNodeCredentialOf(input: { authorization: string | null | undefined; sessionId: string | null | undefined }): FluxNodeCredential {
  const bearer = input.authorization ? BEARER.exec(input.authorization.trim())?.[1] : undefined;
  if (bearer) return KEY_SESSION_TOKEN.test(bearer) ? { kind: "api-key", token: bearer } : { kind: "paired-client", token: bearer };
  if (input.sessionId) return { kind: "panel-session", sessionId: input.sessionId };
  return { kind: "none" };
}
