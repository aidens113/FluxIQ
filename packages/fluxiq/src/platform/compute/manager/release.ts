import { ComputeRefusal } from "../model/index.ts";
import { parseComputeImageReference, parseComputeSignedImage } from "../protocol/index.ts";
import type { ComputeSignedImage } from "../protocol/index.ts";

/**
 * What a release gives compute hosts: the repository hosts pin at join, the agent version it ships,
 * and the agent and runner images by digest with the release key's signature over each (H1). It is
 * read from the signed release manifest; Core never signs it.
 */
export type ComputeRelease = {
  imageRepository: string;
  agentVersion: string;
  agentImage: ComputeSignedImage;
  runnerImage: ComputeSignedImage;
};

/**
 * Reads a release manifest's compute part:
 * `{ imageRepository, agentVersion, images: { computeHost: <signed image>, runner: <signed image> } }`.
 * Both images must live in `imageRepository`, since a host refuses any image outside the repository it pinned.
 */
export function parseComputeRelease(value: unknown): ComputeRelease {
  const bag = record(value, "the release manifest");
  const imageRepository = text(bag, "imageRepository");
  const agentVersion = text(bag, "agentVersion");
  const images = record(bag["images"], "images");
  const agentImage = parseComputeSignedImage(images["computeHost"], "images.computeHost");
  const runnerImage = parseComputeSignedImage(images["runner"], "images.runner");
  for (const image of [agentImage, runnerImage]) {
    const { repository } = parseComputeImageReference(image.reference);
    if (repository !== imageRepository && !repository.startsWith(`${imageRepository}/`)) {
      throw new ComputeRefusal("image-not-signed", `The release manifest names ${image.reference}, which is outside ${imageRepository}.`);
    }
  }
  return { imageRepository, agentVersion, agentImage, runnerImage };
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ComputeRefusal("invalid-request", `${where} must be an object.`);
  return value as Record<string, unknown>;
}

function text(bag: Record<string, unknown>, key: string): string {
  const value = bag[key];
  if (typeof value !== "string" || value.trim() === "") throw new ComputeRefusal("invalid-request", `The release manifest needs "${key}".`);
  return value.trim();
}
