import { ComputeHostKey } from "../credentials/index.ts";
import type { ComputeReleaseKey } from "../credentials/index.ts";
import type { ComputeSignedImage } from "../protocol/index.ts";

/** A release key pair for tests, and images it signs. */
export function testReleaseKey(keyId = "release-test"): { key: ComputeHostKey; pinned: ComputeReleaseKey; sign(reference: string): ComputeSignedImage } {
  const key = ComputeHostKey.generate();
  return {
    key,
    pinned: { keyId, publicKey: key.publicKey },
    sign: (reference) => ({ reference, keyId, signature: key.sign("fluxiq.compute.image.v1", [reference]) })
  };
}

/** A digest reference in `repository`. */
export function testImage(repository: string, fill = "a"): string {
  return `${repository}@sha256:${fill.repeat(64)}`;
}
