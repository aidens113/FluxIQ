// The browser-safe half of `FluxIQ.connect`: a server connection (I-8) to the link every
// call goes through. It reads no environment, file or profile; those are the Node entry's.

import { parseFluxIQServerConnection } from "@fluxiq/contracts/connection";
import { SdkError } from "../errors/index.ts";
import { boundFetch } from "./bound-fetch.ts";
import { checkedClientSettings } from "./checked-client-settings.ts";
import type { FluxIQConnectOptions } from "./connect-options.ts";
import { credentialSession } from "./credential-session.ts";
import { isRemotePlainAddress } from "./is-remote-plain-address.ts";
import { serverOrigin } from "./server-origin.ts";
import type { ServerLink } from "./server-link.ts";

const OPTIONS = new Set(["url", "credential", "settings", "fetch", "allowUnencryptedConnection"]);
const NODE_ONLY = new Set(["apiKey", "keyFile", "profile", "env", "cwd"]);

/** The link `options` describe. A refused connection or setting is an `SdkError` before any request. */
export function linkToServer(options: FluxIQConnectOptions): ServerLink {
  const unknown = Object.keys(options).filter((key) => !OPTIONS.has(key));
  if (unknown.length > 0) {
    const nodeOnly = unknown.some((key) => NODE_ONLY.has(key));
    throw new SdkError("connection", `FluxIQ.connect does not take ${unknown.join(", ")} here.`, {
      hint: nodeOnly ? 'apiKey, keyFile, profile, env and cwd are Node conveniences of `@fluxiq/sdk`. Here, pass credential: { kind: "api-key", key }.' : "It takes url, credential, settings, fetch and allowUnencryptedConnection."
    });
  }
  const connection: Record<string, unknown> = {};
  // A plain address the caller opted in to is judged by `serverOrigin`, which the contract's https-or-loopback rule would refuse here.
  const optedInPlain = options.allowUnencryptedConnection === true && options.url !== undefined && isRemotePlainAddress(options.url);
  if (options.url !== undefined && !optedInPlain) connection.url = options.url;
  if (options.credential !== undefined) connection.credential = options.credential;
  const parsed = parseFluxIQServerConnection(connection);
  if (!parsed.ok) {
    const where = parsed.issues.map((issue) => `${issue.path === "" ? "(connection)" : issue.path}: ${issue.message}`).join("; ");
    throw new SdkError("connection", `The connection is not valid: ${where}`, { issues: parsed.issues });
  }
  const { session, credentials } = credentialSession(parsed.value.credential);
  const origin = optedInPlain
    ? serverOrigin(options.url, { allowUnencryptedConnection: true, withApiKey: parsed.value.credential?.kind === "api-key" })
    : serverOrigin(parsed.value.url);
  const link: ServerLink = { url: origin, session, fetch: boundFetch(options.fetch) };
  if (credentials !== undefined) link.credentials = credentials;
  const settings = checkedClientSettings(options.settings);
  if (settings !== undefined) link.settings = settings;
  return link;
}
