import type { ComputeReleaseKey } from "../credentials/index.ts";

/**
 * The release-signing public keys this build trusts (H1). Filled from the signed release manifest
 * when the release process signs one (cloud-ops); until then a join names its key with
 * `--release-key <file>`, as a self-hoster who builds its own images always does.
 */
export const COMPUTE_RELEASE_KEYS: readonly ComputeReleaseKey[] = Object.freeze([]);
