// What a connection resolves to before any call: the server's origin, how each call is
// authenticated, and what every run carries.

import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import type { Session } from "../session/index.ts";

/**
 * - `url`: the server's origin;
 * - `session`: the headers each call carries;
 * - `credentials`: `include` for the panel session, so the browser sends its cookie;
 * - `fetch`: the fetch every call goes through;
 * - `settings`: the client settings every run carries, when there are any.
 */
export type ServerLink = {
  url: string;
  session: Session;
  credentials?: RequestCredentials;
  fetch: typeof fetch;
  settings?: FluxIQClientSettings;
};
