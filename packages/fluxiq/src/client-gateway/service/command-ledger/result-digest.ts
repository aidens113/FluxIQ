import { clientGatewayCanonicalDigest } from "./canonical-digest.ts";

/**
 * Full admitted result integrity. The transport owns deployment payload limits;
 * opaque evidence is not constrained by the small claim/receipt byte, node or depth caps:
 * a view in it is as deep as its environment nests. Plain JSON and descriptor/cycle safety
 * remain identical to ledger hashing.
 */
export function clientGatewayCommandResultDigest(value: unknown): string {
  return clientGatewayCanonicalDigest(value, {});
}
