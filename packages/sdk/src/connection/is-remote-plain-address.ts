// Whether an address is a plain http:// one naming another machine: the only kind a
// caller must opt in to with `allowUnencryptedConnection`. The rule is the one the
// environment client applies to ws:// (`environmentClientServerUrl`): the machine is
// judged after the address is read the standard way, so a user name, a trailing dot or
// a longer name that starts like `localhost` never passes as this computer.

function isLoopbackHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const octets = hostname.split(".");
  return octets.length === 4 && octets[0] === "127" && octets.every((octet) => /^\d{1,3}$/u.test(octet) && Number(octet) <= 255);
}

/** True when `url` is an `http:` address whose host is not this computer. Anything unreadable is false. */
export function isRemotePlainAddress(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  return parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname);
}
