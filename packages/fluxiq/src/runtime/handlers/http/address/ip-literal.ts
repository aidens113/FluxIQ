import { isIP } from "node:net";

/** A bare IP read into numbers: four octets, or eight 16-bit groups. */
export type IpLiteral = { family: 4; octets: number[] } | { family: 6; groups: number[] };

/** The eight groups of an IPv6 text `isIP` already accepted; a dotted IPv4 tail becomes its two groups. */
function ipv6Groups(text: string): number[] {
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/u.exec(text);
  const lower = dotted === null ? text : `${text.slice(0, dotted.index)}${((Number(dotted[1]) << 8) | Number(dotted[2])).toString(16)}:${((Number(dotted[3]) << 8) | Number(dotted[4])).toString(16)}`;
  const [head = "", tail] = lower.split("::");
  const read = (part: string): number[] => (part === "" ? [] : part.split(":").map((group) => parseInt(group, 16)));
  const front = read(head);
  if (tail === undefined) return front;
  const back = read(tail);
  return [...front, ...new Array<number>(8 - front.length - back.length).fill(0), ...back];
}

/**
 * Reads a bare IPv4 or IPv6 literal (no brackets; an IPv6 zone such as `%eth0` is ignored), or
 * returns `undefined` when `text` is not one. Validity is `node:net`'s `isIP`, the same reading
 * the connection itself uses.
 */
export function readIpLiteral(text: string): IpLiteral | undefined {
  const zone = text.indexOf("%");
  const bare = zone > 0 ? text.slice(0, zone) : text;
  const family = isIP(bare);
  if (family === 4) return { family: 4, octets: bare.split(".").map(Number) };
  if (family === 6) return { family: 6, groups: ipv6Groups(bare) };
  return undefined;
}
