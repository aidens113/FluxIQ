// The session of a call that carries a token it was given: a paired client's token, or
// an api-key that is not a signing key. Nothing is exchanged or renewed; a refused
// token is the engine's refusal, answered as one.

import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from "./client-header.ts";
import type { Session } from "./session.ts";

/** A session that sends `token` as `Authorization: Bearer <token>`. */
export function createBearerSession(token: string): Session {
  const headers = { [CLIENT_HEADER]: CLIENT_HEADER_VALUE, authorization: `Bearer ${token}` };
  return {
    async headers() {
      return { ...headers };
    },
    invalidate() {
      /* a given token is not renewed here */
    }
  };
}
