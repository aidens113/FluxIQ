// What changes how an address is judged when its origin is taken.

/**
 * - `allowUnencryptedConnection`: accept a plain `http://` address on another machine, for a trusted local
 *   network only. The credential then crosses the network in clear, so it is never the default;
 * - `withApiKey`: the connection carries an API key, which is never sent in clear, so that opt-in is refused.
 */
export type AddressTrust = { allowUnencryptedConnection?: boolean | undefined; withApiKey?: boolean | undefined };
