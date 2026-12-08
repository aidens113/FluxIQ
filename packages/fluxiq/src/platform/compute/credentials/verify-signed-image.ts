import { ComputeRefusal } from "../model/index.ts";
import { parseComputeImageReference } from "../protocol/index.ts";
import type { ComputeSignedImage } from "../protocol/index.ts";
import { COMPUTE_REFUSAL_TEXT } from "./refusal-text.ts";
import type { ComputeReleaseKey } from "./types.ts";
import { computeSignatures } from "./verify-signature.ts";

/**
 * Checks an image before a host pulls or runs it (H1): named by digest, in the repository pinned at
 * join, and signed by one of the release keys pinned at join. The signature comes from the release
 * manifest, signed offline, so a compromised Core cannot make a host run an image of its choosing.
 */
export function verifyComputeSignedImage(image: ComputeSignedImage, pinned: { repository: string; keys: readonly ComputeReleaseKey[] }): void {
  const { repository } = parseComputeImageReference(image.reference);
  // The pinned repository names the release namespace: its runner and agent images live at or below it.
  if (repository !== pinned.repository && !repository.startsWith(`${pinned.repository}/`)) throw new ComputeRefusal("image-not-signed", "This image is not from the repository this host was joined with.");
  const key = pinned.keys.find((candidate) => candidate.keyId === image.keyId);
  if (key === undefined || !computeSignatures.verify(key.publicKey, "fluxiq.compute.image.v1", [image.reference], image.signature)) {
    throw new ComputeRefusal("image-not-signed", COMPUTE_REFUSAL_TEXT.image);
  }
}
