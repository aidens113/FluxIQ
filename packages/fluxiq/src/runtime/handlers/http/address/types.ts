import type { FluxIQProfile } from "@fluxiq/contracts/platform";

// The vocabulary of the hand-off endpoint guard: what it refuses, why, and what a passing
// check pins for the connection. Salvaged from t902's `runtime/outbound-address/`.

/** A class of IP that a hosted engine never sends to. */
export type HandOffBlockedClass = "loopback" | "private" | "link-local" | "shared" | "multicast" | "unspecified" | "unique-local" | "reserved";

/** Why an endpoint was refused: stable text, one per rule. */
export type HandOffRefusalCode =
  | "endpoint.bad_url"
  | "endpoint.scheme_refused"
  | "endpoint.credentials_refused"
  | "endpoint.unresolved"
  | "endpoint.blocked"
  | "endpoint.redirect_refused"
  | "endpoint.reply_too_large";

/** A refusal: its code, a plain-English reason, and the IP class when one decided it. Never names the IP itself. */
export type HandOffRefusal = { code: HandOffRefusalCode; reason: string; blockedClass?: HandOffBlockedClass | undefined };

/** One IP a hostname resolved to. `family` is 4 or 6. */
export type HandOffResolvedIp = { address: string; family: number };

/** Resolves a hostname to every IP it has. The default is the system resolver. */
export type HandOffLookup = (hostname: string) => Promise<readonly HandOffResolvedIp[]>;

/** A checked destination: the parsed URL and the one IP the connection must use. */
export type HandOffTarget = { url: URL; hostname: string; ip: string; family: 4 | 6 };

/** What the check decided. */
export type HandOffTargetCheck = { ok: true; target: HandOffTarget } | { ok: false; refusal: HandOffRefusal };

/** How to check an endpoint: whether this engine is local or hosted, and how to resolve a hostname. */
export type HandOffGuardOptions = { profile: FluxIQProfile; lookup: HandOffLookup };
