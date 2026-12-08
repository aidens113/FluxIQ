// Barrel for the hand-off endpoint guard: the rules for sending to a developer's own endpoint
// (https only; plain http only to loopback on a local engine; on a hosted engine no loopback,
// private, link-local, shared, multicast, unspecified, unique local or reserved IP, in any form),
// and a resolver that checks it and decides the IP to pin.
export type { HandOffBlockedClass, HandOffGuardOptions, HandOffLookup, HandOffRefusal, HandOffRefusalCode, HandOffResolvedIp, HandOffTarget, HandOffTargetCheck } from "./types.ts";
export type { HandOffCheckedUrl } from "./check-url.ts";
export type { IpLiteral } from "./ip-literal.ts";
export { handOffBlockedClass } from "./blocked-class.ts";
export { checkHandOffUrl } from "./check-url.ts";
export { handOffEngineProfile } from "./engine-profile.ts";
export { readIpLiteral } from "./ip-literal.ts";
export { HandOffRefusalError } from "./refusal-error.ts";
export { resolveHandOffTarget } from "./resolve-target.ts";
