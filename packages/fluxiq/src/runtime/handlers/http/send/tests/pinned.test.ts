import { afterEach, describe, expect, it } from "vitest";
import { HandOffRefusalError } from "../../address/index.ts";
import { startEndpoint, type LocalServer } from "../../tests/local-endpoint.ts";
import { sendHandOffPinned } from "../index.ts";

let endpoint: LocalServer | undefined;

afterEach(async () => {
  await endpoint?.close();
  endpoint = undefined;
});

const request = () => ({ headers: { "content-type": "application/json" }, body: "{}", signal: new AbortController().signal });

describe("sendHandOffPinned", () => {
  it("connects to the pinned IP, not to whatever the hostname resolves to", async () => {
    endpoint = await startEndpoint(() => ({ status: 200, body: "{\"outcome\":\"resolved\"}" }));
    // `.invalid` never resolves, so reaching the server proves the connection used the pinned IP.
    const url = new URL(`http://pinned.invalid:${endpoint.port}/hook`);
    const reply = await sendHandOffPinned({ url, hostname: "pinned.invalid", ip: "127.0.0.1", family: 4 }, request(), 1024);
    expect(reply).toEqual({ status: 200, body: "{\"outcome\":\"resolved\"}" });
    expect(endpoint.received[0]?.headers.host).toBe(`pinned.invalid:${endpoint.port}`);
  });

  it("refuses a redirect and does not follow it", async () => {
    endpoint = await startEndpoint((_request, index) => (index === 0 ? { status: 302, headers: { location: "http://169.254.169.254/" } } : { status: 200 }));
    const url = new URL(`http://localhost:${endpoint.port}/hook`);
    const sent = sendHandOffPinned({ url, hostname: "localhost", ip: "127.0.0.1", family: 4 }, request(), 1024);
    await expect(sent).rejects.toBeInstanceOf(HandOffRefusalError);
    await expect(sent).rejects.toMatchObject({ code: "endpoint.redirect_refused" });
    expect(endpoint.received).toHaveLength(1);
  });

  it("refuses a body past its bound", async () => {
    endpoint = await startEndpoint(() => ({ status: 200, body: "x".repeat(4096) }));
    const url = new URL(`http://localhost:${endpoint.port}/hook`);
    await expect(sendHandOffPinned({ url, hostname: "localhost", ip: "127.0.0.1", family: 4 }, request(), 1024)).rejects.toMatchObject({ code: "endpoint.reply_too_large" });
  });
});
