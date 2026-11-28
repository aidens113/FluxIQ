import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientGatewayDatasetCaptureRequest } from "@fluxiq/contracts/client-gateway";
import { connectReady, harness } from "./harness.ts";
import { FakeSocket } from "./fake-socket.ts";

const request: ClientGatewayDatasetCaptureRequest = { requestId: "part.one", commandId: "command.one", operation: "append", input: { captureId: "capture.one", sequence: 0, recordIndex: 0, partIndex: 0, finalPart: true, bytesBase64: "c3ludGhldGlj", digest: "0".repeat(64) } };
beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});
afterEach(() => vi.useRealTimers());
describe("live-only source transport", () => {
  it("refuses a disconnected start through either sender and writes no durable queue entry", async () => {
    const h = harness();
    await expect(h.connection.sendLive("client.dataset_capture", request)).rejects.toThrow("live_transport_unavailable");
    await expect(h.connection.send("client.dataset_capture", request)).rejects.toThrow("live_transport_unavailable");
    expect(await h.outbox.size()).toBe(0);
  });
  it("sends a ready part once and never enqueues it", async () => {
    const h = harness();
    const socket = await connectReady(h);
    await h.connection.sendLive("client.dataset_capture", request);
    expect(socket.sent.at(-1)).toMatchObject({ type: "client.dataset_capture", payload: request });
    expect(await h.outbox.size()).toBe(0);
    h.connection.closeClient();
  });
  it("a socket failure or disconnect race rejects without retaining raw source in the outbox", async () => {
    const h = harness();
    const socket = await connectReady(h);
    socket.failSends = true;
    await expect(h.connection.sendLive("client.dataset_capture", request)).rejects.toThrow();
    expect(await h.outbox.size()).toBe(0);
    socket.failSends = false;
    vi.spyOn(socket, "send").mockImplementationOnce(() => {
      socket.drop();
      throw new Error("disconnected during send");
    });
    await expect(h.connection.send("client.dataset_capture", request)).rejects.toThrow();
    expect(await h.outbox.size()).toBe(0);
    h.connection.closeClient();
  });
});
