import { ComputeRefusal } from "../model/index.ts";

/** `<repository>@sha256:<64 hex>`: a repository of lowercase path parts, an optional registry host and port. */
const DIGEST_REFERENCE = /^((?:[a-z0-9.-]+(?::[0-9]+)?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*)@(sha256:[0-9a-f]{64})$/u;

export type ComputeImageReference = { repository: string; digest: string };

/**
 * Splits an image reference that names its digest. A tag (`:latest`, `:1.2`), a reference with both a
 * tag and a digest, or anything else is refused: a host only ever runs content it can name exactly.
 */
export function parseComputeImageReference(reference: string): ComputeImageReference {
  const match = DIGEST_REFERENCE.exec(reference);
  if (match === null) throw new ComputeRefusal("image-not-signed", "An image must be named by its digest (repository@sha256:...), never by a tag.");
  return { repository: match[1]!, digest: match[2]! };
}
