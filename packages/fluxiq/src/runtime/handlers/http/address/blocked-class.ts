import { readIpLiteral } from "./ip-literal.ts";
import type { HandOffBlockedClass } from "./types.ts";

/** The class of an IPv4 address, from its octets, or `undefined` when it is public. */
function ipv4Class(octets: readonly number[]): HandOffBlockedClass | undefined {
  const [a = 0, b = 0] = octets;
  if (a === 0) return "unspecified";
  if (a === 127) return "loopback";
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
  if (a === 169 && b === 254) return "link-local";
  if (a === 100 && b >= 64 && b <= 127) return "shared";
  if (a >= 224 && a <= 239) return "multicast";
  if (a >= 240) return "reserved";
  return undefined;
}

/** The class of an IPv6 address, from its groups; an IPv4-mapped one is read as the IPv4 address it carries. */
function ipv6Class(groups: readonly number[]): HandOffBlockedClass | undefined {
  const head = groups[0] ?? 0;
  const leadingZeros = groups.findIndex((group) => group !== 0);
  if (leadingZeros === -1) return "unspecified";
  if (leadingZeros === 7 && groups[7] === 1) return "loopback";
  if (leadingZeros === 5 && groups[5] === 0xffff) {
    const high = groups[6] ?? 0;
    const low = groups[7] ?? 0;
    return ipv4Class([high >> 8, high & 255, low >> 8, low & 255]);
  }
  // The rest of ::/64 is no public unicast: the deprecated IPv4-compatible form, SIIT, and unassigned.
  if (leadingZeros >= 4) return "reserved";
  // 64:ff9b::/96 and 64:ff9b:1::/48, NAT64: the IPv4 address inside may be anything.
  if (head === 0x64 && groups[1] === 0xff9b) return "reserved";
  if ((head & 0xfe00) === 0xfc00) return "unique-local";
  if ((head & 0xffc0) === 0xfe80) return "link-local";
  // fec0::/10, the deprecated site-local range.
  if ((head & 0xffc0) === 0xfec0) return "reserved";
  if ((head & 0xff00) === 0xff00) return "multicast";
  // 2002::/16, 6to4: it carries an IPv4 address, read as that address.
  if (head === 0x2002) {
    const high = groups[1] ?? 0;
    const low = groups[2] ?? 0;
    return ipv4Class([high >> 8, high & 255, low >> 8, low & 255]);
  }
  return undefined;
}

/**
 * The class that keeps a hosted engine from sending to `ip`, or `undefined` when it is public.
 * `ip` is a bare IPv4 or IPv6 literal; anything else is `"reserved"`, so an unreadable one is
 * never treated as public.
 *
 * Refused: loopback (127/8, ::1), private (10/8, 172.16/12, 192.168/16), link-local (169.254/16,
 * which holds the cloud metadata address, and fe80::/10), shared (100.64/10, CGNAT), multicast
 * (224/4, ff00::/8), unspecified (0/8, ::), unique local (fc00::/7) and reserved (240/4, ::/64,
 * fec0::/10, NAT64), each also in its IPv4-mapped (`::ffff:a.b.c.d`) and 6to4 forms.
 */
export function handOffBlockedClass(ip: string): HandOffBlockedClass | undefined {
  const parsed = readIpLiteral(ip);
  if (parsed === undefined) return "reserved";
  return parsed.family === 4 ? ipv4Class(parsed.octets) : ipv6Class(parsed.groups);
}
