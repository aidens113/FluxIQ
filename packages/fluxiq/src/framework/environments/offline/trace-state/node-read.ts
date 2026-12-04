import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { environmentCanonicalText } from "./canonical.ts";

/** A node by its own attributes, apart from the client's ref and from what is beneath it. */
export function environmentNodeRead(node: EnvironmentNode): string {
  return environmentCanonicalText(node.attributes);
}
