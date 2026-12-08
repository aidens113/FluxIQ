import { handOffBlockedClass } from "./blocked-class.ts";
import { checkHandOffUrl } from "./check-url.ts";
import { readIpLiteral } from "./ip-literal.ts";
import type { HandOffGuardOptions, HandOffLookup, HandOffRefusal, HandOffResolvedIp, HandOffTargetCheck } from "./types.ts";

const CLASS_TEXT = {
  loopback: "a loopback address",
  private: "a private network address",
  "link-local": "a link-local address",
  shared: "a carrier-grade shared address",
  multicast: "a multicast address",
  unspecified: "an unspecified address",
  "unique-local": "an IPv6 unique local address",
  reserved: "a reserved address"
} as const;

type Resolved = { ok: true; ips: readonly HandOffResolvedIp[] } | { ok: false; refusal: HandOffRefusal };

async function resolveAll(hostname: string, lookup: HandOffLookup): Promise<Resolved> {
  const literal = readIpLiteral(hostname);
  if (literal !== undefined) return { ok: true, ips: [{ address: hostname, family: literal.family }] };
  let ips: readonly HandOffResolvedIp[];
  try {
    ips = await lookup(hostname);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { ok: false, refusal: { code: "endpoint.unresolved", reason: `"${hostname}" could not be resolved${typeof code === "string" ? ` (${code})` : ""}.` } };
  }
  if (ips.length === 0) return { ok: false, refusal: { code: "endpoint.unresolved", reason: `"${hostname}" resolved to nothing.` } };
  return { ok: true, ips };
}

/** Why `ip` may not be reached from this engine, or `undefined` when it may. Never names the IP. */
function ipRefusal(hostname: string, ip: string, local: boolean, plainHttp: boolean): HandOffRefusal | undefined {
  if (readIpLiteral(ip) === undefined) return { code: "endpoint.unresolved", reason: `"${hostname}" resolved to something that is not an IP.` };
  const blocked = handOffBlockedClass(ip);
  if (local) {
    if (!plainHttp || blocked === "loopback") return undefined;
    return { code: "endpoint.scheme_refused", reason: "Plain http reaches only this machine, and the host does not resolve to loopback." };
  }
  if (blocked === undefined) return undefined;
  return { code: "endpoint.blocked", reason: `The host resolves to ${CLASS_TEXT[blocked]}, which this engine does not send to.`, blockedClass: blocked };
}

/**
 * Checks a developer's endpoint and decides the one IP the connection must use.
 *
 * The URL rules come first (`checkHandOffUrl`). The host is then resolved with `lookup` (an IP
 * literal is read as it is), and on a hosted engine (`self-hosted` or `service`) every IP it
 * resolves to must be public: one blocked IP refuses the request, so a name that answers with a
 * public and a private IP cannot be steered to the private one. On a local engine any IP is
 * allowed, except that plain http must resolve to loopback. The first IP is returned for the
 * caller to pin, so the connection goes where the check looked rather than resolving again.
 */
export async function resolveHandOffTarget(text: string, options: HandOffGuardOptions): Promise<HandOffTargetCheck> {
  const local = options.profile === "local";
  const checked = checkHandOffUrl(text, local);
  if (!checked.ok) return checked;
  const resolved = await resolveAll(checked.hostname, options.lookup);
  if (!resolved.ok) return resolved;
  const plainHttp = checked.url.protocol === "http:";
  for (const entry of resolved.ips) {
    const refusal = ipRefusal(checked.hostname, entry.address, local, plainHttp);
    if (refusal !== undefined) return { ok: false, refusal };
  }
  const pinned = resolved.ips[0] as HandOffResolvedIp;
  return { ok: true, target: { url: checked.url, hostname: checked.hostname, ip: pinned.address, family: readIpLiteral(pinned.address)?.family ?? 4 } };
}
