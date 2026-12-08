import { describe, expect, it } from "vitest";
import { COMPUTE_MAX_CONTROL_FRAME_BYTES, computeFrameCodec, computeSignedText, parseComputeHostCallArgs, parseComputeImageReference } from "../index.ts";

const refused = { code: "invalid-request" };

describe("control frames are read strictly", () => {
  it("round-trips every known envelope", () => {
    const frames = [
      { v: 1, kind: "challenge", nonce: "abc", installId: "install-a", origin: "https://app.example.org" },
      { v: 1, kind: "welcome", mode: "update-only" },
      { v: 1, kind: "call", id: "c1", call: "host.drain", args: { draining: true } },
      { v: 1, kind: "result", id: "c1", ok: false, error: { code: "not-allowed", message: "no" } },
      { v: 1, kind: "stream.end", streamId: "s1", ok: true, bytes: 3, sha256: "a".repeat(64) }
    ] as const;
    for (const frame of frames) expect(computeFrameCodec.decode(computeFrameCodec.encode(frame))).toEqual(frame);
  });

  it("refuses unknown fields, versions, kinds, calls, non-JSON and oversized frames", () => {
    const bad = [
      JSON.stringify({ v: 1, kind: "welcome", mode: "full", extra: true }),
      JSON.stringify({ v: 2, kind: "welcome", mode: "full" }),
      JSON.stringify({ v: 1, kind: "exec", command: "sh" }),
      JSON.stringify({ v: 1, kind: "call", id: "c1", call: "docker.run", args: {} }),
      JSON.stringify({ v: 1, kind: "call", id: "has space", call: "host.drain", args: {} }),
      '{"v":1,"kind":"challenge","nonce":"n","installId":"i","origin":"o","__proto__":{"polluted":true}}',
      "{not json",
      `"${"x".repeat(COMPUTE_MAX_CONTROL_FRAME_BYTES)}"`
    ];
    for (const text of bad) expect(() => computeFrameCodec.decode(text)).toThrow(expect.objectContaining(refused));
  });
});

describe("host call arguments", () => {
  it("refuse anything not in a call's exact shape", () => {
    expect(() => parseComputeHostCallArgs("environment.allocate", { environmentId: "env-1", epoch: 1, limits: { memoryBytes: 1, cpus: 1, diskBytes: 1 }, privileged: true })).toThrow(expect.objectContaining(refused));
    expect(() => parseComputeHostCallArgs("environment.stop", { environmentId: "env-1", epoch: -1 })).toThrow(expect.objectContaining(refused));
    expect(() => parseComputeHostCallArgs("host.configure", { runnerImage: { reference: `r.example.org/x@sha256:${"a".repeat(64)}`, keyId: "k", signature: "s" }, reach: { publicOrigin: "https://a", gatewayUrl: "https://b" }, stopTimeoutSeconds: 10, exclude: ["/profile/../../etc"] })).toThrow(expect.objectContaining(refused));
    expect(parseComputeHostCallArgs("environment.release", { environmentId: "env-1", epoch: null })).toEqual({ environmentId: "env-1", epoch: null });
  });

  it("take images only by digest (H1)", () => {
    expect(() => parseComputeImageReference("registry.example.org/fluxiq/runner:latest")).toThrow(expect.objectContaining({ code: "image-not-signed" }));
    expect(parseComputeImageReference(`registry.example.org/fluxiq/runner@sha256:${"b".repeat(64)}`)).toMatchObject({ repository: "registry.example.org/fluxiq/runner" });
  });

  it("sign text that names its purpose and every field in order", () => {
    expect(computeSignedText("fluxiq.compute.channel.v1", ["install-a", "https://app.example.org", 3]).toString("utf8")).toBe(JSON.stringify(["fluxiq.compute.channel.v1", "install-a", "https://app.example.org", 3]));
  });
});
