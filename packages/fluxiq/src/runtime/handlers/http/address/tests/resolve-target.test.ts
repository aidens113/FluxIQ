import { describe, expect, it } from "vitest";
import { resolveHandOffTarget, type HandOffLookup } from "../index.ts";

function lookupOf(...ips: string[]): HandOffLookup & { calls: string[] } {
  const calls: string[] = [];
  const lookup = async (hostname: string) => {
    calls.push(hostname);
    return ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
  return Object.assign(lookup, { calls });
}

describe("resolveHandOffTarget on a hosted engine", () => {
  it.each([
    ["the cloud metadata address", "169.254.169.254"],
    ["a private address", "10.0.0.5"],
    ["loopback", "127.0.0.1"],
    ["CGNAT", "100.100.1.1"],
    ["IPv6 link-local", "fe80::1"],
    ["an IPv4-mapped private address", "::ffff:192.168.0.1"]
  ])("refuses a host that resolves to %s", async (_label, ip) => {
    const checked = await resolveHandOffTarget("https://hooks.example.test/need", { profile: "service", lookup: lookupOf(ip) });
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.refusal.code).toBe("endpoint.blocked");
      expect(checked.refusal.reason).not.toContain(ip);
    }
  });

  it("refuses an IP literal without resolving it", async () => {
    const lookup = lookupOf("8.8.8.8");
    const checked = await resolveHandOffTarget("https://169.254.169.254/latest/meta-data", { profile: "self-hosted", lookup });
    expect(checked.ok).toBe(false);
    expect(lookup.calls).toEqual([]);
  });

  it("refuses a name with one public and one private IP, so it cannot be steered", async () => {
    const checked = await resolveHandOffTarget("https://hooks.example.test/", { profile: "service", lookup: lookupOf("8.8.8.8", "10.0.0.1") });
    expect(checked.ok).toBe(false);
  });

  it("refuses plain http, even to localhost", async () => {
    const checked = await resolveHandOffTarget("http://localhost:8080/", { profile: "service", lookup: lookupOf("127.0.0.1") });
    expect(checked).toMatchObject({ ok: false, refusal: { code: "endpoint.scheme_refused" } });
  });

  it("refuses credentials in the URL and other schemes", async () => {
    await expect(resolveHandOffTarget("https://name:secret@hooks.example.test/", { profile: "service", lookup: lookupOf("8.8.8.8") })).resolves.toMatchObject({ ok: false, refusal: { code: "endpoint.credentials_refused" } });
    await expect(resolveHandOffTarget("ftp://hooks.example.test/", { profile: "service", lookup: lookupOf("8.8.8.8") })).resolves.toMatchObject({ ok: false, refusal: { code: "endpoint.scheme_refused" } });
    await expect(resolveHandOffTarget("not a url", { profile: "service", lookup: lookupOf("8.8.8.8") })).resolves.toMatchObject({ ok: false, refusal: { code: "endpoint.bad_url" } });
  });

  it("pins the first IP the check approved", async () => {
    const checked = await resolveHandOffTarget("https://hooks.example.test/need", { profile: "service", lookup: lookupOf("93.184.216.34", "93.184.216.35") });
    expect(checked).toMatchObject({ ok: true, target: { hostname: "hooks.example.test", ip: "93.184.216.34", family: 4 } });
  });
});

describe("resolveHandOffTarget on a local engine", () => {
  it("allows plain http to localhost when it resolves to loopback", async () => {
    const checked = await resolveHandOffTarget("http://localhost:9000/hook", { profile: "local", lookup: lookupOf("127.0.0.1") });
    expect(checked).toMatchObject({ ok: true, target: { ip: "127.0.0.1" } });
  });

  it("allows http to [::1] and refuses http to any other host", async () => {
    await expect(resolveHandOffTarget("http://[::1]:9000/", { profile: "local", lookup: lookupOf() })).resolves.toMatchObject({ ok: true, target: { ip: "::1", family: 6 } });
    await expect(resolveHandOffTarget("http://hooks.example.test/", { profile: "local", lookup: lookupOf("127.0.0.1") })).resolves.toMatchObject({ ok: false, refusal: { code: "endpoint.scheme_refused" } });
  });

  it("refuses http to localhost when the name does not resolve to loopback", async () => {
    const checked = await resolveHandOffTarget("http://localhost/", { profile: "local", lookup: lookupOf("10.0.0.1") });
    expect(checked).toMatchObject({ ok: false, refusal: { code: "endpoint.scheme_refused" } });
  });

  it("allows https to a private address", async () => {
    const checked = await resolveHandOffTarget("https://lan.example.test/", { profile: "local", lookup: lookupOf("192.168.1.20") });
    expect(checked.ok).toBe(true);
  });
});
