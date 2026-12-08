import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { checkHttpsRedirect } from "../https-redirect.ts";

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => (server === undefined ? resolve() : server.close(() => resolve())));
  server = undefined;
});

/** A plain-http listener on loopback answering every request with `status` and `location`; answers its port and the Host headers it saw. */
async function answering(status: number, location: (host: string, path: string) => string | undefined): Promise<{ port: number; hosts: string[] }> {
  const hosts: string[] = [];
  server = createServer((request, response) => {
    hosts.push(request.headers.host ?? "");
    const target = location(request.headers.host ?? "", request.url ?? "");
    response.writeHead(status, target === undefined ? {} : { location: target });
    response.end();
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return { port: (server!.address() as AddressInfo).port, hosts };
}

const plan = (http: number, https: number) => ({
  connectHost: "127.0.0.1",
  publicOrigin: `https://app.fluxiq.localhost${https === 443 ? "" : `:${https}`}`,
  config: { domain: "app.fluxiq.localhost", ports: { http, https } }
}) as Parameters<typeof checkHttpsRedirect>[0];

describe("checkHttpsRedirect", () => {
  it("passes when plain http redirects to the same path on the published https port", async () => {
    const { port, hosts } = await answering(308, (_host, path) => `https://app.fluxiq.localhost:18443${path}`);
    expect(await checkHttpsRedirect(plan(port, 18443))).toContain("https://app.fluxiq.localhost:18443/api/health");
    expect(hosts).toEqual([`app.fluxiq.localhost:${port}`]);
  });

  it("treats an explicit :443 as the default port", async () => {
    const { port } = await answering(308, (_host, path) => `https://app.fluxiq.localhost:443${path}`);
    expect(await checkHttpsRedirect(plan(port, 443))).toContain("https://app.fluxiq.localhost/api/health");
  });

  it("fails when the redirect drops a non-default https port, or there is no redirect", async () => {
    const dropped = await answering(308, (_host, path) => `https://app.fluxiq.localhost${path}`);
    await expect(checkHttpsRedirect(plan(dropped.port, 18443))).rejects.toThrow(/redirected to https:\/\/app\.fluxiq\.localhost\/api\/health, not https:\/\/app\.fluxiq\.localhost:18443\/api\/health/u);
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    const none = await answering(200, () => undefined);
    await expect(checkHttpsRedirect(plan(none.port, 18443))).rejects.toThrow(/answered 200 with no redirect/u);
  });
});
