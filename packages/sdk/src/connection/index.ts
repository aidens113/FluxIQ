// Barrel for connections (I-8, t1114): a server connection to the link every call uses.
// Browser-safe: no Node built-in, no environment, no file.
export type { FluxIQClientSettings, FluxIQServerConnection, FluxIQServerCredential } from "@fluxiq/contracts/connection";
export type { AddressTrust } from "./address-trust.ts";
export { boundFetch } from "./bound-fetch.ts";
export { checkedClientSettings } from "./checked-client-settings.ts";
export type { FluxIQConnectOptions } from "./connect-options.ts";
export { credentialSession } from "./credential-session.ts";
export { DEFAULT_ENGINE_URL } from "./default-engine-url.ts";
export { isSigningKeyText } from "./is-signing-key-text.ts";
export { linkToServer } from "./link-to-server.ts";
export type { ServerLink } from "./server-link.ts";
export { isRemotePlainAddress } from "./is-remote-plain-address.ts";
export { serverOrigin } from "./server-origin.ts";
