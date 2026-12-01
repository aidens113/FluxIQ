// Barrel for sessions: what authenticates each call. Browser-safe; the key-proof
// session that signs with a private key is Node-only and lives in `keys/`.
export { createBearerSession } from "./bearer-session.ts";
export { CLIENT_HEADER, CLIENT_HEADER_VALUE } from "./client-header.ts";
export { createOpenSession } from "./open-session.ts";
export type { Session } from "./session.ts";
