import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { rootCertificates } from "node:tls";

/** Where a request to the origin goes: TLS with the names it checks, or plain HTTP to a loopback address. */
export type ComputeOriginTarget =
  | { secure: true; host: string; port: number; servername: string | undefined; ca: string[] | undefined; hostHeader: string }
  | { secure: false; host: string; port: number; hostHeader: string };

function isLoopback(address: string): boolean {
  return isIP(address) === 4 ? address.startsWith("127.") : address === "::1";
}

async function resolveAll(host: string): Promise<string[]> {
  const answers = await lookup(host, { all: true, verbatim: true });
  return answers.map((answer) => answer.address);
}

/**
 * Decides how to reach the panel's origin (L4): `https://` always, with a company's own public root
 * added to the public ones when `authority` is given; `http://` only to a name whose every address is
 * loopback, and then to that resolved address, so a later answer cannot send it elsewhere.
 */
export async function computeOriginTarget(origin: string, authority: string | null, resolve: (host: string) => Promise<string[]> = resolveAll): Promise<ComputeOriginTarget> {
  const url = new URL(origin);
  const host = url.hostname.replace(/^\[(.*)\]$/u, "$1");
  if (url.protocol === "https:") {
    return { secure: true, host, port: url.port === "" ? 443 : Number(url.port), servername: isIP(host) === 0 ? host : undefined, ca: authority === null ? undefined : [...rootCertificates, authority], hostHeader: url.host };
  }
  if (url.protocol !== "http:") throw new Error(`The server address must start with https:// (got ${url.protocol}).`);
  const addresses = isIP(host) !== 0 ? [host] : await resolve(host);
  if (addresses.length === 0 || !addresses.every(isLoopback)) throw new Error("Plain http:// is only allowed to this machine (an address that resolves to loopback). Use https://.");
  return { secure: false, host: addresses[0]!, port: url.port === "" ? 80 : Number(url.port), hostHeader: url.host };
}
