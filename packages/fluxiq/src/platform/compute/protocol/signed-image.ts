import { computeFrameFields as f } from "./frame-fields.ts";
import { parseComputeImageReference } from "./image-reference.ts";
import type { ComputeSignedImage } from "./types.ts";

/** Reads a signed image from the wire: a digest reference, the key id and a base64url signature. */
export function parseComputeSignedImage(value: unknown, where: string): ComputeSignedImage {
  const bag = f.record(value, ["reference", "keyId", "signature"], where);
  const reference = f.text(bag, "reference", where);
  parseComputeImageReference(reference);
  return { reference, keyId: f.token(bag, "keyId", where), signature: f.token(bag, "signature", where) };
}
