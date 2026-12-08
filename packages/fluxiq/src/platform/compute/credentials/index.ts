// Compute credentials: enrolment tokens, stateless challenges, host key proofs, short-lived host
// credentials and signed images (design sections 4 and 14: H1, M6, M7, L1, L2, L4).
export { authenticateComputeHost } from "./authenticate-host.ts";
export type { ComputeAuthenticatedHost, ComputeHostProof } from "./authenticate-host.ts";
export { ComputeChallenges } from "./challenges.ts";
export { enrolComputeHost } from "./enrol-host.ts";
export type { ComputeEnrolAnswer, ComputeEnrolRequest } from "./enrol-host.ts";
export { computeEnrolmentTokens } from "./enrolment-tokens.ts";
export { ComputeHostKey } from "./host-key.ts";
export { computeHostRoutes } from "./host-routes.ts";
export type { ComputeHostRouteDeps, ComputeRouteAnswer } from "./host-routes.ts";
export { assertComputeHostUsable, issueComputeHostCredential } from "./issue-credential.ts";
export type { ComputeCredentialRequest, ComputeIssuedCredential } from "./issue-credential.ts";
export { COMPUTE_REFUSAL_TEXT } from "./refusal-text.ts";
export { computeSecretDigest } from "./secret-digest.ts";
export type { ComputeCredentialDeps, ComputeReleaseKey } from "./types.ts";
export { computeSignatures } from "./verify-signature.ts";
export { verifyComputeSignedImage } from "./verify-signed-image.ts";
