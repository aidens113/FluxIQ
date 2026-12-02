/** Tunables of the FluxNode HTTP API; the defaults are what a server uses. */
export type FluxNodeApiOptions = {
  /** The largest request body read, in bytes. Defaults to 1 MB. */
  maxBodyBytes?: number;
  /** How often a quiet event stream sends a keep-alive comment. Defaults to 15 seconds. */
  keepAliveMs?: number;
};

/** What a FluxNode API server uses when its options name nothing: a 1 MB body, and a keep-alive comment on a quiet event stream every 15 seconds. */
export const FLUXNODE_API_DEFAULTS = Object.freeze({ maxBodyBytes: 1024 * 1024, keepAliveMs: 15_000 });
