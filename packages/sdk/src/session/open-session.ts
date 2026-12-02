// The session of a call that carries no credential of its own: open mode on a local
// engine, or the panel's sign-in cookie, which the browser adds itself.

import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from "./client-header.ts";
import type { Session } from "./session.ts";

/** A session that adds only the client header. */
export function createOpenSession(): Session {
  const headers = { [CLIENT_HEADER]: CLIENT_HEADER_VALUE };
  return {
    async headers() {
      return { ...headers };
    },
    invalidate() {
      /* nothing to renew */
    }
  };
}
