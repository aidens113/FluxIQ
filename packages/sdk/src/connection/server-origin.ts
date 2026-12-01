// The origin every call of a connection goes to: the local engine when no address is
// given, otherwise the address's origin once the connection contract accepts it.

import { parseFluxIQServerConnection } from "@fluxiq/contracts/connection";
import { SdkError } from "../errors/index.ts";
import { DEFAULT_ENGINE_URL } from "./default-engine-url.ts";

/** The origin of `url`, or the local engine's for `undefined`. An address the contract refuses is an `SdkError`. */
export function serverOrigin(url: string | undefined): string {
  if (url === undefined) return DEFAULT_ENGINE_URL;
  const parsed = parseFluxIQServerConnection({ url });
  if (!parsed.ok) {
    throw new SdkError("connection", `"${url}" is not a server address a client may use.`, {
      issues: parsed.issues,
      hint: `Use https://... for a hosted, self-hosted or cloud server, or http://... on this computer, such as ${DEFAULT_ENGINE_URL}.`
    });
  }
  return new URL(url).origin;
}
