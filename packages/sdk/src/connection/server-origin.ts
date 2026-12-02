// The origin every call of a connection goes to: the local engine when no address is
// given, otherwise the address's origin once the connection contract accepts it.

import { parseFluxIQServerConnection } from "@fluxiq/contracts/connection";
import { SdkError } from "../errors/index.ts";
import { DEFAULT_ENGINE_URL } from "./default-engine-url.ts";
import { isRemotePlainAddress } from "./is-remote-plain-address.ts";
import type { AddressTrust } from "./address-trust.ts";

/** The origin of `url`, or the local engine's for `undefined`. An address the contract refuses is an `SdkError`. */
export function serverOrigin(url: string | undefined, options: AddressTrust = {}): string {
  if (url === undefined) return DEFAULT_ENGINE_URL;
  const plainElsewhere = options.allowUnencryptedConnection === true && isRemotePlainAddress(url);
  if (plainElsewhere && options.withApiKey === true) {
    throw new SdkError("connection", "allowUnencryptedConnection is never allowed with an API key: the key would cross the network in clear.", {
      hint: "Use an https:// address for another machine, or an http:// address on this computer."
    });
  }
  // The contract judges the address as it would be over https; the opt-in alone lets the plain scheme stand.
  const checked = plainElsewhere ? url.replace(/^http:/iu, "https:") : url;
  const parsed = parseFluxIQServerConnection({ url: checked });
  if (!parsed.ok) {
    throw new SdkError("connection", `"${url}" is not a server address a client may use.`, {
      issues: parsed.issues,
      hint: `Use https://... for a hosted, self-hosted or cloud server, or http://... on this computer, such as ${DEFAULT_ENGINE_URL}.`
    });
  }
  return new URL(url).origin;
}
